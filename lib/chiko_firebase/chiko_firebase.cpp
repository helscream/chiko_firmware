#include "chiko_firebase.h"
#include "firebase_command_queue.h"
#include "firebase_face_sync.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <HTTPClient.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <time.h>

#include <memory>
#include <new>
#include <string.h>
#include <stdlib.h>

#include "chiko_logs.h"
#include "chikobot.h"
#include "chiko_ota.h"
#include "chiko_painted_faces.h"
#include "firebase_stream_parser.h"

#if __has_include("chiko_firebase_config.local.h")
#include "chiko_firebase_config.local.h"
#endif

#ifndef CHIKO_FIREBASE_API_KEY
#define CHIKO_FIREBASE_API_KEY ""
#endif
#ifndef CHIKO_FIREBASE_DATABASE_URL
#define CHIKO_FIREBASE_DATABASE_URL ""
#endif

namespace {

const char LOG_TAG[] = "FIREBASE";
const char FIREBASE_PREFERENCES_NAMESPACE[] = "chikoFirebase";
const char PENDING_COMMAND_KEY[] = "pendingCommand";
const char PENDING_STOP_KEY[] = "pendingStop";
const uint32_t COMMAND_POLL_INTERVAL_MS = 2500;
const uint32_t STREAM_RETRY_INTERVAL_MS = 5000;
const uint32_t CONFIG_POLL_INTERVAL_MS = 30000;
const uint32_t STATE_PUBLISH_INTERVAL_MS = 15000;
const uint32_t FACE_POLL_INTERVAL_MS = 30000;
const uint32_t FACE_STEP_INTERVAL_MS = 1000;
char robotIdForDisplay[40] = {};
portMUX_TYPE robotIdMux = portMUX_INITIALIZER_UNLOCKED;
// WR1 reduces peak verification memory; keep the roots for other Google chains.
const char ROOT_CA[] PROGMEM = R"PEM(
-----BEGIN CERTIFICATE-----
MIIFCzCCAvOgAwIBAgIQf9niwtIEigR0tieibQhopzANBgkqhkiG9w0BAQsFADBH
MQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExM
QzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMjMxMjEzMDkwMDAwWhcNMjkwMjIw
MTQwMDAwWjA7MQswCQYDVQQGEwJVUzEeMBwGA1UEChMVR29vZ2xlIFRydXN0IFNl
cnZpY2VzMQwwCgYDVQQDEwNXUjEwggEiMA0GCSqGSIb3DQEBAQUAA4IBDwAwggEK
AoIBAQDPbjYWircr7kaYAx1TcA937qNLoHK+jyMtwkfGj1yN+T3mGo7uMyINyRFI
uLBizvRpDXICfd7VJg/DbpvPfg7XIM/GkDujggbaOp3/bFa/3OlhlEXkabxPD8kT
wK1hRHIggdAPK55oamJqj4oiV3lpK+IkM352YyxdvFFpfiMHsf92gfHuuFi1azUV
76HmSCg5lzHZBx+Vp56uz5i8no2KA+Gwl01Qb5NMSh/4233xkJkVf+OW7e4xgepy
PVId3yVkpQtwqp7oqLlHyKdaECVgb0Lh1z/njwzwwoNGMyDmS3cEdqFop10VGO/Y
KHc1rQ6tRuRibuKq+MzvN34PJrMHAgMBAAGjgf4wgfswDgYDVR0PAQH/BAQDAgGG
MB0GA1UdJQQWMBQGCCsGAQUFBwMBBggrBgEFBQcDAjASBgNVHRMBAf8ECDAGAQH/
AgEAMB0GA1UdDgQWBBRmaUnU3iqckQPPiQ4kuA4wA26ILjAfBgNVHSMEGDAWgBTk
rysmcRorSCeFL1JmLO/wiRNxPjA0BggrBgEFBQcBAQQoMCYwJAYIKwYBBQUHMAKG
GGh0dHA6Ly9pLnBraS5nb29nL3IxLmNydDArBgNVHR8EJDAiMCCgHqAchhpodHRw
Oi8vYy5wa2kuZ29vZy9yL3IxLmNybDATBgNVHSAEDDAKMAgGBmeBDAECATANBgkq
hkiG9w0BAQsFAAOCAgEATuazCBEgkWAn+VGQTQIY7rjBidUihJfm1t/mTjo7KQR+
3iDx4o2L06oeF0Q3wpKYpQgI/TeMqUlYMWQmZbWPE0PX8pfsVAE5E5tVOjh34bNA
JwDPVnsZVJwzN3nw5BGQ7sxRspFzIcM/qbbTpNeXf9II4Wsk2+Tv6FSVFZUL3/0u
HradbruDWjRQ4IZ7mYqKiEqk08dpOZ+TmBzwykEGy1/IXberb6Ap1SSnn2+RI7t6
N/fqPCrwwFjp8kg1G6etRATGBaPYCx+GjJMFPX+k97Alvoj3/98SvqdegLPYEPjv
xUclHpiKLD63NMmVarVQddIL6kOvTe5k0pnxRnR+mndGHIQc77TLbcZFeja56Pyn
lSqmer578c7CBrPqo1BVmPyWUK+v6sGuzs7Mq7QQaxVs4710cI/MpPp1ovxMVt17
ENKxLk34LpEKAKVmqwnzbHHRjhXNeCC984XDOwLEp0K4MzHl8ZOWJQAakCdVlFC+
PyA3GP2JX/QLoqWNHGuN9c9vLObDhHVs/L+65De+OdnnjpFGI9xxtsNyRsyaHdFA
f5z7ulOoXDXkHCCej/Ehs5docReNt16W2xbH/EBuirJrOzFE2rtALxksl1TdEjOf
IKXOJfUqQeVI5+hA7V+n1+A/n7Npg0S+5ODytWh5XW54ccN1drJnMK54ttozh0c=
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIIFVzCCAz+gAwIBAgINAgPlk28xsBNJiGuiFzANBgkqhkiG9w0BAQwFADBHMQsw
CQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEU
MBIGA1UEAxMLR1RTIFJvb3QgUjEwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAw
MDAwWjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZp
Y2VzIExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjEwggIiMA0GCSqGSIb3DQEBAQUA
A4ICDwAwggIKAoICAQC2EQKLHuOhd5s73L+UPreVp0A8of2C+X0yBoJx9vaMf/vo
27xqLpeXo4xL+Sv2sfnOhB2x+cWX3u+58qPpvBKJXqeqUqv4IyfLpLGcY9vXmX7w
Cl7raKb0xlpHDU0QM+NOsROjyBhsS+z8CZDfnWQpJSMHobTSPS5g4M/SCYe7zUjw
TcLCeoiKu7rPWRnWr4+wB7CeMfGCwcDfLqZtbBkOtdh+JhpFAz2weaSUKK0Pfybl
qAj+lug8aJRT7oM6iCsVlgmy4HqMLnXWnOunVmSPlk9orj2XwoSPwLxAwAtcvfaH
szVsrBhQf4TgTM2S0yDpM7xSma8ytSmzJSq0SPly4cpk9+aCEI3oncKKiPo4Zor8
Y/kB+Xj9e1x3+naH+uzfsQ55lVe0vSbv1gHR6xYKu44LtcXFilWr06zqkUspzBmk
MiVOKvFlRNACzqrOSbTqn3yDsEB750Orp2yjj32JgfpMpf/VjsPOS+C12LOORc92
wO1AK/1TD7Cn1TsNsYqiA94xrcx36m97PtbfkSIS5r762DL8EGMUUXLeXdYWk70p
aDPvOmbsB4om3xPXV2V4J95eSRQAogB/mqghtqmxlbCluQ0WEdrHbEg8QOB+DVrN
VjzRlwW5y0vtOUucxD/SVRNuJLDWcfr0wbrM7Rv1/oFB2ACYPTrIrnqYNxgFlQID
AQABo0IwQDAOBgNVHQ8BAf8EBAMCAYYwDwYDVR0TAQH/BAUwAwEB/zAdBgNVHQ4E
FgQU5K8rJnEaK0gnhS9SZizv8IkTcT4wDQYJKoZIhvcNAQEMBQADggIBAJ+qQibb
C5u+/x6Wki4+omVKapi6Ist9wTrYggoGxval3sBOh2Z5ofmmWJyq+bXmYOfg6LEe
QkEzCzc9zolwFcq1JKjPa7XSQCGYzyI0zzvFIoTgxQ6KfF2I5DUkzps+GlQebtuy
h6f88/qBVRRiClmpIgUxPoLW7ttXNLwzldMXG+gnoot7TiYaelpkttGsN/H9oPM4
7HLwEXWdyzRSjeZ2axfG34arJ45JK3VmgRAhpuo+9K4l/3wV3s6MJT/KYnAK9y8J
ZgfIPxz88NtFMN9iiMG1D53Dn0reWVlHxYciNuaCp+0KueIHoI17eko8cdLiA6Ef
MgfdG+RCzgwARWGAtQsgWSl4vflVy2PFPEz0tv/bal8xa5meLMFrUKTX5hgUvYU/
Z6tGn6D/Qqc6f1zLXbBwHSs09dR2CQzreExZBfMzQsNhFRAbd03OIozUhfJFfbdT
6u9AWpQKXCBfTkBdYiJ23//OYb2MI3jSNwLgjt7RETeJ9r/tSQdirpLsQBqvFAnZ
0E6yove+7u7Y/9waLd64NnHi/Hm3lCXRSHNboTXns5lndcEZOitHTtNCjv0xyBZm
2tIMPNuzjsmhDYAPexZ3FL//2wmUspO8IFgV6dtxQ/PeEMMA3KgqlbbC1j+Qa3bb
bP6MvPJwNQzcmRk13NfIRmPVNnGuV/u3gm3c
-----END CERTIFICATE-----
-----BEGIN CERTIFICATE-----
MIICCTCCAY6gAwIBAgINAgPlwGjvYxqccpBQUjAKBggqhkjOPQQDAzBHMQswCQYD
VQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2VzIExMQzEUMBIG
A1UEAxMLR1RTIFJvb3QgUjQwHhcNMTYwNjIyMDAwMDAwWhcNMzYwNjIyMDAwMDAw
WjBHMQswCQYDVQQGEwJVUzEiMCAGA1UEChMZR29vZ2xlIFRydXN0IFNlcnZpY2Vz
IExMQzEUMBIGA1UEAxMLR1RTIFJvb3QgUjQwdjAQBgcqhkjOPQIBBgUrgQQAIgNi
AATzdHOnaItgrkO4NcWBMHtLSZ37wWHO5t5GvWvVYRg1rkDdc/eJkTBa6zzuhXyi
QHY7qca4R9gq55KRanPpsXI5nymfopjTX15YhmUPoYRlBtHci8nHc8iMai/lxKvR
HYqjQjBAMA4GA1UdDwEB/wQEAwIBhjAPBgNVHRMBAf8EBTADAQH/MB0GA1UdDgQW
BBSATNbrdP9JNqPV2Py1PsVq8JQdjDAKBggqhkjOPQQDAwNpADBmAjEA6ED/g94D
9J+uHXqnLrmvT/aDHQ4thQEd0dlq7A/Cr8deVl5c1RxYIigL9zC2L7F8AjEA8GE8
p/SgguMh1YQdc4acLa/KNJvxn7kjNuK8YAOdgLOaVsjh4rsUecrNIdSUtUlD
-----END CERTIFICATE-----
)PEM";

