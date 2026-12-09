#include "chiko_painted_faces.h"

#include <Arduino.h>
#include <FS.h>
#include <SPIFFS.h>
#include <esp_partition.h>
#include <mbedtls/base64.h>
#include <string.h>

#include "chiko_logs.h"

namespace {

constexpr uint32_t FACE_MAGIC = 0x31464350;
constexpr char LOG_TAG[] = "PAINTED_FACE";
struct FaceHeader {
  uint32_t magic;
  uint32_t generation;
  PaintedFaceManifest manifest;
};
struct FaceSlot {
  int8_t file = -1;
  FaceHeader header = {};
};

FaceSlot slots[PAINTED_FACE_SLOTS];
bool pinned[PAINTED_FACE_SLOTS] = {};
SemaphoreHandle_t faceMutex = nullptr;
bool available = false;
File updateFile;
FaceHeader updateHeader = {};
uint8_t updateSlot = 0;
int8_t updateFileIndex = -1;
uint8_t updateFrames = 0;
uint32_t updateCrc = 0;

uint32_t crcBytes(uint32_t crc, const uint8_t* bytes, size_t count) {
  for (size_t i = 0; i < count; ++i) {
    crc ^= bytes[i];
    for (uint8_t bit = 0; bit < 8; ++bit) {
      crc = (crc >> 1) ^ (0xedb88320u & (0u - (crc & 1u)));
    }
  }
  return crc;
}

void facePath(char* path, size_t capacity, uint8_t slot, int8_t file) {
  snprintf(path, capacity, "/face%u%c.dat", slot, file ? 'b' : 'a');
}

uint8_t frameCount(const PaintedFaceManifest& manifest) {
  return manifest.counts[0] + manifest.counts[1] + manifest.counts[2];
}

bool validManifest(const PaintedFaceManifest& manifest, bool allowDeleted) {
  if (strnlen(manifest.revision, sizeof(manifest.revision)) >=
      sizeof(manifest.revision)) return false;
  for (uint8_t phase = 0; phase < PAINTED_FACE_PHASES; ++phase) {
    if (manifest.counts[phase] > PAINTED_FACE_PHASE_MAX_FRAMES) return false;
  }
  const uint8_t count = frameCount(manifest);
  if (!count) return allowDeleted && !manifest.revision[0];
  if (!manifest.revision[0] || !(manifest.counts[0] + manifest.counts[1]))
    return false;
  for (uint8_t frame = 0; frame < count; ++frame) {
    if (manifest.durations[frame] < 20 || manifest.durations[frame] > 60000)
      return false;
  }
  return true;
}

bool isBlankPartition() {
  const esp_partition_t* partition = esp_partition_find_first(
      ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_DATA_SPIFFS, nullptr);
  if (!partition) return false;
  uint8_t bytes[256];
  for (size_t offset = 0; offset < partition->size; offset += sizeof(bytes)) {
    const size_t count = min(sizeof(bytes),
                             static_cast<size_t>(partition->size) - offset);
    if (esp_partition_read(partition, offset, bytes, count) != ESP_OK) return false;
    for (size_t i = 0; i < count; ++i) {
      if (bytes[i] != 0xff) return false;
    }
  }
  return true;
}

bool readExact(File& file, void* output, size_t size, uint32_t* crc) {
  if (file.read(static_cast<uint8_t*>(output), size) != size) return false;
  if (crc) *crc = crcBytes(*crc, static_cast<const uint8_t*>(output), size);
  return true;
}

bool validateFile(uint8_t slot, int8_t index, FaceHeader* header) {
  char path[20];
  facePath(path, sizeof(path), slot, index);
  File file = SPIFFS.open(path, FILE_READ);
  if (!file) return false;
  uint32_t crc = 0xffffffffu;
  FaceHeader candidate = {};
  if (!readExact(file, &candidate, sizeof(candidate), &crc) ||
      candidate.magic != FACE_MAGIC ||
      !validManifest(candidate.manifest, true)) return false;
  uint8_t encoded[PAINTED_FACE_MAX_ENCODED_BYTES];
  uint8_t bitmap[PAINTED_FACE_BITMAP_BYTES];
  for (uint8_t frame = 0; frame < frameCount(candidate.manifest); ++frame) {
    uint16_t size = 0;
    if (!readExact(file, &size, sizeof(size), &crc) ||
        size == 0 || size > sizeof(encoded) ||
        !readExact(file, encoded, size, &crc) ||
        !decodePaintedFaceBitmap(encoded, size, bitmap, sizeof(bitmap))) {
      return false;
    }
  }
  uint32_t storedCrc = 0;
  if (!readExact(file, &storedCrc, sizeof(storedCrc), nullptr) ||
      storedCrc != (crc ^ 0xffffffffu) || file.available()) return false;
  *header = candidate;
  return true;
}

bool writeUpdate(const void* data, size_t size) {
  if (updateFile.write(static_cast<const uint8_t*>(data), size) != size) {
    chikoLog(LOG_TAG, "Could not write face update.");
    return false;
  }
  updateCrc = crcBytes(updateCrc, static_cast<const uint8_t*>(data), size);
  return true;
}

}  // namespace

