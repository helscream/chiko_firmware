

#include <chikobot.h>

void setup() {
  initilize_chikobot();
}

void loop() {
  pollChikoPowerButton();
  pollChikoAlarm();
}
