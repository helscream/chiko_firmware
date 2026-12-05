#ifndef CHIKO_SETTINGS_H
#define CHIKO_SETTINGS_H

#include <stdint.h>

struct ChikoSettings {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
};

bool initializeChikoSettings(void);
bool getChikoSettings(ChikoSettings* settings);
bool saveChikoSettings(const ChikoSettings* settings);

#endif
