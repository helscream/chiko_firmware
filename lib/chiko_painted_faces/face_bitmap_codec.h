#ifndef CHIKO_FACE_BITMAP_CODEC_H
#define CHIKO_FACE_BITMAP_CODEC_H

#include <stddef.h>
#include <stdint.h>

constexpr size_t PAINTED_FACE_BITMAP_BYTES = 128 * 64 / 8;
constexpr size_t PAINTED_FACE_MAX_ENCODED_BYTES =
    PAINTED_FACE_BITMAP_BYTES + (PAINTED_FACE_BITMAP_BYTES + 127) / 128;

// Each control byte encodes 1..128 literal bytes (0..127) or repetitions
// of the following byte (128..255). Bitmap bits are LSB-first within a row.
inline bool decodePaintedFaceBitmap(const uint8_t* input, size_t inputSize,
                                   uint8_t* output, size_t outputSize) {
  if (!input || !output || outputSize != PAINTED_FACE_BITMAP_BYTES) return false;
  size_t source = 0;
  size_t destination = 0;
  while (source < inputSize) {
    const uint8_t control = input[source++];
    const size_t count = (control & 0x7f) + 1;
    if (count > outputSize - destination) return false;
    if (control & 0x80) {
      if (source == inputSize) return false;
      const uint8_t value = input[source++];
      for (size_t i = 0; i < count; ++i) output[destination++] = value;
    } else {
      if (count > inputSize - source) return false;
      for (size_t i = 0; i < count; ++i) output[destination++] = input[source++];
    }
  }
  return destination == outputSize;
}

#endif
