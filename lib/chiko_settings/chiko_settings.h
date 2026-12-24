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
  uint16_t maxJointSpeedDegreesPerSecond;
  uint8_t jointMaxAngles[4];
  uint8_t wifiBootMode;
  uint8_t captivePortalEnabled;
  uint8_t powerButtonStopEnabled;
  uint8_t powerButtonSleepEnabled;
  uint8_t powerButtonOffHoldSeconds;
  uint8_t powerButtonOnHoldSeconds;
  uint16_t servoIdleSeconds;
  uint8_t statusLedEnabled;
  uint8_t statusLedBrightnessPercent;
  uint8_t statusLedActivityEnabled;
  uint8_t accelerometerRangeG;
  uint8_t accelerometerBandwidthCode;
  uint8_t accelerometerTapThreshold;
};

bool initializeChikoSettings(void);
bool getChikoSettings(ChikoSettings* settings);
bool saveChikoSettings(const ChikoSettings* settings);
bool resetChikoSettings(void);

#endif
