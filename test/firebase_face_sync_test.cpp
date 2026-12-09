#include <assert.h>
#include <ArduinoJson.h>

#include "../lib/chiko_firebase/firebase_face_sync.h"

int main() {
  JsonDocument command;
  assert(!deserializeJson(command, "{\"type\":\"syncFaces\"}"));
  assert(isFaceSyncCommand(command.as<JsonVariantConst>()));
  assert(!deserializeJson(command, "{\"type\":\"runFace\"}"));
  assert(!isFaceSyncCommand(command.as<JsonVariantConst>()));
  assert(!deserializeJson(command, "{\"type\":42}"));
  assert(!isFaceSyncCommand(command.as<JsonVariantConst>()));

  JsonDocument current;
  assert(faceDeletionMatches(current.as<JsonVariantConst>(), ""));
  assert(!faceDeletionMatches(current.as<JsonVariantConst>(), "old"));
  assert(!deserializeJson(current, "{\"deleted\":true,\"revision\":\"r1\"}"));
  assert(faceDeletionMatches(current.as<JsonVariantConst>(), "r1"));
  assert(!faceDeletionMatches(current.as<JsonVariantConst>(), "r2"));
  assert(!faceDeletionMatches(current.as<JsonVariantConst>(), ""));
  assert(!deserializeJson(current, "{\"revision\":\"r1\"}"));
  assert(!faceDeletionMatches(current.as<JsonVariantConst>(), "r1"));
  assert(!deserializeJson(current, "{\"deleted\":true}"));
  assert(!faceDeletionMatches(current.as<JsonVariantConst>(), "r1"));
}
