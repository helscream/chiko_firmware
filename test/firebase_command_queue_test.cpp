#include "../lib/chiko_firebase/firebase_command_queue.h"

#include <assert.h>
#include <stdio.h>

int main() {
  JsonDocument commands;
  assert(!deserializeJson(commands,
    "{\"a\":{\"type\":\"runAction\"},\"b\":{\"type\":\"stopAction\"},"
    "\"c\":{\"type\":\"stopAction\"},\"d\":{\"type\":\"eye\"}}"));
  const JsonObjectConst queue = commands.as<JsonObjectConst>();
  assert(strcmp(findQueuedStop(queue, "a"), "b") == 0);
  assert(strcmp(findQueuedStop(queue, "b"), "c") == 0);
  commands["b"]["type"] = "resetPose";
  assert(strcmp(findQueuedStop(queue, "a"), "b") == 0);
  assert(isStartBeforeStop("a", queue["a"], "c", "other"));
  commands["a"]["type"] = "previewRoutine";
  assert(isStartBeforeStop("a", queue["a"], "c", "other"));
  commands["a"]["type"] = "previewAct";
  assert(isStartBeforeStop("a", queue["a"], "c", "other"));
  assert(!isStartBeforeStop("a", queue["a"], "c", "a"));
  assert(!isStartBeforeStop("d", queue["d"], "c", "other"));
  commands["c"]["type"] = "runAct";
  assert(findQueuedStop(commands.as<JsonObjectConst>(), "b") == nullptr);
  commands["b"]["type"] = 42;
  assert(findQueuedStop(commands.as<JsonObjectConst>(), "a") == nullptr);
  puts("Firebase priority-stop selection tests passed.");
}
