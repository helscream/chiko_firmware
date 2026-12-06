#include "../lib/chiko_painted_faces/chiko_painted_faces.cpp"

#include <assert.h>

static const char* BLANK_FRAME = "/wD/AP8A/wD/AP8A/wD/AA==";

static PaintedFaceManifest manifest(const char* revision) {
  PaintedFaceManifest result = {};
  strcpy(result.revision, revision);
  result.counts[1] = 1;
  result.durations[0] = 200;
  return result;
}

static void restart() {
  available = false;
  updateFile.close();
  for (uint8_t i = 0; i < PAINTED_FACE_SLOTS; ++i) {
    slots[i] = {};
    pinned[i] = false;
  }
  assert(initializePaintedFaces());
}

int main() {
  assert(initializePaintedFaces());
  PaintedFaceManifest first = manifest("revision_1");
  assert(beginPaintedFaceUpdate(0, first));
  assert(appendPaintedFaceFrame(BLANK_FRAME));
  assert(finishPaintedFaceUpdate());

  PaintedFaceManifest loaded = {};
  uint8_t bitmap[PAINTED_FACE_BITMAP_BYTES];
  assert(pinPaintedFace(0, &loaded));
  assert(!beginPaintedFaceUpdate(0, manifest("revision_2")));
  assert(readPaintedFaceFrame(0, "revision_1", 0, bitmap));
  for (uint8_t byte : bitmap) assert(byte == 0);
  unpinPaintedFace(0);

  assert(beginPaintedFaceUpdate(0, manifest("revision_2")));
  assert(!pinPaintedFace(0, &loaded));
  assert(!appendPaintedFaceFrame("AA=="));
  assert(appendPaintedFaceFrame(BLANK_FRAME));
  cancelPaintedFaceUpdate();
  restart();
  assert(getPaintedFaceManifest(0, &loaded));
  assert(strcmp(loaded.revision, "revision_1") == 0);

  assert(beginPaintedFaceUpdate(0, manifest("revision_2")));
  assert(appendPaintedFaceFrame(BLANK_FRAME));
  assert(finishPaintedFaceUpdate());
  assert(getPaintedFaceManifest(0, &loaded));
  assert(strcmp(loaded.revision, "revision_2") == 0);
  SPIFFS.files["/face0b.dat"]->bytes.back() ^= 1;
  restart();
  assert(getPaintedFaceManifest(0, &loaded));
  assert(strcmp(loaded.revision, "revision_1") == 0);

  assert(removePaintedFace(0));
  restart();
  assert(!getPaintedFaceManifest(0, &loaded));

  available = false;
  SPIFFS.mountable = false;
  memset(fakePartitionBytes, 0xff, sizeof(fakePartitionBytes));
  fakePartitionBytes[100] = 0x42;
  assert(!initializePaintedFaces());
  assert(SPIFFS.formatCalls == 0 && fakePartitionBytes[100] == 0x42);
  memset(fakePartitionBytes, 0xff, sizeof(fakePartitionBytes));
  assert(initializePaintedFaces());
  assert(SPIFFS.formatCalls == 1);
  return 0;
}