ChikoFirebaseCommandHandler commandHandler = nullptr;
ChikoFirebaseConfigHandler configHandler = nullptr;
ChikoFirebaseStateHandler stateHandler = nullptr;
ChikoFirebaseConfigExportHandler exportConfigHandler = nullptr;
ChikoFirebaseCommandCompletionHandler commandCompletionHandler = nullptr;
TaskHandle_t firebaseTaskHandle = nullptr;
String idToken;
String userId;
String refreshToken;
unsigned long tokenExpiresAt = 0;
unsigned long lastCommandPoll = 0;
unsigned long lastConfigPoll = 0;
unsigned long lastStatePublish = 0;
portMUX_TYPE statePublishMux = portMUX_INITIALIZER_UNLOCKED;
bool statePublishRequested = false;
String syncedConfig;
struct PendingCommand {
  const char* key;
  String id;
  String result;
  bool resultPersisted = false;
  bool discardResult = false;
  const char* postCommand = nullptr;
};
PendingCommand pendingCommand{PENDING_COMMAND_KEY};
PendingCommand pendingStop{PENDING_STOP_KEY};
unsigned long lastFacePoll = 0;
unsigned long lastFaceStep = 0;
bool faceSyncActive = false;
bool faceUpdateStarted = false;
bool faceWanted[PAINTED_FACE_SLOTS] = {};
bool faceValid[PAINTED_FACE_SLOTS] = {};
PaintedFaceManifest faceManifests[PAINTED_FACE_SLOTS] = {};
uint8_t faceSyncSlot = 0;
uint8_t faceSyncFrame = 0;
uint16_t faceSyncSlotWork[PAINTED_FACE_SLOTS] = {};
uint16_t faceSyncTotalWork = 0;
uint16_t faceSyncCompletedWork = 0;
uint16_t faceSyncSlotCompletedWork = 0;
unsigned long faceSyncProgressHideAt = 0;
bool faceSyncProgressHidePending = false;

void requestStatePublish() {
  portENTER_CRITICAL(&statePublishMux);
  statePublishRequested = true;
  portEXIT_CRITICAL(&statePublishMux);
}

bool hasRequestedStatePublish() {
  portENTER_CRITICAL(&statePublishMux);
  const bool requested = statePublishRequested;
  portEXIT_CRITICAL(&statePublishMux);
  return requested;
}

bool takeRequestedStatePublish() {
  portENTER_CRITICAL(&statePublishMux);
  const bool requested = statePublishRequested;
  statePublishRequested = false;
  portEXIT_CRITICAL(&statePublishMux);
  return requested;
}

void clearFaceSyncProgress() {
  faceSyncProgressHideAt = 0;
  faceSyncProgressHidePending = false;
  faceSyncTotalWork = 0;
  faceSyncCompletedWork = 0;
  faceSyncSlotCompletedWork = 0;
  setChikoFaceSyncProgress(false, 0);
}

void updateFaceSyncProgressDisplay() {
  if (!faceSyncTotalWork) return;
  const uint8_t percent = static_cast<uint8_t>(
      static_cast<uint32_t>(faceSyncCompletedWork) * 100 /
      faceSyncTotalWork);
  setChikoFaceSyncProgress(true, percent);
}

