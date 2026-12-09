#ifndef CHIKO_FIREBASE_FACE_SYNC_H
#define CHIKO_FIREBASE_FACE_SYNC_H

#include <ArduinoJson.h>
#include <string.h>

inline bool isFaceSyncCommand(JsonVariantConst command) {
  return command.is<JsonObjectConst>() &&
         strcmp(command["type"] | "", "syncFaces") == 0;
}

inline bool faceDeletionMatches(JsonVariantConst current, const char* revision) {
  if (current.isNull()) return revision[0] == '\0';
  if (!current.is<JsonObjectConst>() || current["deleted"] != true ||
      revision[0] == '\0') return false;
  return strcmp(current["revision"] | "", revision) == 0;
}

#endif
