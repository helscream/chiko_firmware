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
  assert(settings.powerButtonOffHoldSeconds == 9);
  assert(settings.powerButtonOnHoldSeconds == 1);
  assert(storedSettings[0] == 6);
  settings.servoIdleSeconds = 3600;
  assert(saveChikoSettings(&settings));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(settings.servoIdleSeconds == 3600);
  settings.servoIdleSeconds = 0;
  assert(!saveChikoSettings(&settings));

  LegacyStoredSettingsV5 legacyV5 = {};
  legacyV5.version = 5;
  std::strcpy(legacyV5.settings.robotName, "V5");
  std::strcpy(legacyV5.settings.apPassword, "ap-password");
  std::strcpy(legacyV5.settings.stationSsid, "my-network");
  std::strcpy(legacyV5.settings.stationPassword, "my-password");
  legacyV5.settings.timezoneOffsetMinutes = 0;
  legacyV5.settings.daylightOffsetMinutes = 0;
  legacyV5.settings.batteryMinVoltage = 3.3f;
  legacyV5.settings.maxJointSpeedDegreesPerSecond = 300;
  std::memset(legacyV5.settings.jointMaxAngles, 90, 4);
  legacyV5.settings.wifiBootMode = CHIKO_WIFI_BOOT_STATION;
  legacyV5.settings.captivePortalEnabled = 1;
  legacyV5.settings.powerButtonStopEnabled = 1;
  legacyV5.settings.powerButtonSleepEnabled = 1;
  legacyV5.settings.powerButtonHoldSeconds = 8;
  legacyV5.settings.servoIdleSeconds = 60;
  const auto* v5bytes = reinterpret_cast<const unsigned char*>(&legacyV5);
  storedSettings.assign(v5bytes, v5bytes + sizeof(legacyV5));
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(settings.powerButtonOffHoldSeconds == 8);
  assert(settings.powerButtonOnHoldSeconds == 1);
  assert(settings.servoIdleSeconds == 60);
  assert(storedSettings[0] == 6);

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

  storedSettings.clear();
  assert(initializeChikoSettings());
  assert(getChikoSettings(&settings));
  assert(settings.stationSsid[0] == '\0');
  assert(settings.stationPassword[0] == '\0');
  assert(settings.wifiBootMode == CHIKO_WIFI_BOOT_ACCESS_POINT);
  assert(saveChikoSettings(&settings));
  assert(settings.powerButtonOffHoldSeconds == 3);
  assert(settings.powerButtonOnHoldSeconds == 1);
  std::strcpy(settings.robotName, "Custom Robot");
  std::strcpy(settings.apPassword, "saved-ap-password");
  std::strcpy(settings.stationSsid, "saved-network");
  std::strcpy(settings.stationPassword, "saved-network-password");
  settings.powerButtonOffHoldSeconds = 12;
  assert(saveChikoSettings(&settings));
  assert(resetChikoSettings());
  assert(getChikoSettings(&settings));
  assert(std::strcmp(settings.robotName, "CHIKO_AP") == 0);
  assert(std::strcmp(settings.apPassword, "saved-ap-password") == 0);
  assert(std::strcmp(settings.stationSsid, "saved-network") == 0);
  assert(std::strcmp(settings.stationPassword, "saved-network-password") == 0);
  assert(settings.powerButtonOffHoldSeconds == 3);
  assert(settings.powerButtonOnHoldSeconds == 1);
}
