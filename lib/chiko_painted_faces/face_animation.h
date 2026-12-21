#ifndef CHIKO_FACE_ANIMATION_H
#define CHIKO_FACE_ANIMATION_H

#include "chiko_painted_faces.h"

class PaintedFaceAnimation {
 public:
  static constexpr int WAIT = -1;
  static constexpr int FINISHED = -2;

  void start(uint8_t loopCount = 0) {
    phase_ = 0;
    frame_ = 0;
    loopCount_ = loopCount;
    completedLoops_ = 0;
    visible_ = false;
    redraw_ = false;
    exitAfterEntry_ = false;
    lastFrame_ = -1;
    deadline_ = 0;
  }

  void exit() {
    if (phase_ == 2) return;
    phase_ = 2;
    frame_ = 0;
    visible_ = false;
    redraw_ = false;
  }

  void exitAfterEntry() { exitAfterEntry_ = true; }
  bool isExiting() const { return phase_ == 2; }

  void redraw() {
    if (visible_) {
      visible_ = false;
    } else if (lastFrame_ >= 0) {
      redraw_ = true;
    }
  }

  int advance(const PaintedFaceManifest& manifest, uint32_t now) {
    if (redraw_) {
      redraw_ = false;
      return lastFrame_;
    }
    if (visible_) {
      if (static_cast<int32_t>(now - deadline_) < 0) return WAIT;
      ++frame_;
      visible_ = false;
    }
    for (uint8_t transitions = 0; transitions < 4; ++transitions) {
      const uint8_t count = manifest.counts[phase_];
      if (frame_ < count) {
        const uint8_t index = frame_ +
            (phase_ >= 1 ? manifest.counts[0] : 0) +
            (phase_ >= 2 ? manifest.counts[1] : 0);
        lastFrame_ = index;
        visible_ = true;
        deadline_ = now + manifest.durations[index];
        return index;
      }
      if (phase_ == 0) {
        phase_ = exitAfterEntry_ || (loopCount_ > 0 && !manifest.counts[1])
                     ? 2
                     : 1;
        frame_ = 0;
      } else if (phase_ == 1) {
        if (!count) return WAIT;
        if (loopCount_ > 0 && ++completedLoops_ >= loopCount_) {
          phase_ = 2;
          frame_ = 0;
        } else {
          frame_ = 0;
        }
      } else {
        return FINISHED;
      }
    }
    return WAIT;
  }

 private:
  uint8_t phase_ = 0;
  uint8_t frame_ = 0;
  uint8_t loopCount_ = 0;
  uint8_t completedLoops_ = 0;
  bool visible_ = false;
  bool redraw_ = false;
  bool exitAfterEntry_ = false;
  int8_t lastFrame_ = -1;
  uint32_t deadline_ = 0;
};

#endif
