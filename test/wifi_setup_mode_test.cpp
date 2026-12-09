#include <assert.h>
#include <setjmp.h>
#include <stdint.h>
#include <stdio.h>
#include <time.h>

#include "../lib/chiko_settings/chiko_settings.h"

#define __CHIKO_WIFI_H__
#define __CHIKO_CLOCK__
#define __CHIKO_WIFI_SERVER_H__

using TaskHandle_t = void*;
using BaseType_t = int;
using portMUX_TYPE = int;
#define portMUX_INITIALIZER_UNLOCKED 0
#define portENTER_CRITICAL(mux) (void)(mux)
#define portEXIT_CRITICAL(mux) (void)(mux)
#define pdMS_TO_TICKS(ms) (ms)
#define pdPASS 1

enum { WIFI_STA = 1, WIFI_AP = 2, WL_CONNECTED = 3 };
struct FakeString {
  const char* c_str() const { return "test"; }
};
struct FakeAddress {
  FakeString toString() const { return {}; }
};
struct FakeWiFi {
  int currentMode = WIFI_STA;
  int getMode() const { return currentMode; }
  void mode(int value) { currentMode = value; }
  int status() const { return WL_CONNECTED; }
  void disconnect(bool) {}
  void softAPdisconnect(bool) {}
  bool softAP(const char*) { return true; }
  bool softAP(const char*, const char*) { return true; }
  void setHostname(const char*) {}
  void begin(const char*, const char*) {}
  void reconnect() {}
  FakeAddress localIP() const { return {}; }
  FakeAddress softAPIP() const { return {}; }
} WiFi;

unsigned long nowMs = 0;
unsigned long millis() { return nowMs; }
void vTaskDelay(unsigned long ticks);
void chikoLog(const char*, const char*, ...) {}
void notifySystemClockSettingsChanged() {}
void configTime(long, int, const char*) {}
bool getLocalTime(struct tm*, uint32_t) { return true; }
bool getChikoSettings(ChikoSettings* settings) {
  *settings = {};
  settings->wifiBootMode = CHIKO_WIFI_BOOT_STATION;
  return true;
}

int serverAttempts = 0;
unsigned long attemptTimes[8] = {};
bool startWifiLandingPageServer() {
  assert(WiFi.getMode() == WIFI_AP);
  attemptTimes[serverAttempts++] = nowMs;
  return serverAttempts != 1;
}
void (*connectionTask)(void*) = nullptr;
BaseType_t xTaskCreatePinnedToCore(void (*task)(void*), const char*, int,
                                  void*, int, TaskHandle_t* handle, int) {
  connectionTask = task;
  *handle = reinterpret_cast<void*>(1);
  return pdPASS;
}

#include "../lib/chiko_wifi/chiko_wifi.cpp"

jmp_buf finished;
void vTaskDelay(unsigned long ticks) {
  nowMs += ticks;
  if (nowMs == 3000 || nowMs == 14000 || nowMs == 17000) toggleWifiMode();
  if (nowMs >= 18500) longjmp(finished, 1);
}

int main() {
  initialize_Wifi();
  assert(connectionTask != nullptr);
  if (setjmp(finished) == 0) connectionTask(nullptr);
  assert(serverAttempts == 4);
  assert(attemptTimes[0] == 3000);
  assert(attemptTimes[1] == 8000);
  assert(attemptTimes[2] == 13000);
  assert(attemptTimes[3] == 17000);
  puts("Wi-Fi setup server mode and retry tests passed.");
}