bool initializePaintedFaces() {
  faceMutex = xSemaphoreCreateMutex();
  if (!faceMutex) {
    chikoLog(LOG_TAG, "Could not allocate face storage mutex.");
    return false;
  }
  if (!SPIFFS.begin(false)) {
    if (!isBlankPartition() || !SPIFFS.begin(true)) {
      chikoLog(LOG_TAG, "Face filesystem unavailable; existing data was not formatted.");
      return false;
    }
  }
  for (uint8_t slot = 0; slot < PAINTED_FACE_SLOTS; ++slot) {
    for (int8_t index = 0; index < 2; ++index) {
      FaceHeader header = {};
      if (validateFile(slot, index, &header) &&
          (slots[slot].file < 0 ||
           static_cast<int32_t>(header.generation -
                                slots[slot].header.generation) > 0)) {
        slots[slot].file = index;
        slots[slot].header = header;
      }
    }
  }
  available = true;
  return true;
}

bool getPaintedFaceManifest(uint8_t slot, PaintedFaceManifest* manifest) {
  if (!available || !manifest || slot >= PAINTED_FACE_SLOTS) return false;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  const bool found = slots[slot].file >= 0 &&
                     frameCount(slots[slot].header.manifest) > 0;
  if (found) *manifest = slots[slot].header.manifest;
  xSemaphoreGive(faceMutex);
  return found;
}

bool pinPaintedFace(uint8_t slot, PaintedFaceManifest* manifest) {
  if (!available || !manifest || slot >= PAINTED_FACE_SLOTS) return false;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  const bool found = !pinned[slot] &&
                     !(updateFile && updateSlot == slot) &&
                     slots[slot].file >= 0 &&
                     frameCount(slots[slot].header.manifest) > 0;
  if (found) {
    pinned[slot] = true;
    *manifest = slots[slot].header.manifest;
  }
  xSemaphoreGive(faceMutex);
  return found;
}

void unpinPaintedFace(uint8_t slot) {
  if (!available || slot >= PAINTED_FACE_SLOTS) return;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  pinned[slot] = false;
  xSemaphoreGive(faceMutex);
}

bool readPaintedFaceFrame(uint8_t slot, const char* revision, uint8_t frame,
                          uint8_t* bitmap) {
  if (!available || slot >= PAINTED_FACE_SLOTS || !revision || !bitmap)
    return false;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  const FaceSlot& face = slots[slot];
  bool ok = face.file >= 0 &&
            strcmp(face.header.manifest.revision, revision) == 0 &&
            frame < frameCount(face.header.manifest);
  if (ok) {
    char path[20];
    facePath(path, sizeof(path), slot, face.file);
    File file = SPIFFS.open(path, FILE_READ);
    ok = file && file.seek(sizeof(FaceHeader));
    uint8_t encoded[PAINTED_FACE_MAX_ENCODED_BYTES];
    for (uint8_t index = 0; ok && index <= frame; ++index) {
      uint16_t size = 0;
      ok = readExact(file, &size, sizeof(size), nullptr) &&
           size > 0 && size <= sizeof(encoded);
      if (ok && index == frame) {
        ok = readExact(file, encoded, size, nullptr) &&
             decodePaintedFaceBitmap(encoded, size, bitmap,
                                     PAINTED_FACE_BITMAP_BYTES);
      } else if (ok) {
        ok = file.seek(file.position() + size);
      }
    }
  }
  xSemaphoreGive(faceMutex);
  if (!ok) chikoLog(LOG_TAG, "Could not read face frame for slot %u.", slot);
  return ok;
}

