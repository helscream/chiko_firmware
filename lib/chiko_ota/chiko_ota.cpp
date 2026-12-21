#include "chiko_ota.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Update.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <esp_ota_ops.h>
#include <mbedtls/sha256.h>

#include <stdio.h>
#include <string.h>

#include "chiko_firebase.h"
#include "chiko_logs.h"

namespace {

const char LOG_TAG[] = "OTA";
const char FIRMWARE_BASE_URL[] = "https://chiko.web.app/firmware";
constexpr uint32_t MAX_MANIFEST_SIZE = 1024;
constexpr uint32_t MAX_FIRMWARE_SIZE = 0x330000;
constexpr size_t DOWNLOAD_CHUNK_SIZE = 4096;
constexpr uint32_t DOWNLOAD_IDLE_TIMEOUT_MS = 30000;
constexpr uint32_t DOWNLOAD_REPORT_INTERVAL_MS = 10000;
portMUX_TYPE updateStatusMux = portMUX_INITIALIZER_UNLOCKED;
ChikoFirmwareUpdateStatus updateStatus = {"idle", 0, "", "", "", false};
char requestedChannel[8] = {};
char requestedVersion[20] = {};
bool updatePrepared = false;
bool updateRunPending = false;

bool validChannel(const char* channel) {
  return channel != nullptr &&
         (strcmp(channel, "release") == 0 || strcmp(channel, "beta") == 0);
}

bool validVersion(const char* version, const char* channel) {
  if (version == nullptr || !validChannel(channel) || strlen(version) != 13 ||
      version[0] != (strcmp(channel, "release") == 0 ? 'r' : 'b')) {
    return false;
  }
  for (size_t index = 1; index < 13; ++index) {
    if (version[index] < '0' || version[index] > '9') return false;
  }
  return true;
}

void configureOtaTls(ChikoSecureClient& client) {
  // Firebase Hosting's certificate chain is rejected by this ESP verifier.
  chikoLog(LOG_TAG,
           "WARNING: OTA TLS certificate validation is disabled; heap %u, largest %u.",
           static_cast<unsigned>(ESP.getFreeHeap()),
           static_cast<unsigned>(ESP.getMaxAllocHeap()));
  client.setInsecure();
}

void setUpdateStatus(const char* phase, uint8_t progress, bool active,
                    const char* error = "") {
  bool shouldPublish = false;
  portENTER_CRITICAL(&updateStatusMux);
  const bool phaseChanged = strcmp(updateStatus.phase, phase) != 0;
  const uint8_t previousProgress = updateStatus.progress;
  snprintf(updateStatus.phase, sizeof(updateStatus.phase), "%s", phase);
  updateStatus.progress = progress > 100 ? 100 : progress;
  snprintf(updateStatus.error, sizeof(updateStatus.error), "%s",
           error == nullptr ? "" : error);
  updateStatus.active = active;
  shouldPublish = phaseChanged || progress == 100 ||
                  previousProgress / 5 != updateStatus.progress / 5;
  portEXIT_CRITICAL(&updateStatusMux);
  if (shouldPublish) notifyChikoFirebaseStateChanged();
}

bool fetchManifest(const char* channel, const char* version,
                   JsonDocument& manifest,
                   char* error, size_t errorCapacity) {
  if (!isChikoFirebaseTlsTimeValid()) {
    snprintf(error, errorCapacity, "Waiting for system time before HTTPS.");
    return false;
  }
  char url[128];
  snprintf(url, sizeof(url), "%s/%s/versions/%s.json", FIRMWARE_BASE_URL,
           channel, version);
  ChikoSecureClient client;
  configureOtaTls(client);
  HTTPClient http;
  if (!http.begin(client, url)) {
    snprintf(error, errorCapacity, "Could not start manifest request.");
    return false;
  }
  http.setTimeout(12000);
  http.addHeader("Accept-Encoding", "identity");
  const int responseCode = http.GET();
  const int responseSize = http.getSize();
  chikoLog(LOG_TAG, "Manifest response HTTP %d, size %d.", responseCode,
           responseSize);
  if (responseCode != 200 || responseSize <= 0 ||
      static_cast<uint32_t>(responseSize) > MAX_MANIFEST_SIZE) {
    http.end();
    snprintf(error, errorCapacity, "Firmware manifest request failed.");
    return false;
  }
  const String body = http.getString();
  http.end();
  if (body.length() != static_cast<unsigned>(responseSize) ||
      deserializeJson(manifest, body)) {
    snprintf(error, errorCapacity, "Firmware manifest is invalid.");
    return false;
  }
  return true;
}

bool validateManifest(JsonDocument& manifest, const char* channel,
                      const char* expectedVersion, uint32_t* imageSize,
                      char* expectedSha256, size_t shaCapacity,
                      char* error, size_t errorCapacity) {
  if (!manifest["target"].is<const char*>() ||
      !manifest["channel"].is<const char*>() ||
      !manifest["version"].is<const char*>() ||
      !manifest["binary"].is<const char*>() ||
      !manifest["sha256"].is<const char*>() ||
      !manifest["size"].is<uint32_t>()) {
    snprintf(error, errorCapacity, "Firmware manifest fields are invalid.");
    return false;
  }
  const char* target = manifest["target"].as<const char*>();
  const char* manifestChannel = manifest["channel"].as<const char*>();
  const char* version = manifest["version"].as<const char*>();
  const char* binary = manifest["binary"].as<const char*>();
  const char* sha256 = manifest["sha256"].as<const char*>();
  const uint32_t size = manifest["size"].as<uint32_t>();
  char expectedBinary[24];
  snprintf(expectedBinary, sizeof(expectedBinary), "%s.bin", expectedVersion);

  bool validSha = strlen(sha256) == 64;
  for (size_t index = 0; validSha && index < 64; ++index) {
    const char character = sha256[index];
    validSha = (character >= '0' && character <= '9') ||
               (character >= 'a' && character <= 'f');
  }
  if (strcmp(target, "chiko_main") != 0 ||
      strcmp(manifestChannel, channel) != 0 ||
      strcmp(version, expectedVersion) != 0 ||
      !validVersion(version, channel) ||
      strcmp(binary, expectedBinary) != 0 ||
      size == 0 || size > MAX_FIRMWARE_SIZE || !validSha ||
      strlen(sha256) + 1 > shaCapacity) {
    snprintf(error, errorCapacity, "Firmware manifest failed validation.");
    return false;
  }
  *imageSize = size;
  snprintf(expectedSha256, shaCapacity, "%s", sha256);
  return true;
}

bool downloadAndInstall(const char* channel, const char* version,
                        uint32_t imageSize, const char* expectedSha256,
                        char* error, size_t errorCapacity) {
  if (!isChikoFirebaseTlsTimeValid()) {
    snprintf(error, errorCapacity, "Waiting for system time before HTTPS.");
    return false;
  }
  const esp_partition_t* targetPartition =
      esp_ota_get_next_update_partition(nullptr);
  if (targetPartition == nullptr ||
      targetPartition->type != ESP_PARTITION_TYPE_APP ||
      imageSize > targetPartition->size) {
    snprintf(error, errorCapacity,
             "This robot does not have a compatible OTA partition.");
    return false;
  }

  if (!Update.begin(imageSize, U_FLASH)) {
    chikoLog(LOG_TAG, "Could not allocate OTA write buffer; heap %u, largest %u.",
             static_cast<unsigned>(ESP.getFreeHeap()),
             static_cast<unsigned>(ESP.getMaxAllocHeap()));
    snprintf(error, errorCapacity, "Could not prepare the OTA partition.");
    return false;
  }

  char url[160];
  snprintf(url, sizeof(url), "%s/%s/%s.bin", FIRMWARE_BASE_URL, channel,
           version);
  ChikoSecureClient client;
  configureOtaTls(client);
  HTTPClient http;
  if (!http.begin(client, url)) {
    Update.abort();
    snprintf(error, errorCapacity, "Could not start firmware download.");
    return false;
  }
  http.setTimeout(15000);
  http.addHeader("Accept-Encoding", "identity");
  const int responseCode = http.GET();
  const int responseSize = http.getSize();
  chikoLog(LOG_TAG, "Firmware response HTTP %d, size %d.", responseCode,
           responseSize);
  if (responseCode != 200 || responseSize < 0 ||
      static_cast<uint32_t>(responseSize) != imageSize) {
    http.end();
    Update.abort();
    snprintf(error, errorCapacity, "Firmware download size did not match.");
    return false;
  }

  mbedtls_sha256_context hash;
  mbedtls_sha256_init(&hash);
  auto abortDownload = [&]() {
    http.end();
    mbedtls_sha256_free(&hash);
    Update.abort();
  };
  if (mbedtls_sha256_starts(&hash, 0) != 0) {
    snprintf(error, errorCapacity, "Could not initialize firmware verification.");
    abortDownload();
    return false;
  }

  auto* stream = http.getStreamPtr();
  if (stream == nullptr) {
    snprintf(error, errorCapacity, "Firmware download stream is unavailable.");
    abortDownload();
    return false;
  }
  uint8_t buffer[DOWNLOAD_CHUNK_SIZE];
  uint32_t downloaded = 0;
  const uint32_t downloadStartedAt = millis();
  uint32_t lastProgressAt = downloadStartedAt;
  uint32_t lastReportAt = downloadStartedAt;
  while (downloaded < imageSize) {
    if (WiFi.status() != WL_CONNECTED) {
      snprintf(error, errorCapacity, "Wi-Fi disconnected during firmware download.");
      abortDownload();
      return false;
    }
    const int available = stream->available();
    if (available <= 0) {
      if (!stream->connected() ||
          millis() - lastProgressAt > DOWNLOAD_IDLE_TIMEOUT_MS) {
        snprintf(error, errorCapacity, "Firmware download stopped unexpectedly.");
        abortDownload();
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(1));
      continue;
    }
    size_t chunkSize = static_cast<size_t>(available);
    if (chunkSize > sizeof(buffer)) chunkSize = sizeof(buffer);
    if (chunkSize > imageSize - downloaded)
      chunkSize = imageSize - downloaded;
    const int readResult = stream->read(buffer, chunkSize);
    if (readResult <= 0) {
      if (!stream->connected() ||
          millis() - lastProgressAt > DOWNLOAD_IDLE_TIMEOUT_MS) {
        snprintf(error, errorCapacity, "Firmware download stopped unexpectedly.");
        abortDownload();
        return false;
      }
      vTaskDelay(pdMS_TO_TICKS(1));
      continue;
    }
    const size_t bytesRead = static_cast<size_t>(readResult);
    if (Update.write(buffer, bytesRead) != bytesRead ||
        mbedtls_sha256_update(&hash, buffer, bytesRead) != 0) {
      snprintf(error, errorCapacity, "Could not write or verify firmware data.");
      abortDownload();
      return false;
    }
    downloaded += static_cast<uint32_t>(bytesRead);
    lastProgressAt = millis();
    const uint8_t progress = static_cast<uint8_t>(
        (static_cast<uint64_t>(downloaded) * 95) / imageSize);
    setUpdateStatus("downloading", progress, true);
    const uint32_t now = millis();
    if (now - lastReportAt >= DOWNLOAD_REPORT_INTERVAL_MS ||
        downloaded == imageSize) {
      const uint32_t elapsed = now - downloadStartedAt;
      const uint32_t kibPerSecond = elapsed == 0 ? 0 :
          static_cast<uint32_t>(
              (static_cast<uint64_t>(downloaded) * 1000) /
              (static_cast<uint64_t>(elapsed) * 1024));
      chikoLog(LOG_TAG, "Downloaded %u/%u bytes at %u KiB/s; heap %u, largest %u.",
               static_cast<unsigned>(downloaded),
               static_cast<unsigned>(imageSize),
               static_cast<unsigned>(kibPerSecond),
               static_cast<unsigned>(ESP.getFreeHeap()),
               static_cast<unsigned>(ESP.getMaxAllocHeap()));
      lastReportAt = now;
    }
    taskYIELD();
  }
  http.end();
  setUpdateStatus("verifying", 96, true);
  uint8_t digest[32];
  if (mbedtls_sha256_finish(&hash, digest) != 0) {
    mbedtls_sha256_free(&hash);
    Update.abort();
    snprintf(error, errorCapacity, "Could not finish firmware verification.");
    return false;
  }
  mbedtls_sha256_free(&hash);

  char actualSha256[65];
  for (size_t index = 0; index < sizeof(digest); ++index) {
    snprintf(actualSha256 + index * 2, 3, "%02x", digest[index]);
  }
  actualSha256[64] = '\0';
  if (strcmp(actualSha256, expectedSha256) != 0) {
    Update.abort();
    snprintf(error, errorCapacity, "Firmware SHA-256 verification failed.");
    return false;
  }

  setUpdateStatus("installing", 98, true);
  if (!Update.end()) {
    snprintf(error, errorCapacity, "Firmware could not be installed: %s",
             Update.errorString());
    Update.abort();
    return false;
  }
  setUpdateStatus("rebooting", 100, true);
  chikoLog(LOG_TAG, "Installed firmware %s from %s.", version, channel);
  vTaskDelay(pdMS_TO_TICKS(1500));
  ESP.restart();
  return true;
}

void runFirmwareUpdate() {
  char channel[sizeof(requestedChannel)];
  char version[sizeof(requestedVersion)];
  portENTER_CRITICAL(&updateStatusMux);
  snprintf(channel, sizeof(channel), "%s", requestedChannel);
  snprintf(version, sizeof(version), "%s", requestedVersion);
  portEXIT_CRITICAL(&updateStatusMux);

  char error[96] = {};
  JsonDocument manifest;
  uint32_t imageSize = 0;
  char expectedSha256[65] = {};
  setUpdateStatus("preparing", 0, true);
  if (WiFi.status() != WL_CONNECTED ||
      !fetchManifest(channel, version, manifest, error, sizeof(error)) ||
      !validateManifest(manifest, channel, version, &imageSize,
                        expectedSha256, sizeof(expectedSha256), error,
                        sizeof(error))) {
    setUpdateStatus("failed", 0, false,
                    error[0] == '\0' ? "Robot is not connected to Wi-Fi." : error);
    return;
  }

  manifest.clear();
  setUpdateStatus("downloading", 0, true);
  if (!downloadAndInstall(channel, version, imageSize, expectedSha256,
                          error, sizeof(error))) {
    chikoLog(LOG_TAG, "Firmware update failed: %s", error);
    ChikoFirmwareUpdateStatus currentStatus = {};
    getChikoFirmwareUpdateStatus(&currentStatus);
    setUpdateStatus("failed", currentStatus.progress, false, error);
  }
}

}  // namespace

