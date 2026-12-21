#ifndef __CHIKO_WIFI_SERVER_H__
#define __CHIKO_WIFI_SERVER_H__

#include <stddef.h>
#include <stdint.h>

constexpr uint8_t WIFI_DOUBLE_TAP_DEFAULT = 0;
constexpr uint8_t WIFI_DOUBLE_TAP_ACTION = 1;
constexpr uint8_t WIFI_DOUBLE_TAP_ACT = 2;
constexpr uint8_t WIFI_DOUBLE_TAP_FACE = 3;
constexpr size_t WIFI_DOUBLE_TAP_TARGET_CAPACITY = 25;

struct WifiDoubleTapBinding {
  uint8_t type;
  char target[WIFI_DOUBLE_TAP_TARGET_CAPACITY];
  int8_t faceSlot;
  uint8_t loopCount;
};

bool startWifiLandingPageServer();
bool exportWifiPlaygroundConfig(char* output, size_t outputCapacity);
bool applyWifiPlaygroundConfig(const char* configJson);
bool getWifiDoubleTapBinding(uint8_t face, WifiDoubleTapBinding* binding);

#endif
