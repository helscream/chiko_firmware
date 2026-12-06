#include "../lib/chiko_painted_faces/face_animation.h"

#include <assert.h>

int main() {
  PaintedFaceManifest face = {};
  face.counts[0] = 2;
  face.counts[1] = 1;
  face.counts[2] = 2;
  for (int i = 0; i < 5; ++i) face.durations[i] = 100;
  PaintedFaceAnimation animation;
  animation.start();
  assert(animation.advance(face, 0) == 0);
  assert(animation.advance(face, 99) == PaintedFaceAnimation::WAIT);
  assert(animation.advance(face, 100) == 1);
  assert(animation.advance(face, 200) == 2);
  assert(animation.advance(face, 300) == 2);
  animation.exit();
  assert(animation.advance(face, 301) == 3);
  animation.exit();
  assert(animation.advance(face, 400) == PaintedFaceAnimation::WAIT);
  assert(animation.advance(face, 401) == 4);
  assert(animation.advance(face, 501) == PaintedFaceAnimation::FINISHED);

  face.counts[0] = 1;
  face.counts[1] = 0;
  face.counts[2] = 0;
  animation.start();
  assert(animation.advance(face, 0) == 0);
  assert(animation.advance(face, 100) == PaintedFaceAnimation::WAIT);
  animation.redraw();
  assert(animation.advance(face, 500) == 0);
  assert(animation.advance(face, 501) == PaintedFaceAnimation::WAIT);
  animation.exit();
  assert(animation.advance(face, 502) == PaintedFaceAnimation::FINISHED);

  face.counts[0] = 1;
  face.counts[1] = 1;
  face.counts[2] = 1;
  face.durations[0] = face.durations[1] = face.durations[2] = 100;
  animation.start();
  animation.exitAfterEntry();
  assert(animation.advance(face, 0) == 0);
  assert(animation.advance(face, 100) == 2);
  assert(animation.advance(face, 200) == PaintedFaceAnimation::FINISHED);

  face.counts[0] = 0;
  animation.start();
  animation.exitAfterEntry();
  assert(animation.advance(face, 0) == 1);
  assert(animation.advance(face, 100) == PaintedFaceAnimation::FINISHED);

  face.counts[0] = 0;
  face.counts[1] = 1;
  face.durations[0] = 100;
  animation.start();
  assert(animation.advance(face, UINT32_MAX - 50) == 0);
  assert(animation.advance(face, 20) == PaintedFaceAnimation::WAIT);
  assert(animation.advance(face, 49) == 0);
  return 0;
}
