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
    eventLength_ = 0;
    data_[0] = '\0';
    dataLength_ = 0;
    hasData_ = false;
  }

 private:
  enum class ChunkState { Size, SizeNewline, Data, DataReturn, DataNewline };
  enum class LineKind { Unknown, Data, Event };
  static constexpr size_t BUFFER_SIZE = 2048;
  bool chunked_;
  ChunkState chunkState_ = ChunkState::Size;
  char chunkSize_[32] = {};
  size_t chunkSizeLength_ = 0;
  uint32_t chunkRemaining_ = 0;
  char field_[7] = {};
  size_t fieldLength_ = 0;
  LineKind lineKind_ = LineKind::Unknown;
  bool lineHasContent_ = false;
  bool skipValueSpace_ = false;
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
    if (character == '\0') return Result::Invalid;
    if (character != '\n' && character != '\r') {
      lineHasContent_ = true;
      if (lineKind_ == LineKind::Data) {
        if (skipValueSpace_ && character == ' ') {
          skipValueSpace_ = false;
          return Result::Continue;
        }
        skipValueSpace_ = false;
        if (dataLength_ + 1 >= sizeof(data_)) return Result::Invalid;
        data_[dataLength_++] = character;
        data_[dataLength_] = '\0';
        return Result::Continue;
      }
      if (lineKind_ == LineKind::Event) {
        if (skipValueSpace_ && character == ' ') {
          skipValueSpace_ = false;
          return Result::Continue;
        }
        skipValueSpace_ = false;
        if (eventLength_ + 1 >= sizeof(event_)) return Result::Invalid;
        event_[eventLength_++] = character;
        event_[eventLength_] = '\0';
        return Result::Continue;
      }
      if (character == ':') {
        field_[fieldLength_] = '\0';
        if (strcmp(field_, "data") == 0) {
          lineKind_ = LineKind::Data;
          if (hasData_) {
            if (dataLength_ + 1 >= sizeof(data_)) return Result::Invalid;
            data_[dataLength_++] = '\n';
            data_[dataLength_] = '\0';
          }
          hasData_ = true;
          skipValueSpace_ = true;
        } else if (strcmp(field_, "event") == 0) {
          lineKind_ = LineKind::Event;
          eventLength_ = 0;
          event_[0] = '\0';
          skipValueSpace_ = true;
        }
        return Result::Continue;
      }
      if (fieldLength_ + 1 < sizeof(field_)) {
        field_[fieldLength_++] = character;
      }
      return Result::Continue;
    }
    skipNewline_ = character == '\r';
    if (!lineHasContent_) {
      if (hasData_) return Result::Event;
      resetEvent();
      return Result::Continue;
    }
    resetLine();
    return Result::Continue;
  }

  void resetLine() {
    fieldLength_ = 0;
    field_[0] = '\0';
    lineKind_ = LineKind::Unknown;
    lineHasContent_ = false;
    skipValueSpace_ = false;
  }

  size_t eventLength_ = 0;
};

#endif
