#ifndef CHIKO_FIREBASE_STREAM_PARSER_H
#define CHIKO_FIREBASE_STREAM_PARSER_H

#include <stddef.h>
#include <stdint.h>
#include <string.h>

class FirebaseStreamParser {
 public:
  enum class Result { Continue, Event, Invalid, End };

  explicit FirebaseStreamParser(bool chunked) : chunked_(chunked) {}

  Result feed(char character) {
    if (!chunked_) return feedEvent(character);

    switch (chunkState_) {
      case ChunkState::Size:
        if (character == '\r') {
          chunkState_ = ChunkState::SizeNewline;
        } else if (chunkSizeLength_ + 1 < sizeof(chunkSize_)) {
          chunkSize_[chunkSizeLength_++] = character;
        } else {
          return Result::Invalid;
        }
        return Result::Continue;
      case ChunkState::SizeNewline:
        if (character != '\n' || !parseChunkSize()) return Result::Invalid;
        if (chunkRemaining_ == 0) return Result::End;
        chunkState_ = ChunkState::Data;
        return Result::Continue;
      case ChunkState::Data: {
        --chunkRemaining_;
        const Result result = feedEvent(character);
        if (chunkRemaining_ == 0) chunkState_ = ChunkState::DataReturn;
        return result;
      }
      case ChunkState::DataReturn:
        if (character != '\r') return Result::Invalid;
        chunkState_ = ChunkState::DataNewline;
        return Result::Continue;
      case ChunkState::DataNewline:
        if (character != '\n') return Result::Invalid;
        chunkState_ = ChunkState::Size;
        chunkSizeLength_ = 0;
        return Result::Continue;
    }
    return Result::Invalid;
  }

  const char* event() const { return event_; }
  const char* data() const { return data_; }

  void resetEvent() {
    event_[0] = '\0';
    data_[0] = '\0';
    dataLength_ = 0;
    hasData_ = false;
  }

 private:
  enum class ChunkState { Size, SizeNewline, Data, DataReturn, DataNewline };
  static constexpr size_t BUFFER_SIZE = 2048;
  bool chunked_;
  ChunkState chunkState_ = ChunkState::Size;
  char chunkSize_[32] = {};
  size_t chunkSizeLength_ = 0;
  uint32_t chunkRemaining_ = 0;
  char line_[BUFFER_SIZE] = {};
  size_t lineLength_ = 0;
  char event_[24] = {};
  char data_[BUFFER_SIZE] = {};
  size_t dataLength_ = 0;
  bool hasData_ = false;
  bool skipNewline_ = false;

  bool parseChunkSize() {
    if (chunkSizeLength_ == 0) return false;
    uint32_t size = 0;
    size_t index = 0;
    while (index < chunkSizeLength_ && chunkSize_[index] != ';') {
      const char digit = chunkSize_[index++];
      uint8_t value;
      if (digit >= '0' && digit <= '9') value = digit - '0';
      else if (digit >= 'a' && digit <= 'f') value = digit - 'a' + 10;
      else if (digit >= 'A' && digit <= 'F') value = digit - 'A' + 10;
      else return false;
      if (size > (UINT32_MAX - value) / 16) return false;
      size = size * 16 + value;
    }
    if (index == 0) return false;
    chunkRemaining_ = size;
    return true;
  }

  Result feedEvent(char character) {
    if (skipNewline_) {
      skipNewline_ = false;
      if (character == '\n') return Result::Continue;
    }
    if (character != '\n' && character != '\r') {
      if (character == '\0') return Result::Invalid;
      if (lineLength_ + 1 >= sizeof(line_)) return Result::Invalid;
      line_[lineLength_++] = character;
      return Result::Continue;
    }
    skipNewline_ = character == '\r';
    line_[lineLength_] = '\0';
    lineLength_ = 0;
    if (line_[0] == '\0') {
      if (hasData_) return Result::Event;
      resetEvent();
      return Result::Continue;
    }

    if (strncmp(line_, "event:", 6) == 0) {
      const char* value = line_ + 6;
      if (*value == ' ') ++value;
      if (strlen(value) >= sizeof(event_)) return Result::Invalid;
      strcpy(event_, value);
    } else if (strncmp(line_, "data:", 5) == 0) {
      const char* value = line_ + 5;
      if (*value == ' ') ++value;
      const size_t length = strlen(value);
      if (dataLength_ + length + (hasData_ ? 1 : 0) >= sizeof(data_)) {
        return Result::Invalid;
      }
      if (hasData_) data_[dataLength_++] = '\n';
      memcpy(data_ + dataLength_, value, length + 1);
      dataLength_ += length;
      hasData_ = true;
    }
    return Result::Continue;
  }
};

#endif
