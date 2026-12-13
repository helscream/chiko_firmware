#include <cassert>
#include <cmath>
#include "../lib/chiko_joint/joint_motion_policy.h"

int main() {
  using joint_motion::MotionStep;

  MotionStep step = joint_motion::advance(0, 0, 90, 100, 0.02f, 400, 0, 0);
  assert(step.velocity > 0);
  assert(step.velocity <= 100);
  assert(step.position > 0);

  for (int tick = 0; tick < 1000 && !step.reachedTarget; ++tick) {
    step = joint_motion::advance(step.position, step.velocity, 90, 100,
                                 0.02f, 400, 0, 0);
    assert(std::fabs(step.velocity) <= 100.001f);
  }
  assert(step.reachedTarget);
  assert(std::fabs(step.position - 90) < 0.001f);
  assert(std::fabs(step.velocity) < 0.001f);

  MotionStep moving = joint_motion::advance(0, 0, 90, 100, 0.02f, 400, 0, 0);
  for (int tick = 0; tick < 5; ++tick) {
    moving = joint_motion::advance(moving.position, moving.velocity, 90, 100,
                                   0.02f, 400, 0, 0);
  }
  const float previousVelocity = moving.velocity;
  const MotionStep retargeted =
      joint_motion::advance(moving.position, moving.velocity, -30, 100,
                            0.02f, 400, 0, 0);
  assert(retargeted.velocity > 0);
  assert(retargeted.velocity < previousVelocity);

  const MotionStep reducedSpeed =
      joint_motion::advance(0, 100, 90, 20, 0.02f, 400, 0, 0);
  assert(reducedSpeed.velocity < 100);
  assert(reducedSpeed.velocity > 20);

  const MotionStep eased = joint_motion::advance(0, 0, 90, 100, 0.02f, 400,
                                                 100, 0);
  assert(eased.velocity < joint_motion::advance(0, 0, 90, 100, 0.02f, 400,
                                                0, 0).velocity);
}
