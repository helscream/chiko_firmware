#pragma once
#include <cstring>
#include <vector>

inline std::vector<unsigned char> storedSettings;

class Preferences {
 public:
  bool begin(const char*, bool) { return true; }
  void end() {}
  size_t getBytesLength(const char*) { return storedSettings.size(); }
  size_t getBytes(const char*, void* target, size_t length) {
    if (length != storedSettings.size()) return 0;
    std::memcpy(target, storedSettings.data(), length);
    return length;
  }
  size_t putBytes(const char*, const void* source, size_t length) {
    const auto* bytes = static_cast<const unsigned char*>(source);
    storedSettings.assign(bytes, bytes + length);
    return length;
  }
};