bool prepareChikoFirmwareUpdate(const char* channel, const char* version) {
  if (!validVersion(version, channel)) return false;
  portENTER_CRITICAL(&updateStatusMux);
  if (updateStatus.active || updatePrepared) {
    portEXIT_CRITICAL(&updateStatusMux);
    return false;
  }
  snprintf(requestedChannel, sizeof(requestedChannel), "%s", channel);
  snprintf(requestedVersion, sizeof(requestedVersion), "%s", version);
  snprintf(updateStatus.channel, sizeof(updateStatus.channel), "%s", channel);
  snprintf(updateStatus.version, sizeof(updateStatus.version), "%s", version);
  snprintf(updateStatus.phase, sizeof(updateStatus.phase), "%s", "queued");
  updateStatus.progress = 0;
  updateStatus.error[0] = '\0';
  updateStatus.active = true;
  updatePrepared = true;
  portEXIT_CRITICAL(&updateStatusMux);
  notifyChikoFirebaseStateChanged();
  return true;
}

void startChikoFirmwareUpdate() {
  portENTER_CRITICAL(&updateStatusMux);
  const bool prepared = updatePrepared;
  updatePrepared = false;
  updateRunPending = prepared;
  portEXIT_CRITICAL(&updateStatusMux);
}

bool runChikoFirmwareUpdateIfPending() {
  portENTER_CRITICAL(&updateStatusMux);
  const bool pending = updateRunPending;
  updateRunPending = false;
  portEXIT_CRITICAL(&updateStatusMux);
  if (!pending) return false;
  runFirmwareUpdate();
  return true;
}

bool isChikoFirmwareUpdateActive() {
  portENTER_CRITICAL(&updateStatusMux);
  const bool active = updateStatus.active;
  portEXIT_CRITICAL(&updateStatusMux);
  return active;
}

void getChikoFirmwareUpdateStatus(ChikoFirmwareUpdateStatus* output) {
  if (output == nullptr) return;
  portENTER_CRITICAL(&updateStatusMux);
  memcpy(output, &updateStatus, sizeof(updateStatus));
  portEXIT_CRITICAL(&updateStatusMux);
}