bool beginPaintedFaceUpdate(uint8_t slot, const PaintedFaceManifest& manifest) {
  if (!available || slot >= PAINTED_FACE_SLOTS ||
      !validManifest(manifest, true) || updateFile) return false;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  if (pinned[slot]) {
    xSemaphoreGive(faceMutex);
    return false;
  }
  updateSlot = slot;
  updateFileIndex = slots[slot].file == 0 ? 1 : 0;
  updateHeader = {};
  updateHeader.magic = FACE_MAGIC;
  updateHeader.generation = slots[slot].file < 0
                                ? 1 : slots[slot].header.generation + 1;
  updateHeader.manifest = manifest;
  updateFrames = 0;
  updateCrc = 0xffffffffu;
  char path[20];
  facePath(path, sizeof(path), slot, updateFileIndex);
  updateFile = SPIFFS.open(path, FILE_WRITE);
  const bool ok = updateFile && writeUpdate(&updateHeader, sizeof(updateHeader));
  if (!ok) updateFile.close();
  xSemaphoreGive(faceMutex);
  return ok;
}

bool appendPaintedFaceFrame(const char* base64) {
  if (!available || !updateFile || !base64 ||
      updateFrames >= frameCount(updateHeader.manifest)) return false;
  uint8_t encoded[PAINTED_FACE_MAX_ENCODED_BYTES];
  uint8_t bitmap[PAINTED_FACE_BITMAP_BYTES];
  size_t size = 0;
  if (mbedtls_base64_decode(encoded, sizeof(encoded), &size,
                            reinterpret_cast<const unsigned char*>(base64),
                            strlen(base64)) != 0 ||
      !size || size > sizeof(encoded) ||
      !decodePaintedFaceBitmap(encoded, size, bitmap, sizeof(bitmap))) {
    chikoLog(LOG_TAG, "Invalid compressed face frame.");
    return false;
  }
  const uint16_t storedSize = static_cast<uint16_t>(size);
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  const bool ok = writeUpdate(&storedSize, sizeof(storedSize)) &&
                  writeUpdate(encoded, size);
  if (ok) ++updateFrames;
  xSemaphoreGive(faceMutex);
  return ok;
}

bool finishPaintedFaceUpdate() {
  if (!available || !updateFile ||
      updateFrames != frameCount(updateHeader.manifest)) return false;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  const uint32_t finalCrc = updateCrc ^ 0xffffffffu;
  bool ok = updateFile.write(reinterpret_cast<const uint8_t*>(&finalCrc),
                             sizeof(finalCrc)) == sizeof(finalCrc);
  updateFile.close();
  FaceHeader verified = {};
  ok = ok && validateFile(updateSlot, updateFileIndex, &verified) &&
       verified.generation == updateHeader.generation;
  if (ok) {
    slots[updateSlot].file = updateFileIndex;
    slots[updateSlot].header = verified;
  } else {
    chikoLog(LOG_TAG, "Face update failed validation; previous face retained.");
  }
  xSemaphoreGive(faceMutex);
  return ok;
}

void cancelPaintedFaceUpdate() {
  if (!available || !updateFile) return;
  xSemaphoreTake(faceMutex, portMAX_DELAY);
  updateFile.close();
  xSemaphoreGive(faceMutex);
}

bool removePaintedFace(uint8_t slot) {
  PaintedFaceManifest deleted = {};
  return beginPaintedFaceUpdate(slot, deleted) && finishPaintedFaceUpdate();
}
