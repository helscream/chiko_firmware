#ifndef CHIKO_FIREBASE_COLLECTIONS_H
#define CHIKO_FIREBASE_COLLECTIONS_H

#include <ArduinoJson.h>
#include <stdint.h>

inline bool normalizeFirebaseCollection(JsonDocument& document, const char* key,
                                        uint8_t capacity,
                                        bool rootCollection = false) {
  JsonVariant source;
  if (rootCollection) {
    source = document.as<JsonVariant>();
  } else {
    source = document[key];
  }
  if (source.isNull() &&
      (rootCollection || document["collectionsVersion"] != 1)) return true;
  if (!source.isNull() && !source.is<JsonArray>() && !source.is<JsonObject>())
    return false;

  if (source.is<JsonArray>() && source.as<JsonArray>().size() > capacity)
    return false;
  if (source.is<JsonArray>()) {
    JsonArray values = source.as<JsonArray>();
    for (size_t index = 0; index < values.size();) {
      if (values[index].isNull()) {
        values.remove(index);
      } else {
        ++index;
      }
    }
    return true;
  }
  if (source.is<JsonObject>()) {
    for (JsonPair entry : source.as<JsonObject>()) {
      const char* name = entry.key().c_str();
      if (!name || name[0] < '0' || name[0] > '9' || name[1] != '\0' ||
          static_cast<uint8_t>(name[0] - '0') >= capacity)
        return false;
    }
  }

  JsonDocument compact;
  JsonArray output = compact.to<JsonArray>();
  for (uint8_t index = 0; index < capacity; ++index) {
    JsonVariant item;
    if (source.is<JsonArray>()) {
      item = source[index];
    } else if (source.is<JsonObject>()) {
      char name[2] = {static_cast<char>('0' + index), '\0'};
      item = source[name];
    }
    if (item.isNull()) continue;
    if (!item.is<JsonObject>() || !output.add(item)) return false;
  }
  const bool copied = rootCollection ? document.set(output)
                                     : document[key].set(output);
  return copied && !document.overflowed();
}

#endif
