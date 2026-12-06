#include "../lib/chiko_painted_faces/face_bitmap_codec.h"

#include <assert.h>
#include <string.h>

int main() {
  uint8_t output[PAINTED_FACE_BITMAP_BYTES] = {};
  uint8_t blank[16] = {};
  for (size_t i = 0; i < sizeof(blank); i += 2) {
    blank[i] = 0xff;
    blank[i + 1] = 0;
  }
  assert(decodePaintedFaceBitmap(blank, sizeof(blank), output, sizeof(output)));
  for (uint8_t pixelByte : output) assert(pixelByte == 0);

  const uint8_t edgePixels[] = {
      0, 1, 255, 0, 255, 0, 255, 0, 255, 0,
      255, 0, 255, 0, 255, 0, 253, 0, 0, 128};
  assert(decodePaintedFaceBitmap(edgePixels, sizeof(edgePixels), output,
                                 sizeof(output)));
  assert(output[0] == 1 && output[1023] == 128);
  for (size_t i = 1; i < 1023; ++i) assert(output[i] == 0);

  uint8_t literals[PAINTED_FACE_MAX_ENCODED_BYTES] = {};
  for (size_t block = 0; block < 8; ++block) {
    literals[block * 129] = 127;
    for (size_t i = 0; i < 128; ++i) literals[block * 129 + 1 + i] = i;
  }
  assert(decodePaintedFaceBitmap(literals, sizeof(literals), output,
                                sizeof(output)));
  for (size_t i = 0; i < sizeof(output); ++i) assert(output[i] == i % 128);
  assert(!decodePaintedFaceBitmap(literals, sizeof(literals) - 1, output,
                                 sizeof(output)));
  assert(!decodePaintedFaceBitmap(blank, 1, output, sizeof(output)));
  blank[0] = 0xff;
  assert(!decodePaintedFaceBitmap(blank, sizeof(blank), output,
                                 sizeof(output) - 1));
  return 0;
}
