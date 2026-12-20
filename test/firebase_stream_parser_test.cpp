#include "../lib/chiko_firebase/firebase_stream_parser.h"

#include <assert.h>
#include <stdio.h>

using Result = FirebaseStreamParser::Result;
static_assert(sizeof(FirebaseStreamParser) <= 2200,
              "Firebase stream parser should remain heap-friendly");

static Result feed(FirebaseStreamParser& parser, const char* input) {
  Result result = Result::Continue;
  while (*input != '\0') {
    result = parser.feed(*input++);
    if (result != Result::Continue) return result;
  }
  return result;
}

int main() {
  FirebaseStreamParser plain(false);
  assert(feed(plain, ": comment\r\nevent: put\r\ndata: {\"path\":\"/\",") ==
         Result::Continue);
  assert(feed(plain, "\"data\":null}\r\n\r\n") == Result::Event);
  assert(strcmp(plain.event(), "put") == 0);
  assert(strcmp(plain.data(), "{\"path\":\"/\",\"data\":null}") == 0);
  plain.resetEvent();
  assert(feed(plain, "event: unused\n\nevent: patch\ndata: first\ndata: second\n\n") ==
         Result::Event);
  assert(strcmp(plain.event(), "patch") == 0);
  assert(strcmp(plain.data(), "first\nsecond") == 0);
  plain.resetEvent();
  assert(feed(plain, "id: 42\nretry: 1000\ndata: payload\n\n") ==
         Result::Event);
  assert(strcmp(plain.event(), "") == 0);
  assert(strcmp(plain.data(), "payload") == 0);
  plain.resetEvent();
  assert(feed(plain, "event: put\rdata: value\r\r") == Result::Event);
  assert(strcmp(plain.data(), "value") == 0);

  FirebaseStreamParser chunked(true);
  assert(feed(chunked, "c;ext=1\r\nevent: put\r\n\r\n") == Result::Continue);
  assert(feed(chunked, "f\r\ndata: {\"a\":1}\n\n") == Result::Event);
  assert(strcmp(chunked.event(), "put") == 0);
  assert(strcmp(chunked.data(), "{\"a\":1}") == 0);
  chunked.resetEvent();
  assert(feed(chunked, "\r\n0\r\n") == Result::End);

  FirebaseStreamParser malformed(true);
  assert(feed(malformed, "xyz\r\n") == Result::Invalid);
  FirebaseStreamParser tooLong(false);
  char oversized[2057];
  memcpy(oversized, "data: ", 6);
  memset(oversized + 6, 'x', 2050);
  oversized[2056] = '\0';
  assert(feed(tooLong, oversized) == Result::Invalid);
  FirebaseStreamParser truncated(true);
  assert(feed(truncated, "3\r\nabcX") == Result::Invalid);
  puts("Firebase stream parser tests passed.");
}
