#ifndef CHIKO_FIREBASE_COMMAND_QUEUE_H
#define CHIKO_FIREBASE_COMMAND_QUEUE_H

#include <ArduinoJson.h>
#include <string.h>

inline const char* findQueuedStop(JsonObjectConst queue, const char* pendingId) {
  for (JsonPairConst entry : queue) {
    const char* type = entry.value()["type"] | "";
    if (strcmp(entry.key().c_str(), pendingId) != 0 &&
        (strcmp(type, "stopAction") == 0 || strcmp(type, "resetPose") == 0)) {
      return entry.key().c_str();
    }
  }
  return nullptr;
}

inline bool isStartBeforeStop(const char* id, JsonVariantConst command,
                              const char* stopId, const char* pendingId) {
  const char* type = command["type"] | "";
  return strcmp(id, stopId) < 0 && strcmp(id, pendingId) != 0 &&
         (strcmp(type, "runAction") == 0 || strcmp(type, "runAct") == 0 ||
          strcmp(type, "previewRoutine") == 0 || strcmp(type, "previewAct") == 0);
}

#endif
