#pragma once
#include <stdint.h>

inline bool jointIdleExpired(uint32_t now, uint32_t lastActivity,
                             uint16_t timeoutSeconds) {
  return static_cast<uint32_t>(now - lastActivity) >=
         static_cast<uint32_t>(timeoutSeconds) * 1000U;
}

inline bool idleJointsMayWake(bool autoDisabled, bool motionBusy) {
  return autoDisabled && !motionBusy;
}

inline bool routineTapRequestsStop(bool running, bool starting,
                                   int8_t assignedFace, int8_t tappedFace) {
  return running && !starting && assignedFace >= 0 &&
         assignedFace == tappedFace;
}