void completeFaceSyncProgressStep() {
  if (faceSyncSlot >= PAINTED_FACE_SLOTS ||
      faceSyncSlotCompletedWork >= faceSyncSlotWork[faceSyncSlot]) return;
  ++faceSyncSlotCompletedWork;
  ++faceSyncCompletedWork;
  updateFaceSyncProgressDisplay();
}

void completeFaceSyncSlot() {
  if (faceSyncSlot >= PAINTED_FACE_SLOTS) return;
  const uint16_t remaining =
      faceSyncSlotWork[faceSyncSlot] - faceSyncSlotCompletedWork;
  faceSyncCompletedWork += remaining;
  faceSyncSlotCompletedWork = faceSyncSlotWork[faceSyncSlot];
  if (remaining) updateFaceSyncProgressDisplay();
  ++faceSyncSlot;
  faceSyncSlotCompletedWork = 0;
}

void planFaceSyncProgress() {
  faceSyncTotalWork = 0;
  faceSyncCompletedWork = 0;
  faceSyncSlotCompletedWork = 0;
  for (uint8_t slot = 0; slot < PAINTED_FACE_SLOTS; ++slot) {
    uint16_t work = 0;
    if (faceValid[slot] && faceWanted[slot]) {
      PaintedFaceManifest existing = {};
      const bool exists = getPaintedFaceManifest(slot, &existing);
      if (!exists ||
          strcmp(existing.revision, faceManifests[slot].revision) != 0) {
        work = static_cast<uint16_t>(
                   faceManifests[slot].counts[0] +
                   faceManifests[slot].counts[1] +
                   faceManifests[slot].counts[2]) +
               1;
      }
    } else if (faceValid[slot] && !faceWanted[slot]) {
      PaintedFaceManifest existing = {};
      if (getPaintedFaceManifest(slot, &existing)) work = 1;
    }
    faceSyncSlotWork[slot] = work;
    faceSyncTotalWork += work;
  }
  faceSyncProgressHideAt = 0;
  faceSyncProgressHidePending = false;
  setChikoFaceSyncProgress(faceSyncTotalWork > 0, 0);
}

class FirebaseSecureClient : public WiFiClientSecure {
 public:
  void stop() override {
    if (!certificateFailureLogged &&
        sslclient->last_error == MBEDTLS_ERR_X509_CERT_VERIFY_FAILED) {
      certificateFailureLogged = true;
      const uint32_t flags = mbedtls_ssl_get_verify_result(&sslclient->ssl_ctx);
      if (flags == UINT32_MAX) {
        chikoLog(LOG_TAG, "TLS certificate verification details unavailable.");
      } else {
        char details[256] = {};
        mbedtls_x509_crt_verify_info(details, sizeof(details), "", flags);
        chikoLog(LOG_TAG, "TLS certificate verification flags: 0x%08x %s",
                 static_cast<unsigned>(flags), details);
      }
      chikoLog(LOG_TAG, "TLS failure heap %u, largest block %u.",
               static_cast<unsigned>(ESP.getFreeHeap()),
               static_cast<unsigned>(ESP.getMaxAllocHeap()));
    }
    WiFiClientSecure::stop();
  }

 private:
  bool certificateFailureLogged = false;
};

bool firebaseConfigured() {
  return CHIKO_FIREBASE_API_KEY[0] != '\0' &&
         CHIKO_FIREBASE_DATABASE_URL[0] != '\0';
}

void setRobotIdForDisplay(const String& robotId) {
  const size_t length = robotId.length();
  portENTER_CRITICAL(&robotIdMux);
  if (length < sizeof(robotIdForDisplay)) {
    memcpy(robotIdForDisplay, robotId.c_str(), length + 1);
  } else {
    robotIdForDisplay[0] = '\0';
  }
  portEXIT_CRITICAL(&robotIdMux);
}

