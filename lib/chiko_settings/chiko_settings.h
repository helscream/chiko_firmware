#ifndef CHIKO_SETTINGS_H
#define CHIKO_SETTINGS_H

#include <stdint.h>

enum ChikoWifiBootMode : uint8_t {
  CHIKO_WIFI_BOOT_STATION,
  CHIKO_WIFI_BOOT_ACCESS_POINT
};

struct ChikoSettings {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
  uint8_t maxServoSpeedPercent;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
};

bool initializeChikoSettings(void);
bool getChikoSettings(ChikoSettings* settings);
bool saveChikoSettings(const ChikoSettings* settings);

#endif
