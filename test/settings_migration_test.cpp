#include <cassert>
#include <cstring>

#include "Preferences.h"
#include "../lib/chiko_settings/chiko_settings.cpp"

int main() {
  LegacyStoredSettingsV4 legacy = {};
  legacy.version = 4;
  std::strcpy(legacy.settings.robotName, "My Bot");
  std::strcpy(legacy.settings.apPassword, "ap-password");
  std::strcpy(legacy.settings.stationSsid, "my-network");
  std::strcpy(legacy.settings.stationPassword, "my-password");
  legacy.settings.timezoneOffsetMinutes = 120;
  legacy.settings.daylightOffsetMinutes = 60;
  legacy.settings.batteryMinVoltage = 3.4f;
  legacy.settings.maxJointSpeedDegreesPerSecond = 400;
  std::memset(legacy.settings.jointMaxAngles, 80, 4);
  legacy.settings.wifiBootMode = CHIKO_WIFI_BOOT_STATION;
  legacy.settings.captivePortalEnabled = 1;
  legacy.settings.powerButtonStopEnabled = 1;
  legacy.settings.powerButtonSleepEnabled = 1;
  legacy.settings.powerButtonHoldSeconds = 9;
  const auto* bytes = reinterpret_cast<const unsigned char*>(&legacy);
  storedSettings.assign(bytes, bytes + sizeof(legacy));
  assert(initializeChikoSettings());
  ChikoSettings settings = {};
  assert(getChikoSettings(&settings));
  assert(std::strcmp(settings.robotName, "My Bot") == 0);
  assert(std::strcmp(settings.stationSsid, "my-network") == 0);
  assert(std::strcmp(settings.stationPassword, "my-password") == 0);
  assert(std::strcmp(settings.apPassword, "ap-password") == 0);
  assert(settings.timezoneOffsetMinutes == 120);
  assert(settings.jointMaxAngles[3] == 80);
  assert(settings.servoIdleSeconds == 30);
  assert(storedSettings[0] == 5);
  settings.servoIdleSeconds = 3600;
  assert(saveChikoSettings(&settings));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(settings.servoIdleSeconds == 3600);
  settings.servoIdleSeconds = 0;
  assert(!saveChikoSettings(&settings));

  legacy.version = 3;
  legacy.settings.maxJointSpeedDegreesPerSecond = 50;
  storedSettings.assign(bytes, bytes + sizeof(legacy));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(settings.maxJointSpeedDegreesPerSecond == 100);
  assert(settings.servoIdleSeconds == 30);
  assert(std::strcmp(settings.stationPassword, "my-password") == 0);

  LegacyStoredSettingsV2 v2 = {};
  v2.version = 2;
  std::strcpy(v2.settings.robotName, "V2");
  std::strcpy(v2.settings.apPassword, "ap-password");
  std::strcpy(v2.settings.stationSsid, "my-network");
  std::strcpy(v2.settings.stationPassword, "my-password");
  v2.settings.batteryMinVoltage = 3.4f;
  v2.settings.maxServoSpeedPercent = 100;
  std::memset(v2.settings.jointMaxAngles, 90, 4);
  const auto* v2bytes = reinterpret_cast<const unsigned char*>(&v2);
  storedSettings.assign(v2bytes, v2bytes + sizeof(v2));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(std::strcmp(settings.stationPassword, "my-password") == 0);
  assert(settings.servoIdleSeconds == 30);

  LegacyStoredSettings v1 = {};
  v1.version = 1;
  std::strcpy(v1.settings.robotName, "V1");
  std::strcpy(v1.settings.apPassword, "ap-password");
  std::strcpy(v1.settings.stationSsid, "my-network");
  std::strcpy(v1.settings.stationPassword, "my-password");
  v1.settings.batteryMinVoltage = 3.4f;
  const auto* v1bytes = reinterpret_cast<const unsigned char*>(&v1);
  storedSettings.assign(v1bytes, v1bytes + sizeof(v1));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(std::strcmp(settings.stationPassword, "my-password") == 0);
  assert(settings.servoIdleSeconds == 30);
}