bool loadStoredIdentity() {
  Preferences preferences;
  if (!preferences.begin(FIREBASE_PREFERENCES_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Firebase identity storage.");
    return false;
  }
  userId = preferences.getString("robotId", "");
  refreshToken = preferences.getString("refreshToken", "");
  preferences.end();
  setRobotIdForDisplay(userId);
  return true;
}

bool persistPendingCommand(PendingCommand& pending) {
  JsonDocument record;
  record["id"] = pending.id;
  record["discardResult"] = pending.discardResult;
  if (pending.result.isEmpty()) {
    record["result"] = nullptr;
  } else {
    record["result"] = pending.result;
  }
  String serialized;
  const size_t recordSize = measureJson(record);
  if (record.overflowed() || serializeJson(record, serialized) != recordSize) {
    chikoLog(LOG_TAG, "Could not serialize pending command.");
    return false;
  }
  Preferences preferences;
  if (!preferences.begin(FIREBASE_PREFERENCES_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open pending command storage.");
    return false;
  }
  const bool saved = preferences.putString(pending.key, serialized) > 0;
  preferences.end();
  if (!saved) chikoLog(LOG_TAG, "Could not persist pending command.");
  return saved;
}

bool loadPendingCommand(PendingCommand& pending) {
  Preferences preferences;
  if (!preferences.begin(FIREBASE_PREFERENCES_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open pending command storage.");
    return false;
  }
  const bool exists = preferences.isKey(pending.key);
  const String serialized = exists ? preferences.getString(pending.key, "") : "";
  preferences.end();
  if (!exists) return true;
  JsonDocument record;
  if (deserializeJson(record, serialized) ||
      !record["id"].is<const char*>() ||
      record["id"].as<String>().isEmpty() ||
      (!record["result"].isNull() && !record["result"].is<const char*>())) {
    chikoLog(LOG_TAG, "Pending command storage is invalid; cloud commands disabled.");
    return false;
  }
  pending.id = record["id"].as<String>();
  pending.discardResult = record["discardResult"] | false;
  pending.postCommand = nullptr;
  if (record["result"].isNull()) {
    pending.result =
        "{\"ok\":false,\"error\":\"Command outcome unknown after robot restart.\"}";
    pending.resultPersisted = false;
  } else {
    pending.result = record["result"].as<String>();
    if (pending.result.isEmpty()) {
      chikoLog(LOG_TAG, "Pending command result is invalid; cloud commands disabled.");
      return false;
    }
    pending.resultPersisted = true;
  }
  return true;
}

bool clearPendingCommand(PendingCommand& pending) {
  Preferences preferences;
  if (!preferences.begin(FIREBASE_PREFERENCES_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open pending command storage.");
    return false;
  }
  const bool removed = preferences.remove(pending.key);
  preferences.end();
  if (!removed) {
    chikoLog(LOG_TAG, "Could not clear pending command storage.");
    return false;
  }
  pending.id = "";
  pending.result = "";
  pending.resultPersisted = false;
  pending.discardResult = false;
  pending.postCommand = nullptr;
  return true;
}

bool persistIdentity(const String& robotId, const String& newRefreshToken) {
  Preferences preferences;
  if (!preferences.begin(FIREBASE_PREFERENCES_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Firebase identity storage for writing.");
    return false;
  }
  const size_t robotIdBytes = preferences.putString("robotId", robotId);
  const size_t refreshTokenBytes =
      preferences.putString("refreshToken", newRefreshToken);
  preferences.end();
  if (robotIdBytes == 0 || refreshTokenBytes == 0) {
    chikoLog(LOG_TAG, "Could not persist Firebase robot identity.");
    return false;
  }
  userId = robotId;
  refreshToken = newRefreshToken;
  setRobotIdForDisplay(userId);
  return true;
}

String databaseUrl(const String& path) {
  String base = CHIKO_FIREBASE_DATABASE_URL;
  while (base.endsWith("/")) {
    base.remove(base.length() - 1);
  }
  return base + path;
}

bool request(const char* method, const String& url, const String& body,
             String* responseBody, int* statusCode,
             const char* contentType = "application/json") {
  FirebaseSecureClient client;
  client.setCACert(ROOT_CA);
  HTTPClient http;
  if (!http.begin(client, url)) {
    chikoLog(LOG_TAG, "Could not initialize HTTPS request.");
    return false;
  }
  http.setTimeout(8000);
  http.addHeader("Content-Type", contentType);
  const uint32_t freeHeap = ESP.getFreeHeap();
  const uint32_t largestBlock = ESP.getMaxAllocHeap();
  int status = 0;
  if (strcmp(method, "GET") == 0) {
    status = http.GET();
  } else if (strcmp(method, "PUT") == 0 || strcmp(method, "POST") == 0) {
    // HTTPClient's byte-buffer overload does not modify the payload.
    auto* payload = reinterpret_cast<uint8_t*>(const_cast<char*>(body.c_str()));
    status = http.sendRequest(method, payload, body.length());
  } else if (strcmp(method, "DELETE") == 0) {
    status = http.sendRequest("DELETE");
  } else {
    http.end();
    return false;
  }
  if (statusCode != nullptr) {
    *statusCode = status;
  }
  if (responseBody != nullptr && status > 0) {
    *responseBody = http.getString();
  }
  http.end();
  if (status < 0) {
    chikoLog(LOG_TAG, "HTTPS %s error %d; heap %u, block %u, body %u.",
             method, status, static_cast<unsigned>(freeHeap),
             static_cast<unsigned>(largestBlock),
             static_cast<unsigned>(body.length()));
  }
  return status >= 200 && status < 300;
}

uint32_t tokenLifetimeSeconds(JsonDocument& response, const char* camelCaseKey) {
  JsonVariantConst lifetimeValue = response[camelCaseKey];
  uint32_t lifetime = lifetimeValue.is<const char*>()
                          ? strtoul(lifetimeValue.as<const char*>(), nullptr, 10)
                          : lifetimeValue.as<uint32_t>();
  JsonVariantConst alternateLifetimeValue = response["expires_in"];
  if (lifetime == 0 && alternateLifetimeValue.is<const char*>()) {
    lifetime = strtoul(alternateLifetimeValue.as<const char*>(), nullptr, 10);
  }
  return lifetime;
}

bool signUpAnonymous() {
  JsonDocument body;
  body["returnSecureToken"] = true;
  String serialized;
  serializeJson(body, serialized);
  String responseBody;
  int status = 0;
  const String url =
      String("https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=") +
      CHIKO_FIREBASE_API_KEY;
  if (!request("POST", url, serialized, &responseBody, &status)) {
    chikoLog(LOG_TAG, "Firebase anonymous sign-up failed (HTTP %d).", status);
    return false;
  }
  JsonDocument response;
  if (deserializeJson(response, responseBody) ||
      !response["idToken"].is<const char*>() ||
      !response["localId"].is<const char*>() ||
      !response["refreshToken"].is<const char*>()) {
    chikoLog(LOG_TAG, "Firebase anonymous sign-up response was invalid.");
    return false;
  }
  const String newUserId = response["localId"].as<String>();
  const String newRefreshToken = response["refreshToken"].as<String>();
  if (!persistIdentity(newUserId, newRefreshToken)) {
    return false;
  }
  idToken = response["idToken"].as<String>();
  const uint32_t expiresIn = tokenLifetimeSeconds(response, "expiresIn");
  tokenExpiresAt = millis() + (expiresIn > 90 ? expiresIn - 60 : expiresIn) * 1000UL;
  chikoLog(LOG_TAG, "Created persistent Firebase robot identity.");
  return true;
}

String formEncode(const String& value) {
  const char hex[] = "0123456789ABCDEF";
  String encoded;
  encoded.reserve(value.length() * 3);
  for (size_t index = 0; index < value.length(); ++index) {
    const uint8_t character = static_cast<uint8_t>(value[index]);
    if ((character >= 'A' && character <= 'Z') ||
        (character >= 'a' && character <= 'z') ||
        (character >= '0' && character <= '9') || character == '-' ||
        character == '_' || character == '.' || character == '~') {
      encoded += static_cast<char>(character);
    } else {
      encoded += '%';
      encoded += hex[character >> 4];
      encoded += hex[character & 0x0F];
    }
  }
  return encoded;
}

bool refreshAuthentication() {
  if (refreshToken.isEmpty()) {
    chikoLog(LOG_TAG, "Firebase refresh token is unavailable.");
    return false;
  }
  const String body = String("grant_type=refresh_token&refresh_token=") +
                      formEncode(refreshToken);
  String responseBody;
  int status = 0;
  const String url =
      String("https://securetoken.googleapis.com/v1/token?key=") +
      CHIKO_FIREBASE_API_KEY;
  if (!request("POST", url, body, &responseBody, &status,
               "application/x-www-form-urlencoded")) {
    chikoLog(LOG_TAG, "Firebase token refresh failed (HTTP %d).", status);
    return false;
  }
  JsonDocument response;
  if (deserializeJson(response, responseBody) ||
      !response["id_token"].is<const char*>() ||
      !response["user_id"].is<const char*>() ||
      !response["refresh_token"].is<const char*>()) {
    chikoLog(LOG_TAG, "Firebase token refresh response was invalid.");
    return false;
  }
  const String refreshedUserId = response["user_id"].as<String>();
  if (!userId.isEmpty() && refreshedUserId != userId) {
    chikoLog(LOG_TAG, "Firebase refresh returned a different robot identity.");
    return false;
  }
  const String newRefreshToken = response["refresh_token"].as<String>();
  if (!persistIdentity(refreshedUserId, newRefreshToken)) {
    return false;
  }
  idToken = response["id_token"].as<String>();
  const uint32_t expiresIn = tokenLifetimeSeconds(response, "expiresIn");
  tokenExpiresAt = millis() + (expiresIn > 90 ? expiresIn - 60 : expiresIn) * 1000UL;
  chikoLog(LOG_TAG, "Refreshed Firebase robot authentication.");
  return true;
}

String robotPath(const String& suffix) {
  return String("/robots/") + userId + suffix;
}

bool databaseRequest(const char* method, const String& path,
                     const String& body, String* responseBody,
                     int* statusCode = nullptr) {
  const String url = databaseUrl(path + ".json?auth=" + idToken);
  return request(method, url, body, responseBody, statusCode);
}

bool registerRobotDevice() {
  JsonDocument registration;
  registration.set(userId);
  String serialized;
  serializeJson(registration, serialized);
  if (!databaseRequest("PUT", robotPath("/deviceUid"), serialized, nullptr)) {
    chikoLog(LOG_TAG, "Could not register the robot identity in Realtime Database.");
    return false;
  }
  return true;
}

void publishState() {
  if (stateHandler == nullptr) {
    return;
  }
  char stateJson[4096] = {};
  if (!stateHandler(stateJson, sizeof(stateJson))) {
    chikoLog(LOG_TAG, "Unable to serialize robot state.");
    return;
  }
  if (!databaseRequest("PUT", robotPath("/state"), stateJson, nullptr)) {
    chikoLog(LOG_TAG, "Failed to publish robot state.");
  }
}

void syncConfig() {
  String responseBody;
  if (!databaseRequest("GET", robotPath("/config"), "", &responseBody)) {
    chikoLog(LOG_TAG, "Failed to read remote configuration.");
    return;
  }
  if (responseBody == "null") {
    if (exportConfigHandler == nullptr) {
      return;
    }
    String configJson;
    if (!exportConfigHandler(configJson)) {
      chikoLog(LOG_TAG, "Unable to export current robot configuration.");
      return;
    }
    if (!databaseRequest("PUT", robotPath("/config"), configJson, nullptr)) {
      chikoLog(LOG_TAG, "Unable to initialize remote configuration.");
    } else {
      syncedConfig = configJson;
    }
    return;
  }
  if (responseBody == syncedConfig) {
    return;
  }
  if (configHandler != nullptr && configHandler(responseBody.c_str())) {
    syncedConfig = responseBody;
    chikoLog(LOG_TAG, "Applied updated cloud configuration.");
  } else {
    chikoLog(LOG_TAG, "Rejected invalid cloud configuration.");
  }
}

bool parseFaceManifest(JsonVariantConst value, PaintedFaceManifest* manifest) {
  if (!value.is<JsonObjectConst>() || !value["revision"].is<const char*>() ||
      !value["counts"].is<JsonArrayConst>() ||
      !value["durations"].is<JsonArrayConst>()) return false;
  const char* revision = value["revision"].as<const char*>();
  const size_t revisionLength = strlen(revision);
  if (!revisionLength || revisionLength >= sizeof(manifest->revision))
    return false;
  for (size_t i = 0; i < revisionLength; ++i) {
    const char c = revision[i];
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
          (c >= '0' && c <= '9') || c == '-' || c == '_')) return false;
  }
  *manifest = {};
  memcpy(manifest->revision, revision, revisionLength + 1);
  JsonArrayConst counts = value["counts"].as<JsonArrayConst>();
  if (counts.size() != PAINTED_FACE_PHASES) return false;
  uint8_t total = 0;
  for (uint8_t phase = 0; phase < PAINTED_FACE_PHASES; ++phase) {
    if (!counts[phase].is<uint8_t>() ||
        counts[phase].as<uint8_t>() > PAINTED_FACE_PHASE_MAX_FRAMES)
      return false;
    manifest->counts[phase] = counts[phase].as<uint8_t>();
    total += manifest->counts[phase];
  }
  if (!(manifest->counts[0] + manifest->counts[1])) return false;
  JsonArrayConst durations = value["durations"].as<JsonArrayConst>();
  if (durations.size() != total) return false;
  for (uint8_t index = 0; index < total; ++index) {
    if (!durations[index].is<uint16_t>() ||
        durations[index].as<uint16_t>() < 20 ||
        durations[index].as<uint16_t>() > 60000) return false;
    manifest->durations[index] = durations[index].as<uint16_t>();
  }
  return true;
}

void startFaceSync() {
  clearFaceSyncProgress();
  String response;
  if (!databaseRequest("GET", robotPath("/faceMeta"), "", &response)) {
    chikoLog(LOG_TAG, "Failed to read face metadata.");
    return;
  }
  JsonDocument document;
  if (deserializeJson(document, response) ||
      (!document.is<JsonObject>() && !document.isNull())) {
    chikoLog(LOG_TAG, "Invalid face metadata; offline faces retained.");
    return;
  }
  for (uint8_t slot = 0; slot < PAINTED_FACE_SLOTS; ++slot) {
    const String key = String("slot") + slot;
    JsonVariantConst value = document[key];
    faceWanted[slot] = !value.isNull() && value["deleted"] != true;
    faceValid[slot] = !faceWanted[slot] ||
                      parseFaceManifest(value, &faceManifests[slot]);
    if (!value.isNull() && !faceWanted[slot]) {
      const char* revision = value["revision"] | "";
      if (!*revision || strlen(revision) >= sizeof(faceManifests[slot].revision)) {
        faceValid[slot] = false;
      } else {
        strcpy(faceManifests[slot].revision, revision);
      }
    } else if (value.isNull()) {
      faceManifests[slot].revision[0] = '\0';
    }
    if (!faceValid[slot]) {
      chikoLog(LOG_TAG, "Invalid metadata for face %u; offline face retained.",
               slot);
    }
  }
  faceSyncSlot = 0;
  faceSyncFrame = 0;
  faceUpdateStarted = false;
  planFaceSyncProgress();
  faceSyncActive = true;
  lastFaceStep = millis() - FACE_STEP_INTERVAL_MS;
}

void advanceFaceSync() {
  if (!faceSyncActive) return;
  while (faceSyncSlot < PAINTED_FACE_SLOTS) {
    const uint8_t slot = faceSyncSlot;
    if (!faceValid[slot]) {
      completeFaceSyncSlot();
      continue;
    }
    if (!faceUpdateStarted) {
      PaintedFaceManifest existing = {};
      const bool exists = getPaintedFaceManifest(slot, &existing);
      if (!faceWanted[slot]) {
        if (!exists) {
          completeFaceSyncSlot();
          continue;
        }
        String latest;
        const String path = String("/faceMeta/slot") + slot;
        if (!databaseRequest("GET", robotPath(path), "", &latest)) {
          chikoLog(LOG_TAG, "Could not verify face %u deletion; retained.", slot);
        } else {
          JsonDocument current;
          if (deserializeJson(current, latest) ||
              !faceDeletionMatches(current.as<JsonVariantConst>(),
                                   faceManifests[slot].revision)) {
            chikoLog(LOG_TAG, "Face %u changed before deletion; retained.", slot);
          } else if (!removePaintedFace(slot)) {
            chikoLog(LOG_TAG, "Could not remove offline face %u.", slot);
          } else {
            lastStatePublish = millis() - STATE_PUBLISH_INTERVAL_MS;
          }
        }
        completeFaceSyncProgressStep();
        completeFaceSyncSlot();
        break;
      }
      if (exists &&
          strcmp(existing.revision, faceManifests[slot].revision) == 0) {
        completeFaceSyncSlot();
        continue;
      }
      if (!beginPaintedFaceUpdate(slot, faceManifests[slot])) {
        chikoLog(LOG_TAG, "Could not start offline face %u update.", slot);
        completeFaceSyncSlot();
        continue;
      }
      faceSyncFrame = 0;
      faceUpdateStarted = true;
    }
    const PaintedFaceManifest& manifest = faceManifests[slot];
    const uint8_t total =
        manifest.counts[0] + manifest.counts[1] + manifest.counts[2];
    if (faceSyncFrame < total) {
      String response;
      const String path = String("/faceData/slot") + slot + "/frame" +
                          faceSyncFrame;
      JsonDocument document;
      if (!databaseRequest("GET", robotPath(path), "", &response) ||
          deserializeJson(document, response) || !document.is<const char*>() ||
          !appendPaintedFaceFrame(document.as<const char*>())) {
        chikoLog(LOG_TAG, "Could not synchronize face %u frame %u.", slot,
                 faceSyncFrame);
        cancelPaintedFaceUpdate();
        faceUpdateStarted = false;
        completeFaceSyncSlot();
      } else {
        ++faceSyncFrame;
        completeFaceSyncProgressStep();
      }
    } else {
      String response;
      const String path = String("/faceMeta/slot") + slot;
      JsonDocument document;
      PaintedFaceManifest latest = {};
      if (!databaseRequest("GET", robotPath(path), "", &response) ||
          deserializeJson(document, response) ||
          !parseFaceManifest(document.as<JsonVariantConst>(), &latest) ||
          strcmp(latest.revision, manifest.revision) != 0) {
        chikoLog(LOG_TAG, "Face %u changed during sync; previous face retained.",
                 slot);
        cancelPaintedFaceUpdate();
      } else if (!finishPaintedFaceUpdate()) {
        chikoLog(LOG_TAG, "Could not finish face %u synchronization.", slot);
        cancelPaintedFaceUpdate();
      } else {
        chikoLog(LOG_TAG, "Synchronized face %u for offline playback.", slot);
        lastStatePublish = millis() - STATE_PUBLISH_INTERVAL_MS;
      }
      faceUpdateStarted = false;
      completeFaceSyncProgressStep();
      completeFaceSyncSlot();
    }
    break;
  }
  if (faceSyncSlot >= PAINTED_FACE_SLOTS) {
    faceSyncActive = false;
    if (faceSyncTotalWork) {
      faceSyncProgressHideAt = millis() + 1500;
      faceSyncProgressHidePending = true;
      setChikoFaceSyncProgress(true, 100);
    } else {
      clearFaceSyncProgress();
    }
  }
  lastFaceStep = millis();
}

bool cancelStartsBeforeStop() {
  String responseBody;
  if (!databaseRequest("GET", robotPath("/commands"), "", &responseBody)) {
    chikoLog(LOG_TAG, "Could not check earlier queued starts after Stop.");
    return false;
  }
  if (responseBody == "null") return true;
  JsonDocument commands;
  if (deserializeJson(commands, responseBody) || !commands.is<JsonObject>()) {
    chikoLog(LOG_TAG, "Cloud command queue was invalid after Stop.");
    return false;
  }
  for (JsonPairConst entry : commands.as<JsonObjectConst>()) {
    const char* id = entry.key().c_str();
    if (isStartBeforeStop(id, entry.value(), pendingStop.id.c_str(),
                          pendingCommand.id.c_str()) &&
        !databaseRequest("DELETE", robotPath(String("/commands/") + id), "", nullptr)) {
      chikoLog(LOG_TAG, "Could not cancel an earlier queued start after Stop.");
      return false;
    }
  }
  return true;
}

void finishPendingCommand(PendingCommand& pending) {
  if (pending.result.isEmpty()) {
    chikoLog(LOG_TAG, "Pending command has no result; cloud commands paused.");
    return;
  }
  if (!pending.resultPersisted) {
    if (!persistPendingCommand(pending)) return;
    pending.resultPersisted = true;
  }
  if (&pending == &pendingStop && !cancelStartsBeforeStop()) return;
  if (!databaseRequest("PUT", robotPath(String("/results/") + pending.id),
                       pending.result, nullptr)) {
    chikoLog(LOG_TAG, "Could not publish command result; retrying without re-execution.");
    return;
  }
  if (!databaseRequest("DELETE", robotPath(String("/commands/") + pending.id),
                       "", nullptr)) {
    chikoLog(LOG_TAG, "Command completed but could not be removed from queue.");
    return;
  }
  if (pending.discardResult &&
      !databaseRequest("DELETE", robotPath(String("/results/") + pending.id),
                       "", nullptr)) {
    chikoLog(LOG_TAG, "Could not remove internal command result; retrying cleanup.");
    return;
  }
  const char* postCommand = pending.postCommand;
  pending.postCommand = nullptr;
  clearPendingCommand(pending);
  if (postCommand && commandCompletionHandler) {
    commandCompletionHandler(postCommand);
  }
}

void preparePendingCommand(PendingCommand& pending, const String& commandId,
                           JsonVariantConst queuedCommand) {
  String commandJson;
  if (serializeJson(queuedCommand, commandJson) != measureJson(queuedCommand)) {
    chikoLog(LOG_TAG, "Could not serialize cloud command.");
    return;
  }
  pending.id = commandId;
  pending.postCommand = nullptr;
  pending.discardResult = isFaceSyncCommand(queuedCommand);
  if (pending.id != commandId || !persistPendingCommand(pending)) {
    pending.id = "";
    return;
  }
  char resultJson[512] = "{\"ok\":false,\"error\":\"unsupported command\"}";
  bool succeeded = false;
  const uint64_t expiresAt = queuedCommand["expiresAt"].as<uint64_t>();
  const time_t currentTime = time(nullptr);
  const uint64_t nowMilliseconds =
      currentTime >= 1577836800
          ? static_cast<uint64_t>(currentTime) * 1000ULL
          : 0;
  if (expiresAt > 0 && nowMilliseconds > 0 &&
      expiresAt < nowMilliseconds) {
    snprintf(resultJson, sizeof(resultJson),
             "{\"ok\":false,\"error\":\"command expired before reaching the robot\"}");
  } else if (isFaceSyncCommand(queuedCommand)) {
    lastFacePoll = millis() - FACE_POLL_INTERVAL_MS;
    snprintf(resultJson, sizeof(resultJson), "{\"ok\":true}");
    succeeded = true;
  } else {
    succeeded = commandHandler != nullptr &&
                commandHandler(commandJson.c_str(), resultJson,
                               sizeof(resultJson));
    if (succeeded) {
      const char* type = queuedCommand["type"] | "";
      if (strcmp(type, "powerOff") == 0) pending.postCommand = "powerOff";
      else if (strcmp(type, "updateFirmware") == 0) {
        pending.postCommand = "updateFirmware";
      }
      else if (strcmp(type, "reboot") == 0 ||
               strcmp(type, "resetSettings") == 0) {
        pending.postCommand = "reboot";
      }
    }
    lastStatePublish = millis() - STATE_PUBLISH_INTERVAL_MS;
  }
  JsonDocument result;
  if (deserializeJson(result, resultJson)) {
    result.clear();
    result["ok"] = succeeded;
  }
  result["ok"] = succeeded;
  result["completedAt"] = nowMilliseconds;
  if (result.overflowed() ||
      serializeJson(result, pending.result) != measureJson(result)) {
    pending.result =
        "{\"ok\":false,\"error\":\"Command may have run; result could not be saved.\"}";
    chikoLog(LOG_TAG, "Could not serialize cloud command result.");
  }
}

void pollPendingCommands() {
  if (pendingStop.id.isEmpty()) {
    String responseBody;
    if (!databaseRequest("GET", robotPath("/commands"), "", &responseBody)) {
      chikoLog(LOG_TAG, "Failed to poll cloud commands.");
      return;
    }
    if (responseBody != "null") {
      JsonDocument commands;
      if (deserializeJson(commands, responseBody) || !commands.is<JsonObject>()) {
        chikoLog(LOG_TAG, "Cloud command queue was invalid.");
        return;
      }
      JsonObjectConst queue = commands.as<JsonObjectConst>();
      if (!pendingCommand.id.isEmpty()) {
        const char* stopId = findQueuedStop(queue, pendingCommand.id.c_str());
        if (stopId != nullptr)
          preparePendingCommand(pendingStop, stopId, queue[stopId]);
      } else if (queue.size() != 0) {
        auto iterator = queue.begin();
        preparePendingCommand(pendingCommand, iterator->key().c_str(), iterator->value());
      }
    }
  }
}

void processOneCommand() {
  pollPendingCommands();
  if (!pendingStop.id.isEmpty()) finishPendingCommand(pendingStop);
  if (!pendingCommand.id.isEmpty()) finishPendingCommand(pendingCommand);
}

enum class CommandStreamResult { Command, Maintenance, Retry, AuthExpired };

bool trustedStreamUrl(const String& url) {
  if (!url.startsWith("https://") || url.indexOf('\r') >= 0 ||
      url.indexOf('\n') >= 0) {
    return false;
  }
  const int hostStart = 8;
  int hostEnd = url.indexOf('/', hostStart);
  if (hostEnd < 0) hostEnd = url.length();
  String host = url.substring(hostStart, hostEnd);
  host.toLowerCase();
  return host.indexOf('@') < 0 && host.indexOf(':') < 0 &&
         (host.endsWith(".firebaseio.com") ||
          host.endsWith(".firebasedatabase.app"));
}

bool commandStreamNeedsMaintenance() {
  const unsigned long now = millis();
  return WiFi.status() != WL_CONNECTED ||
         static_cast<int32_t>(now - tokenExpiresAt) >= 0 ||
         now - lastConfigPoll >= CONFIG_POLL_INTERVAL_MS ||
         now - lastStatePublish >= STATE_PUBLISH_INTERVAL_MS ||
         hasRequestedStatePublish() ||
         (!faceSyncActive && now - lastFacePoll >= FACE_POLL_INTERVAL_MS) ||
         (faceSyncActive && now - lastFaceStep >= FACE_STEP_INTERVAL_MS);
}

CommandStreamResult readCommandStream(String& eventName, String& eventData) {
  FirebaseSecureClient client;
  client.setCACert(ROOT_CA);
  HTTPClient http;
  String url = databaseUrl(robotPath("/commands") + ".json?auth=" + idToken);
  if (!trustedStreamUrl(url)) {
    chikoLog(LOG_TAG, "Command stream URL is not a trusted Firebase endpoint.");
    return CommandStreamResult::Retry;
  }

  const char* headers[] = {"Content-Type", "Transfer-Encoding"};
  int status = 0;
  for (uint8_t redirects = 0; redirects < 4; ++redirects) {
    if (!http.begin(client, url)) {
      chikoLog(LOG_TAG, "Could not initialize Firebase command stream.");
      return CommandStreamResult::Retry;
    }
    http.setTimeout(8000);
    http.collectHeaders(headers, 2);
    http.addHeader("Accept", "text/event-stream");
    status = http.GET();
    if (status != 301 && status != 302 && status != 307 && status != 308) {
      break;
    }
    String location = http.getLocation();
    http.end();
    if (!trustedStreamUrl(location)) {
      chikoLog(LOG_TAG, "Rejected untrusted Firebase stream redirect.");
      return CommandStreamResult::Retry;
    }
    if (location.indexOf("?auth=") < 0 &&
        location.indexOf("&auth=") < 0) {
      location += location.indexOf('?') >= 0 ? "&auth=" : "?auth=";
      location += idToken;
    }
    url = location;
  }
  if (status == 401) return CommandStreamResult::AuthExpired;
  if (status != 200) {
    chikoLog(LOG_TAG, "Firebase command stream failed (HTTP %d).", status);
    return CommandStreamResult::Retry;
  }
  String contentType = http.header("Content-Type");
  contentType.toLowerCase();
  if (!contentType.startsWith("text/event-stream")) {
    chikoLog(LOG_TAG, "Firebase command stream returned an invalid content type.");
    return CommandStreamResult::Retry;
  }
  String transferEncoding = http.header("Transfer-Encoding");
  transferEncoding.toLowerCase();
  if (!transferEncoding.isEmpty() && transferEncoding != "chunked" &&
      transferEncoding != "identity") {
    chikoLog(LOG_TAG, "Firebase command stream uses unsupported transfer encoding.");
    return CommandStreamResult::Retry;
  }
  std::unique_ptr<FirebaseStreamParser> parser(
      new (std::nothrow) FirebaseStreamParser(transferEncoding == "chunked"));
  if (!parser) {
    chikoLog(LOG_TAG, "Not enough memory for Firebase command stream.");
    return CommandStreamResult::Retry;
  }
  NetworkClient* stream = http.getStreamPtr();
  if (stream == nullptr) {
    chikoLog(LOG_TAG, "Firebase command stream is unavailable.");
    return CommandStreamResult::Retry;
  }
  static bool reported = false;
  if (!reported) {
    chikoLog(LOG_TAG, "Firebase command stream connected.");
    reported = true;
  }
  unsigned long lastData = millis();
  while (!commandStreamNeedsMaintenance()) {
    while (stream->available() > 0) {
      const int character = stream->read();
      if (character < 0) break;
      lastData = millis();
      const FirebaseStreamParser::Result result =
          parser->feed(static_cast<char>(character));
      if (result == FirebaseStreamParser::Result::Invalid ||
          result == FirebaseStreamParser::Result::End) {
        chikoLog(LOG_TAG, "Firebase command stream ended or exceeded its buffer.");
        return CommandStreamResult::Retry;
      }
      if (result != FirebaseStreamParser::Result::Event) continue;

      const char* type = parser->event();
      if (strcmp(type, "auth_revoked") == 0) {
        chikoLog(LOG_TAG, "Firebase command stream authentication expired.");
        return CommandStreamResult::AuthExpired;
      }
      if (strcmp(type, "cancel") == 0) {
        chikoLog(LOG_TAG, "Firebase command stream was cancelled by the server.");
        return CommandStreamResult::Retry;
      }
      if (strcmp(type, "put") == 0 || strcmp(type, "patch") == 0) {
        JsonDocument message;
        if (deserializeJson(message, parser->data()) ||
            !message["path"].is<const char*>()) {
          chikoLog(LOG_TAG, "Firebase command stream event was invalid.");
          return CommandStreamResult::Retry;
        }
        JsonVariantConst data = message["data"];
        if (data.isUnbound()) {
          chikoLog(LOG_TAG, "Firebase command stream event has no data.");
          return CommandStreamResult::Retry;
        }
        const char* path = message["path"].as<const char*>();
        if (!data.isNull() &&
            !(strcmp(path, "/") == 0 && data.is<JsonObjectConst>() &&
              data.as<JsonObjectConst>().size() == 0)) {
          eventName = type;
          eventData = parser->data();
          if (eventName != type ||
              eventData.length() != strlen(parser->data())) {
            chikoLog(LOG_TAG, "Could not retain Firebase command stream event.");
            return CommandStreamResult::Retry;
          }
          return CommandStreamResult::Command;
        }
      }
      parser->resetEvent();
    }
    if (!stream->connected() || millis() - lastData >= 90000) {
      chikoLog(LOG_TAG, "Firebase command stream disconnected.");
      return CommandStreamResult::Retry;
    }
    vTaskDelay(pdMS_TO_TICKS(5));
  }
  return CommandStreamResult::Maintenance;
}

bool processStreamCommand(const String& eventName, const String& eventData) {
  JsonDocument message;
  if (deserializeJson(message, eventData) ||
      !message["path"].is<const char*>()) {
    chikoLog(LOG_TAG, "Could not parse Firebase command stream event.");
    return false;
  }
  const char* path = message["path"].as<const char*>();
  JsonVariantConst command = message["data"];
  String commandId;
  if (eventName != "put") {
    return false;
  }
  if (strcmp(path, "/") == 0 && command.is<JsonObjectConst>()) {
    JsonObjectConst commands = command.as<JsonObjectConst>();
    if (commands.size() == 0) return true;
    auto iterator = commands.begin();
    commandId = iterator->key().c_str();
    command = iterator->value();
  } else if (path[0] == '/' && path[1] != '\0' &&
             strchr(path + 1, '/') == nullptr &&
             command.is<JsonObjectConst>()) {
    commandId = path + 1;
  } else {
    return false;
  }
  if (commandId.isEmpty()) {
    chikoLog(LOG_TAG, "Firebase stream command ID is invalid.");
    return false;
  }
  preparePendingCommand(pendingCommand, commandId, command);
  return true;
}

void FirebaseTask(void*) {
  if (!firebaseConfigured()) {
    chikoLog(LOG_TAG, "Firebase API key or database URL is not configured.");
    vTaskDelete(nullptr);
    return;
  }
  if (!userId.isEmpty() && refreshToken.isEmpty()) {
    chikoLog(LOG_TAG,
             "Stored robot ID has no refresh token; refusing to create a new identity.");
    vTaskDelete(nullptr);
    return;
  }
  bool deviceRegistered = false;
  bool streamRetryPending = false;
  bool streamAuthRefreshAttempted = false;
  unsigned long lastStreamFailure = 0;
  while (true) {
    if (WiFi.status() != WL_CONNECTED) {
      if (faceUpdateStarted) cancelPaintedFaceUpdate();
      faceUpdateStarted = false;
      faceSyncActive = false;
      clearFaceSyncProgress();
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }
    if (idToken.isEmpty() ||
        static_cast<int32_t>(millis() - tokenExpiresAt) >= 0) {
      const bool authenticated =
          refreshToken.isEmpty() ? signUpAnonymous() : refreshAuthentication();
      if (!authenticated) {
        clearFaceSyncProgress();
        vTaskDelay(pdMS_TO_TICKS(10000));
        continue;
      }
      deviceRegistered = false;
      streamRetryPending = false;
      syncedConfig = "";
      lastConfigPoll = 0;
      lastStatePublish = 0;
      if (faceUpdateStarted) cancelPaintedFaceUpdate();
      faceUpdateStarted = false;
      faceSyncActive = false;
      clearFaceSyncProgress();
      lastFacePoll = millis() - FACE_POLL_INTERVAL_MS;
    }
    if (!deviceRegistered) {
      if (!registerRobotDevice()) {
        vTaskDelay(pdMS_TO_TICKS(5000));
        continue;
      }
      deviceRegistered = true;
    }
    if (isChikoFirmwareUpdateActive()) {
      const unsigned long now = millis();
      if (takeRequestedStatePublish() ||
          now - lastStatePublish >= STATE_PUBLISH_INTERVAL_MS) {
        lastStatePublish = now;
        publishState();
      }
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    unsigned long now = millis();
    if (!pendingCommand.id.isEmpty() || !pendingStop.id.isEmpty() || streamRetryPending) {
      if (now - lastCommandPoll >= COMMAND_POLL_INTERVAL_MS) {
        lastCommandPoll = now;
        processOneCommand();
      }
      if (streamRetryPending &&
          millis() - lastStreamFailure >= STREAM_RETRY_INTERVAL_MS) {
        streamRetryPending = false;
      }
    } else {
      bool pollCommands = false;
      {
        String eventName;
        String eventData;
        const CommandStreamResult result =
            readCommandStream(eventName, eventData);
        if (result == CommandStreamResult::AuthExpired) {
          if (!streamAuthRefreshAttempted) {
            streamAuthRefreshAttempted = true;
            idToken = "";
            continue;
          }
          chikoLog(LOG_TAG, "Command stream authentication still rejected after refresh.");
          streamRetryPending = true;
          lastStreamFailure = millis();
          lastCommandPoll = millis();
          pollCommands = true;
        } else if (result == CommandStreamResult::Command) {
          streamAuthRefreshAttempted = false;
          lastCommandPoll = millis();
          pollCommands = !processStreamCommand(eventName, eventData);
        } else if (result == CommandStreamResult::Retry) {
          streamRetryPending = true;
          lastStreamFailure = millis();
          lastCommandPoll = millis();
          pollCommands = true;
        } else {
          streamAuthRefreshAttempted = false;
        }
      }
      if (pollCommands) processOneCommand();
      else if (!pendingCommand.id.isEmpty()) finishPendingCommand(pendingCommand);
    }
    now = millis();
    if (now - lastConfigPoll >= CONFIG_POLL_INTERVAL_MS) {
      lastConfigPoll = now;
      syncConfig();
    }
    now = millis();
    if (takeRequestedStatePublish() ||
        now - lastStatePublish >= STATE_PUBLISH_INTERVAL_MS) {
      lastStatePublish = now;
      publishState();
    }
    now = millis();
    if (pendingCommand.id.isEmpty() && pendingStop.id.isEmpty()) {
      if (!faceSyncActive && now - lastFacePoll >= FACE_POLL_INTERVAL_MS) {
        lastFacePoll = now;
        startFaceSync();
      } else if (faceSyncActive &&
                 now - lastFaceStep >= FACE_STEP_INTERVAL_MS) {
        advanceFaceSync();
      }
    }
    now = millis();
    if (faceSyncProgressHidePending &&
        static_cast<int32_t>(now - faceSyncProgressHideAt) >= 0) {
      clearFaceSyncProgress();
    }
    vTaskDelay(pdMS_TO_TICKS(100));
  }
}

}  // namespace

void notifyChikoFirebaseStateChanged() {
  requestStatePublish();
}

void initializeChikoFirebase(ChikoFirebaseCommandHandler commandCallback,
                             ChikoFirebaseConfigHandler configCallback,
                             ChikoFirebaseStateHandler stateCallback,
                             ChikoFirebaseConfigExportHandler exportCallback,
                             ChikoFirebaseCommandCompletionHandler completionCallback) {
  commandHandler = commandCallback;
  configHandler = configCallback;
  stateHandler = stateCallback;
  exportConfigHandler = exportCallback;
  commandCompletionHandler = completionCallback;
  if (!loadStoredIdentity()) {
    return;
  }
  if (!loadPendingCommand(pendingCommand) || !loadPendingCommand(pendingStop)) {
    return;
  }
  if (!firebaseConfigured()) {
    chikoLog(LOG_TAG, "Firebase is disabled; create include/chiko_firebase_config.local.h.");
    return;
  }
  if (firebaseTaskHandle != nullptr) {
    return;
  }
  const BaseType_t result = xTaskCreatePinnedToCore(
      FirebaseTask, "FirebaseTask", 12000, nullptr, 1, &firebaseTaskHandle, 0);
  if (result != pdPASS) {
    firebaseTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create Firebase task.");
  }
}

bool getChikoFirebaseRobotId(char* output, size_t outputCapacity) {
  if (output == nullptr || outputCapacity == 0) {
    return false;
  }
  portENTER_CRITICAL(&robotIdMux);
  const size_t length = strlen(robotIdForDisplay);
  const bool available = length > 0 && length < outputCapacity;
  if (available) {
    memcpy(output, robotIdForDisplay, length + 1);
  } else {
    output[0] = '\0';
  }
  portEXIT_CRITICAL(&robotIdMux);
  return available;
}

const char* getChikoFirebaseRootCa() {
  return ROOT_CA;
}

bool isChikoFirebaseConfigured() {
  return firebaseConfigured();
}
