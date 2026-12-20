#ifndef CHIKO_JOINT_MOTION_POLICY_H
#define CHIKO_JOINT_MOTION_POLICY_H

#include <math.h>

namespace joint_motion {

struct MotionStep {
  float position;
  float velocity;
  bool reachedTarget;
};

inline float clamp(float value, float minimum, float maximum) {
  return value < minimum ? minimum : (value > maximum ? maximum : value);
}

inline MotionStep advance(float position, float velocity, float target,
                          float maxSpeed, float elapsedSeconds,
                          float baseAcceleration, float easeInPercent,
                          float easeOutPercent) {
  const float distance = target - position;
  if (elapsedSeconds <= 0 || maxSpeed <= 0) {
    return {position, 0, fabsf(distance) <= 0.001f};
  }

  const float easeIn = clamp(easeInPercent, 0, 100) / 100.0f;
  const float easeOut = clamp(easeOutPercent, 0, 100) / 100.0f;
  const float acceleration = baseAcceleration * (1.0f - 0.8f * easeIn);
  const float deceleration = baseAcceleration;
  const float direction = distance >= 0 ? 1.0f : -1.0f;

  const float brakingSpeed = sqrtf(
      2.0f * deceleration * fabsf(distance) / (1.0f + 2.0f * easeOut));
  const float desiredVelocity = direction * fminf(maxSpeed, brakingSpeed);

  const bool slowingDown =
      fabsf(desiredVelocity) < fabsf(velocity) ||
      velocity * desiredVelocity < 0;
  const float maxVelocityChange =
      (slowingDown ? deceleration : acceleration) * elapsedSeconds;
  velocity += clamp(desiredVelocity - velocity, -maxVelocityChange,
                    maxVelocityChange);

  const float nextPosition = position + velocity * elapsedSeconds;
  const bool crossedTarget =
      distance == 0 || (distance > 0 && nextPosition >= target) ||
      (distance < 0 && nextPosition <= target);
  const float settleDistance =
      fmaxf(0.01f, acceleration * elapsedSeconds * elapsedSeconds);
  const bool settled =
      fabsf(target - nextPosition) <= settleDistance &&
      fabsf(velocity) <= deceleration * elapsedSeconds;

  if (crossedTarget || settled) {
    return {target, 0, true};
  }
  return {nextPosition, velocity, false};
}

}  // namespace joint_motion

#endif
