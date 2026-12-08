#include <cassert>
#include <cstdint>
#include "../lib/chikobot/motion_policy.h"

int main() {
  assert(!jointIdleExpired(29999, 0, 30));
  assert(jointIdleExpired(30000, 0, 30));
  assert(!jointIdleExpired(499, UINT32_MAX - 499, 1));
  assert(jointIdleExpired(500, UINT32_MAX - 499, 1));
  assert(idleJointsMayWake(true, false));
  assert(!idleJointsMayWake(false, false));
  assert(!idleJointsMayWake(true, true));
  assert(routineTapRequestsStop(true, false, 2, 2));
  assert(!routineTapRequestsStop(true, true, 2, 2));
  assert(!routineTapRequestsStop(true, false, 2, 3));
  assert(!routineTapRequestsStop(true, false, -1, -1));
  assert(!routineTapRequestsStop(false, false, 2, 2));
}
