#include <assert.h>
#include <ArduinoJson.h>

#include "../lib/chikobot/firebase_collections.h"

int main() {
  JsonDocument document;
  assert(!deserializeJson(document,
      "{\"actions\":{\"4\":{\"name\":\"last\"},\"0\":{\"name\":\"first\"}}}"));
  assert(normalizeFirebaseCollection(document, "actions", 6));
  assert(document["actions"].is<JsonArray>());
  assert(document["actions"].size() == 2);
  assert(document["actions"][0]["name"] == "first");
  assert(document["actions"][1]["name"] == "last");

  document.clear();
  assert(!deserializeJson(document,
      "{\"actions\":[{\"name\":\"first\"},null,{\"name\":\"third\"}]}"));
  assert(normalizeFirebaseCollection(document, "actions", 6));
  assert(document["actions"].size() == 2);
  assert(document["actions"][1]["name"] == "third");

  document.clear();
  assert(!deserializeJson(document,
      "[{\"name\":\"first\"},null,{\"name\":\"third\"}]"));
  assert(normalizeFirebaseCollection(document, "actions", 6, true));
  assert(document.is<JsonArray>());
  assert(document.size() == 2);
  assert(document[1]["name"] == "third");

  document.clear();
  assert(!deserializeJson(document,
      "{\"4\":{\"name\":\"last\"},\"0\":{\"name\":\"first\"}}"));
  assert(normalizeFirebaseCollection(document, "actions", 6, true));
  assert(document.is<JsonArray>());
  assert(document.size() == 2);
  assert(document[0]["name"] == "first");
  assert(document[1]["name"] == "last");

  document.clear();
  assert(!deserializeJson(document,
      "{\"actions\":[{\"name\":\"first\"},{\"name\":\"second\"}]}"));
  assert(normalizeFirebaseCollection(document, "actions", 6));
  assert(document["actions"].size() == 2);
  assert(document["actions"][1]["name"] == "second");

  document.clear();
  assert(normalizeFirebaseCollection(document, "actions", 6));
  assert(document["actions"].isNull());
  document["collectionsVersion"] = 1;
  assert(normalizeFirebaseCollection(document, "actions", 6));
  assert(document["actions"].is<JsonArray>());
  assert(document["actions"].size() == 0);

  document.clear();
  assert(!deserializeJson(document, "{\"actions\":{\"6\":{\"name\":\"bad\"}}}"));
  assert(!normalizeFirebaseCollection(document, "actions", 6));
  document.clear();
  assert(!deserializeJson(document, "{\"actions\":{\"01\":{\"name\":\"bad\"}}}"));
  assert(!normalizeFirebaseCollection(document, "actions", 6));
  document.clear();
  assert(!deserializeJson(document, "{\"actions\":[{\"name\":\"ok\"},7]}"));
  assert(!normalizeFirebaseCollection(document, "actions", 6));
  document.clear();
  assert(!deserializeJson(document, "{\"actions\":true}"));
  assert(!normalizeFirebaseCollection(document, "actions", 6));
}
