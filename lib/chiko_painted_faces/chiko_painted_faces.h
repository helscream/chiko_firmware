#ifndef CHIKO_PAINTED_FACES_H
#define CHIKO_PAINTED_FACES_H

#include <stddef.h>
#include <stdint.h>

#include "face_bitmap_codec.h"

constexpr uint8_t PAINTED_FACE_SLOTS = 6;
constexpr uint8_t PAINTED_FACE_PHASES = 3;
constexpr uint8_t PAINTED_FACE_PHASE_MAX_FRAMES = 8;
constexpr uint8_t PAINTED_FACE_MAX_FRAMES =
    PAINTED_FACE_PHASES * PAINTED_FACE_PHASE_MAX_FRAMES;
constexpr size_t PAINTED_FACE_REVISION_CAPACITY = 41;

struct PaintedFaceManifest {
  char revision[PAINTED_FACE_REVISION_CAPACITY];
  uint8_t counts[PAINTED_FACE_PHASES];
  uint16_t durations[PAINTED_FACE_MAX_FRAMES];
};

bool initializePaintedFaces();
bool getPaintedFaceManifest(uint8_t slot, PaintedFaceManifest* manifest);
bool pinPaintedFace(uint8_t slot, PaintedFaceManifest* manifest);
void unpinPaintedFace(uint8_t slot);
bool readPaintedFaceFrame(uint8_t slot, const char* revision, uint8_t frame,
                          uint8_t* bitmap);
bool beginPaintedFaceUpdate(uint8_t slot, const PaintedFaceManifest& manifest);
bool appendPaintedFaceFrame(const char* base64);
bool finishPaintedFaceUpdate();
void cancelPaintedFaceUpdate();
bool removePaintedFace(uint8_t slot);

#endif
