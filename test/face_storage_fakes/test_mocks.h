#ifndef FACE_STORAGE_TEST_MOCKS_H
#define FACE_STORAGE_TEST_MOCKS_H

#include <algorithm>
#include <cstddef>
#include <cstdint>
#include <cstdio>
#include <cstring>
#include <map>
#include <memory>
#include <string>
#include <vector>

using std::min;
using SemaphoreHandle_t = int*;
constexpr int portMAX_DELAY = 0;
inline SemaphoreHandle_t xSemaphoreCreateMutex() { static int mutex; return &mutex; }
inline void xSemaphoreTake(SemaphoreHandle_t, int) {}
inline void xSemaphoreGive(SemaphoreHandle_t) {}

struct FakeFileData { std::vector<uint8_t> bytes; };
class File {
 public:
  File() = default;
  explicit File(std::shared_ptr<FakeFileData> data) : data_(data) {}
  explicit operator bool() const { return static_cast<bool>(data_); }
  size_t write(const uint8_t* input, size_t count) {
    if (!data_) return 0;
    if (position_ + count > data_->bytes.size()) data_->bytes.resize(position_ + count);
    std::copy(input, input + count, data_->bytes.begin() + position_);
    position_ += count;
    return count;
  }
  size_t read(uint8_t* output, size_t count) {
    if (!data_) return 0;
    count = min(count, data_->bytes.size() - position_);
    std::copy(data_->bytes.begin() + position_, data_->bytes.begin() + position_ + count, output);
    position_ += count;
    return count;
  }
  bool seek(size_t position) {
    if (!data_ || position > data_->bytes.size()) return false;
    position_ = position;
    return true;
  }
  size_t position() const { return position_; }
  int available() const { return data_ ? static_cast<int>(data_->bytes.size() - position_) : 0; }
  void close() { data_.reset(); }
 private:
  std::shared_ptr<FakeFileData> data_;
  size_t position_ = 0;
};

constexpr const char* FILE_READ = "r";
constexpr const char* FILE_WRITE = "w";
struct FakeSPIFFS {
  std::map<std::string, std::shared_ptr<FakeFileData>> files;
  bool mountable = true;
  unsigned formatCalls = 0;
  bool begin(bool format) {
    if (mountable) return true;
    if (!format) return false;
    ++formatCalls;
    mountable = true;
    return true;
  }
  File open(const char* path, const char* mode) {
    if (std::strcmp(mode, FILE_WRITE) == 0) {
      files[path] = std::make_shared<FakeFileData>();
      return File(files[path]);
    }
    const auto it = files.find(path);
    return it == files.end() ? File() : File(it->second);
  }
};
inline FakeSPIFFS SPIFFS;

struct esp_partition_t { size_t size; };
inline uint8_t fakePartitionBytes[512];
inline esp_partition_t fakePartition = {sizeof(fakePartitionBytes)};
constexpr int ESP_PARTITION_TYPE_DATA = 0;
constexpr int ESP_PARTITION_SUBTYPE_DATA_SPIFFS = 0;
constexpr int ESP_OK = 0;
inline const esp_partition_t* esp_partition_find_first(int, int, const char*) {
  return &fakePartition;
}
inline int esp_partition_read(const esp_partition_t*, size_t offset, void* output,
                              size_t size) {
  if (offset + size > sizeof(fakePartitionBytes)) return 1;
  std::memcpy(output, fakePartitionBytes + offset, size);
  return ESP_OK;
}
inline void chikoLog(const char*, const char*, ...) {}

inline int mbedtls_base64_decode(unsigned char* output, size_t capacity,
                                 size_t* outputSize, const unsigned char* input,
                                 size_t inputSize) {
  const std::string alphabet =
      "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  uint32_t accumulator = 0;
  int bits = 0;
  *outputSize = 0;
  for (size_t i = 0; i < inputSize && input[i] != '='; ++i) {
    const size_t value = alphabet.find(static_cast<char>(input[i]));
    if (value == std::string::npos) return -1;
    accumulator = (accumulator << 6) | static_cast<uint32_t>(value);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (*outputSize == capacity) return -1;
      output[(*outputSize)++] = (accumulator >> bits) & 0xff;
    }
  }
  return 0;
}

#endif
