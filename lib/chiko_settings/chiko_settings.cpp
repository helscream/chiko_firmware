#include "chiko_settings.h"

#include <Arduino.h>
#include <Preferences.h>
#include <math.h>
#include <stdio.h>
#include <string.h>

#include "chiko_definations.h"
#include "chiko_joint.h"
#include "chiko_logs.h"

namespace {

const char LOG_TAG[] = "SETTINGS";
const uint8_t SETTINGS_VERSION = 8;
const uint8_t SETTINGS_V7_VERSION = 7;
const uint8_t SETTINGS_V6_VERSION = 6;
const uint8_t SETTINGS_V5_VERSION = 5;
const uint8_t SETTINGS_V4_VERSION = 4;
const uint8_t SETTINGS_V3_VERSION = 3;
const uint8_t SETTINGS_V2_VERSION = 2;
const uint8_t LEGACY_SETTINGS_VERSION = 1;
const char SETTINGS_NAMESPACE[] = "chiko_cfg";
const char SETTINGS_KEY[] = "config";
const size_t ROBOT_NAME_CAPACITY = 33;
portMUX_TYPE settingsMux = portMUX_INITIALIZER_UNLOCKED;
ChikoSettings currentSettings = {};
bool settingsInitialized = false;

struct StoredSettings {
  uint8_t version;
  ChikoSettings settings;
};

struct LegacyChikoSettingsV7 {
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
};

struct LegacyStoredSettingsV7 {
  uint8_t version;
  LegacyChikoSettingsV7 settings;
};

struct LegacyChikoSettingsV4 {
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
  uint8_t powerButtonHoldSeconds;
};

struct LegacyStoredSettingsV4 {
  uint8_t version;
  LegacyChikoSettingsV4 settings;
};

struct LegacyChikoSettingsV5 {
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
  uint8_t powerButtonHoldSeconds;
  uint16_t servoIdleSeconds;
};

struct LegacyStoredSettingsV5 {
  uint8_t version;
  LegacyChikoSettingsV5 settings;
};

struct LegacyChikoSettingsV6 {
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
};

struct LegacyStoredSettingsV6 {
  uint8_t version;
  LegacyChikoSettingsV6 settings;
};

struct LegacyChikoSettings {
  char robotName[33];
  char apPassword[64];
  char stationSsid[33];
  char stationPassword[64];
  int16_t timezoneOffsetMinutes;
  int16_t daylightOffsetMinutes;
  float batteryMinVoltage;
};

struct LegacyStoredSettings {
  uint8_t version;
  LegacyChikoSettings settings;
};

struct LegacyChikoSettingsV2 {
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

struct LegacyStoredSettingsV2 {
  uint8_t version;
  LegacyChikoSettingsV2 settings;
};

size_t boundedLength(const char* value, size_t capacity) {
  size_t length = 0;
  while (length < capacity && value[length] != '\0') {
    ++length;
  }
  return length;
}

void makeDefaultSettings(ChikoSettings* settings) {
  memset(settings, 0, sizeof(*settings));
  snprintf(settings->robotName, sizeof(settings->robotName), "%s", "CHIKO_AP");
  snprintf(settings->apPassword, sizeof(settings->apPassword), "%s",
           "chiko_password");
  settings->timezoneOffsetMinutes =
      static_cast<int16_t>(GMT_OFFSET_SEC / 60);
  settings->daylightOffsetMinutes =
      static_cast<int16_t>(DAY_LIGHT_OFFSET_SEC / 60);
  settings->batteryMinVoltage = BATTERY_MIN_VOLTAGE;
  settings->maxJointSpeedDegreesPerSecond =
      DEFAULT_JOINT_SPEED_LIMIT_DEGREES_PER_SECOND;
  memset(settings->jointMaxAngles, 90, sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = CHIKO_WIFI_BOOT_ACCESS_POINT;
  settings->captivePortalEnabled = 1;
  settings->powerButtonStopEnabled = 1;
  settings->powerButtonSleepEnabled = 1;
  settings->powerButtonOffHoldSeconds = 3;
  settings->powerButtonOnHoldSeconds = 1;
  settings->servoIdleSeconds = 30;
  settings->statusLedEnabled = 1;
  settings->statusLedBrightnessPercent = 70;
  settings->statusLedActivityEnabled = 1;
  settings->accelerometerRangeG = 2;
  settings->accelerometerBandwidthCode = 12;
  settings->accelerometerTapThreshold = 2;
}

template <typename LegacySettings>
void copyLegacySettings(const LegacySettings& legacy,
                        ChikoSettings* settings) {
  memcpy(settings->robotName, legacy.robotName, sizeof(settings->robotName));
  memcpy(settings->apPassword, legacy.apPassword, sizeof(settings->apPassword));
  memcpy(settings->stationSsid, legacy.stationSsid,
         sizeof(settings->stationSsid));
  memcpy(settings->stationPassword, legacy.stationPassword,
         sizeof(settings->stationPassword));
  settings->timezoneOffsetMinutes = legacy.timezoneOffsetMinutes;
  settings->daylightOffsetMinutes = legacy.daylightOffsetMinutes;
  settings->batteryMinVoltage = legacy.batteryMinVoltage;
  settings->maxJointSpeedDegreesPerSecond =
      legacy.maxJointSpeedDegreesPerSecond;
  memcpy(settings->jointMaxAngles, legacy.jointMaxAngles,
         sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = legacy.wifiBootMode;
  settings->captivePortalEnabled = legacy.captivePortalEnabled;
  settings->powerButtonStopEnabled = legacy.powerButtonStopEnabled;
  settings->powerButtonSleepEnabled = legacy.powerButtonSleepEnabled;
  settings->powerButtonOffHoldSeconds = legacy.powerButtonHoldSeconds;
  settings->powerButtonOnHoldSeconds = 1;
}

bool isValidSettings(const ChikoSettings& settings);

bool migrateVersion7Settings(const LegacyChikoSettingsV7& legacy,
                             ChikoSettings* settings) {
  makeDefaultSettings(settings);
  memcpy(settings->robotName, legacy.robotName, sizeof(settings->robotName));
  memcpy(settings->apPassword, legacy.apPassword,
         sizeof(settings->apPassword));
  memcpy(settings->stationSsid, legacy.stationSsid,
         sizeof(settings->stationSsid));
  memcpy(settings->stationPassword, legacy.stationPassword,
         sizeof(settings->stationPassword));
  settings->timezoneOffsetMinutes = legacy.timezoneOffsetMinutes;
  settings->daylightOffsetMinutes = legacy.daylightOffsetMinutes;
  settings->batteryMinVoltage = legacy.batteryMinVoltage;
  settings->maxJointSpeedDegreesPerSecond =
      legacy.maxJointSpeedDegreesPerSecond;
  memcpy(settings->jointMaxAngles, legacy.jointMaxAngles,
         sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = legacy.wifiBootMode;
  settings->captivePortalEnabled = legacy.captivePortalEnabled;
  settings->powerButtonStopEnabled = legacy.powerButtonStopEnabled;
  settings->powerButtonSleepEnabled = legacy.powerButtonSleepEnabled;
  settings->powerButtonOffHoldSeconds = legacy.powerButtonOffHoldSeconds;
  settings->powerButtonOnHoldSeconds = legacy.powerButtonOnHoldSeconds;
  settings->servoIdleSeconds = legacy.servoIdleSeconds;
  settings->statusLedEnabled = legacy.statusLedEnabled;
  settings->statusLedBrightnessPercent = legacy.statusLedBrightnessPercent;
  settings->statusLedActivityEnabled = legacy.statusLedActivityEnabled;
  return isValidSettings(*settings);
}

bool migrateVersion6Settings(const LegacyChikoSettingsV6& legacy,
                             ChikoSettings* settings) {
  makeDefaultSettings(settings);
  memcpy(settings->robotName, legacy.robotName, sizeof(settings->robotName));
  memcpy(settings->apPassword, legacy.apPassword, sizeof(settings->apPassword));
  memcpy(settings->stationSsid, legacy.stationSsid,
         sizeof(settings->stationSsid));
  memcpy(settings->stationPassword, legacy.stationPassword,
         sizeof(settings->stationPassword));
  settings->timezoneOffsetMinutes = legacy.timezoneOffsetMinutes;
  settings->daylightOffsetMinutes = legacy.daylightOffsetMinutes;
  settings->batteryMinVoltage = legacy.batteryMinVoltage;
  settings->maxJointSpeedDegreesPerSecond =
      legacy.maxJointSpeedDegreesPerSecond;
  memcpy(settings->jointMaxAngles, legacy.jointMaxAngles,
         sizeof(settings->jointMaxAngles));
  settings->wifiBootMode = legacy.wifiBootMode;
  settings->captivePortalEnabled = legacy.captivePortalEnabled;
  settings->powerButtonStopEnabled = legacy.powerButtonStopEnabled;
  settings->powerButtonSleepEnabled = legacy.powerButtonSleepEnabled;
  settings->powerButtonOffHoldSeconds = legacy.powerButtonOffHoldSeconds;
  settings->powerButtonOnHoldSeconds = legacy.powerButtonOnHoldSeconds;
  settings->servoIdleSeconds = legacy.servoIdleSeconds;
  return isValidSettings(*settings);
}

bool migrateVersion5Settings(const LegacyChikoSettingsV5& legacy,
                             ChikoSettings* settings) {
  makeDefaultSettings(settings);
  copyLegacySettings(legacy, settings);
  settings->servoIdleSeconds = legacy.servoIdleSeconds;
  return isValidSettings(*settings);
}

bool isValidRobotName(const char* value) {
  const size_t length = boundedLength(value, ROBOT_NAME_CAPACITY);
  if (length == 0 || length >= ROBOT_NAME_CAPACITY) {
    return false;
  }
  bool hasNonSpaceCharacter = false;
  for (size_t index = 0; index < length; ++index) {
    const char character = value[index];
    if (!((character >= 'A' && character <= 'Z') ||
          (character >= 'a' && character <= 'z') ||
          (character >= '0' && character <= '9') ||
          character == '-' || character == '_' || character == ' ')) {
      return false;
    }
    hasNonSpaceCharacter = hasNonSpaceCharacter || character != ' ';
  }
  return hasNonSpaceCharacter;
}

bool isValidPassword(const char* value, size_t capacity, bool mayBeEmpty) {
  const size_t length = boundedLength(value, capacity);
  if (length >= capacity) {
    return false;
  }
  if (length == 0) {
    return mayBeEmpty;
  }
  return length >= 8 && length <= 63;
}

bool isValidSettings(const ChikoSettings& settings) {
  const size_t ssidLength =
      boundedLength(settings.stationSsid, sizeof(settings.stationSsid));
  if (!isValidRobotName(settings.robotName) ||
      !isValidPassword(settings.apPassword, sizeof(settings.apPassword), true) ||
      ssidLength >= sizeof(settings.stationSsid) ||
      !isValidPassword(settings.stationPassword,
                       sizeof(settings.stationPassword), true) ||
      settings.timezoneOffsetMinutes < -720 ||
      settings.timezoneOffsetMinutes > 840 ||
      settings.daylightOffsetMinutes < -120 ||
      settings.daylightOffsetMinutes > 120 ||
      !isfinite(settings.batteryMinVoltage) ||
      settings.batteryMinVoltage < 2.5f ||
      settings.batteryMinVoltage > 4.2f ||
      settings.maxJointSpeedDegreesPerSecond <
          MIN_JOINT_SPEED_DEGREES_PER_SECOND ||
      settings.maxJointSpeedDegreesPerSecond >
          MAX_JOINT_SPEED_DEGREES_PER_SECOND ||
      settings.wifiBootMode > CHIKO_WIFI_BOOT_ACCESS_POINT ||
      settings.captivePortalEnabled > 1 ||
      settings.powerButtonStopEnabled > 1 ||
      settings.powerButtonSleepEnabled > 1 ||
      settings.powerButtonOffHoldSeconds < 1 ||
      settings.powerButtonOffHoldSeconds > 30 ||
      settings.powerButtonOnHoldSeconds < 1 ||
      settings.powerButtonOnHoldSeconds > 30 ||
      settings.servoIdleSeconds < 1 || settings.servoIdleSeconds > 3600 ||
      settings.statusLedEnabled > 1 ||
      settings.statusLedBrightnessPercent > 100 ||
      settings.statusLedActivityEnabled > 1 ||
      (settings.accelerometerRangeG != 2 &&
       settings.accelerometerRangeG != 4 &&
       settings.accelerometerRangeG != 8 &&
       settings.accelerometerRangeG != 16) ||
      settings.accelerometerBandwidthCode < 8 ||
      settings.accelerometerBandwidthCode > 15 ||
      settings.accelerometerTapThreshold < 1 ||
      settings.accelerometerTapThreshold > 31) {
    return false;
  }
  for (uint8_t index = 0; index < sizeof(settings.jointMaxAngles); ++index) {
    if (settings.jointMaxAngles[index] > 90) {
      return false;
    }
  }
  for (size_t index = 0; index < ssidLength; ++index) {
    const unsigned char character =
        static_cast<unsigned char>(settings.stationSsid[index]);
    if (character < 0x20 || character > 0x7e) {
      return false;
    }
  }
  return true;
}

}  // namespace

bool initializeChikoSettings(void) {
  ChikoSettings loaded;
  makeDefaultSettings(&loaded);
  bool migratedSettings = false;

  Preferences preferences;
  if (!preferences.begin(SETTINGS_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open settings; using built-in defaults.");
    portENTER_CRITICAL(&settingsMux);
    currentSettings = loaded;
    settingsInitialized = true;
    portEXIT_CRITICAL(&settingsMux);
    return false;
  }

  const size_t storedSize = preferences.getBytesLength(SETTINGS_KEY);
  if (storedSize == sizeof(StoredSettings)) {
    StoredSettings stored = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
        sizeof(stored);
    if (readStored && stored.version == SETTINGS_VERSION &&
        isValidSettings(stored.settings)) {
      loaded = stored.settings;
    } else if (readStored && stored.version == SETTINGS_V7_VERSION) {
      LegacyStoredSettingsV7 legacy = {};
      memcpy(&legacy, &stored, sizeof(legacy));
      ChikoSettings migrated = {};
      if (migrateVersion7Settings(legacy.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 7 settings are invalid; using defaults.");
      }
    } else if (readStored && stored.version == SETTINGS_V6_VERSION) {
      LegacyStoredSettingsV6 legacy = {};
      memcpy(&legacy, &stored, sizeof(legacy));
      ChikoSettings migrated = {};
      if (migrateVersion6Settings(legacy.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 6 settings are invalid; using defaults.");
      }
    } else if (readStored && stored.version == SETTINGS_V5_VERSION) {
      LegacyStoredSettingsV5 legacy = {};
      memcpy(&legacy, &stored, sizeof(legacy));
      ChikoSettings migrated = {};
      if (migrateVersion5Settings(legacy.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Legacy settings are invalid; using built-in defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV7)) {
    LegacyStoredSettingsV7 stored = {};
    if (preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == SETTINGS_V7_VERSION) {
      ChikoSettings migrated = {};
      if (migrateVersion7Settings(stored.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 7 settings are invalid; using defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Version 7 settings are invalid; using defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV6) ||
             storedSize == sizeof(LegacyStoredSettingsV5)) {
    uint8_t legacyBytes[
        sizeof(LegacyStoredSettingsV6) > sizeof(LegacyStoredSettingsV5)
            ? sizeof(LegacyStoredSettingsV6)
            : sizeof(LegacyStoredSettingsV5)] = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, legacyBytes, storedSize) ==
        storedSize;
    const uint8_t storedVersion = readStored ? legacyBytes[0] : 0;
    if (readStored && storedVersion == SETTINGS_V6_VERSION &&
        storedSize == sizeof(LegacyStoredSettingsV6)) {
      LegacyStoredSettingsV6 stored = {};
      memcpy(&stored, legacyBytes, sizeof(stored));
      ChikoSettings migrated = {};
      if (migrateVersion6Settings(stored.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 6 settings are invalid; using defaults.");
      }
    } else if (readStored && storedVersion == SETTINGS_V5_VERSION &&
               storedSize == sizeof(LegacyStoredSettingsV5)) {
      LegacyStoredSettingsV5 stored = {};
      memcpy(&stored, legacyBytes, sizeof(stored));
      ChikoSettings migrated = {};
      if (migrateVersion5Settings(stored.settings, &migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        chikoLog(LOG_TAG, "Version 5 settings are invalid; using defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Version 5 settings are invalid; using defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV4)) {
    LegacyStoredSettingsV4 stored = {};
    const bool readStored =
        preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
        sizeof(stored);
    if (readStored && stored.version == SETTINGS_VERSION &&
        sizeof(StoredSettings) == sizeof(LegacyStoredSettingsV4)) {
      StoredSettings current = {};
      memcpy(&current, &stored, sizeof(current));
      if (isValidSettings(current.settings)) {
        loaded = current.settings;
      } else {
        chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
      }
    } else if (readStored && (stored.version == SETTINGS_V3_VERSION ||
                              stored.version == SETTINGS_V4_VERSION)) {
      ChikoSettings migrated = {};
      makeDefaultSettings(&migrated);
      copyLegacySettings(stored.settings, &migrated);
      if (stored.version == SETTINGS_V3_VERSION &&
          migrated.maxJointSpeedDegreesPerSecond <
              MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
        migrated.maxJointSpeedDegreesPerSecond =
            MIN_JOINT_SPEED_DEGREES_PER_SECOND;
      } else if (stored.version == SETTINGS_V3_VERSION &&
                 migrated.maxJointSpeedDegreesPerSecond >
                     MAX_JOINT_SPEED_DEGREES_PER_SECOND) {
        migrated.maxJointSpeedDegreesPerSecond =
            MAX_JOINT_SPEED_DEGREES_PER_SECOND;
      }
      if (isValidSettings(migrated)) {
        loaded = migrated;
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG, "Legacy settings are invalid; using defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Stored settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettingsV2)) {
    LegacyStoredSettingsV2 stored = {};
    if (preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == SETTINGS_V2_VERSION) {
      memcpy(loaded.robotName, stored.settings.robotName,
             sizeof(loaded.robotName));
      memcpy(loaded.apPassword, stored.settings.apPassword,
             sizeof(loaded.apPassword));
      memcpy(loaded.stationSsid, stored.settings.stationSsid,
             sizeof(loaded.stationSsid));
      memcpy(loaded.stationPassword, stored.settings.stationPassword,
             sizeof(loaded.stationPassword));
      loaded.timezoneOffsetMinutes = stored.settings.timezoneOffsetMinutes;
      loaded.daylightOffsetMinutes = stored.settings.daylightOffsetMinutes;
      loaded.batteryMinVoltage = stored.settings.batteryMinVoltage;
      loaded.maxJointSpeedDegreesPerSecond =
          static_cast<uint16_t>(
              static_cast<uint32_t>(
                  DEFAULT_JOINT_SPEED_LIMIT_DEGREES_PER_SECOND) *
              stored.settings.maxServoSpeedPercent / 100);
      if (loaded.maxJointSpeedDegreesPerSecond <
          MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
        loaded.maxJointSpeedDegreesPerSecond =
            MIN_JOINT_SPEED_DEGREES_PER_SECOND;
      }
      memcpy(loaded.jointMaxAngles, stored.settings.jointMaxAngles,
             sizeof(loaded.jointMaxAngles));
      loaded.wifiBootMode = stored.settings.wifiBootMode;
      loaded.captivePortalEnabled = stored.settings.captivePortalEnabled;
      if (isValidSettings(loaded)) {
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG,
                 "Version 2 settings are invalid; using built-in defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Version 2 settings are invalid; using built-in defaults.");
    }
  } else if (storedSize == sizeof(LegacyStoredSettings)) {
    LegacyStoredSettings stored = {};
    if (preferences.getBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == LEGACY_SETTINGS_VERSION) {
      memcpy(loaded.robotName, stored.settings.robotName,
             sizeof(loaded.robotName));
      memcpy(loaded.apPassword, stored.settings.apPassword,
             sizeof(loaded.apPassword));
      memcpy(loaded.stationSsid, stored.settings.stationSsid,
             sizeof(loaded.stationSsid));
      memcpy(loaded.stationPassword, stored.settings.stationPassword,
             sizeof(loaded.stationPassword));
      loaded.timezoneOffsetMinutes = stored.settings.timezoneOffsetMinutes;
      loaded.daylightOffsetMinutes = stored.settings.daylightOffsetMinutes;
      loaded.batteryMinVoltage = stored.settings.batteryMinVoltage;
      if (isValidSettings(loaded)) {
        migratedSettings = true;
      } else {
        makeDefaultSettings(&loaded);
        chikoLog(LOG_TAG, "Legacy settings are invalid; using built-in defaults.");
      }
    } else {
      chikoLog(LOG_TAG, "Legacy settings are invalid; using built-in defaults.");
    }
  } else if (storedSize != 0) {
    chikoLog(LOG_TAG, "Stored settings have an unsupported size; using defaults.");
  }
  preferences.end();

  portENTER_CRITICAL(&settingsMux);
  currentSettings = loaded;
  settingsInitialized = true;
  portEXIT_CRITICAL(&settingsMux);
  if (migratedSettings && !saveChikoSettings(&loaded)) {
    chikoLog(LOG_TAG, "Could not persist migrated settings; will retry next boot.");
  }
  return true;
}

bool getChikoSettings(ChikoSettings* settings) {
  if (settings == nullptr) {
    return false;
  }
  portENTER_CRITICAL(&settingsMux);
  const bool needsInitialization = !settingsInitialized;
  portEXIT_CRITICAL(&settingsMux);
  if (needsInitialization) {
    initializeChikoSettings();
  }

  portENTER_CRITICAL(&settingsMux);
  *settings = currentSettings;
  portEXIT_CRITICAL(&settingsMux);
  return true;
}

bool saveChikoSettings(const ChikoSettings* settings) {
  if (settings == nullptr || !isValidSettings(*settings)) {
    return false;
  }

  StoredSettings stored = {};
  stored.version = SETTINGS_VERSION;
  stored.settings = *settings;

  Preferences preferences;
  if (!preferences.begin(SETTINGS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(SETTINGS_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write settings to NVS.");
    return false;
  }

  portENTER_CRITICAL(&settingsMux);
  currentSettings = stored.settings;
  settingsInitialized = true;
  portEXIT_CRITICAL(&settingsMux);
  return true;
}

bool resetChikoSettings(void) {
  ChikoSettings settings = {};
  ChikoSettings defaults = {};
  makeDefaultSettings(&defaults);
  if (!getChikoSettings(&settings)) {
    return false;
  }

  memcpy(settings.robotName, defaults.robotName, sizeof(settings.robotName));
  settings.timezoneOffsetMinutes = defaults.timezoneOffsetMinutes;
  settings.daylightOffsetMinutes = defaults.daylightOffsetMinutes;
  settings.batteryMinVoltage = defaults.batteryMinVoltage;
  settings.maxJointSpeedDegreesPerSecond =
      defaults.maxJointSpeedDegreesPerSecond;
  memcpy(settings.jointMaxAngles, defaults.jointMaxAngles,
         sizeof(settings.jointMaxAngles));
  settings.wifiBootMode = defaults.wifiBootMode;
  settings.captivePortalEnabled = defaults.captivePortalEnabled;
  settings.powerButtonStopEnabled = defaults.powerButtonStopEnabled;
  settings.powerButtonSleepEnabled = defaults.powerButtonSleepEnabled;
  settings.powerButtonOffHoldSeconds = defaults.powerButtonOffHoldSeconds;
  settings.powerButtonOnHoldSeconds = defaults.powerButtonOnHoldSeconds;
  settings.servoIdleSeconds = defaults.servoIdleSeconds;
  settings.statusLedEnabled = defaults.statusLedEnabled;
  settings.statusLedBrightnessPercent = defaults.statusLedBrightnessPercent;
  settings.statusLedActivityEnabled = defaults.statusLedActivityEnabled;
  return saveChikoSettings(&settings);
}
