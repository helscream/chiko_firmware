#include "chiko_wifi.h"

#include <string.h>

#include "chiko_clock.h"
#include "chiko_settings.h"
#include "chiko_wifi_server.h"

namespace {

const char LOG_TAG[] = "WIFI";
const unsigned long STATION_CONNECT_TIMEOUT_MS = 15000;
const unsigned long STATION_RECONNECT_INTERVAL_MS = 10000;

TaskHandle_t wifiConnectionTaskHandle = nullptr;
volatile bool accessPointModeRequested = false;
portMUX_TYPE wifiSettingsMux = portMUX_INITIALIZER_UNLOCKED;
uint32_t wifiSettingsGeneration = 0;

uint32_t getWifiSettingsGeneration(void) {
  portENTER_CRITICAL(&wifiSettingsMux);
  const uint32_t generation = wifiSettingsGeneration;
  portEXIT_CRITICAL(&wifiSettingsMux);
  return generation;
}

bool networkSettingsChanged(const ChikoSettings& current,
                            const ChikoSettings& previous) {
  return strcmp(current.robotName, previous.robotName) != 0 ||
         strcmp(current.apPassword, previous.apPassword) != 0 ||
         strcmp(current.stationSsid, previous.stationSsid) != 0 ||
         strcmp(current.stationPassword, previous.stationPassword) != 0;
}

void makeWifiHostname(const char* robotName, char* hostname,
                      size_t hostnameCapacity) {
  size_t hostnameLength = 0;
  for (size_t index = 0; robotName[index] != '\0' &&
                          hostnameLength + 1 < hostnameCapacity;
       ++index) {
    const char character = robotName[index];
    if ((character >= 'A' && character <= 'Z') ||
        (character >= 'a' && character <= 'z') ||
        (character >= '0' && character <= '9')) {
      hostname[hostnameLength++] = character;
    } else if (character == '-' && hostnameLength > 0) {
      hostname[hostnameLength++] = character;
    }
  }
  while (hostnameLength > 0 && hostname[hostnameLength - 1] == '-') {
    --hostnameLength;
  }
  if (hostnameLength == 0 && hostnameCapacity > 1) {
    const char fallback[] = "CHIKO";
    hostnameLength = sizeof(fallback) - 1;
    if (hostnameLength >= hostnameCapacity) {
      hostnameLength = hostnameCapacity - 1;
    }
    memcpy(hostname, fallback, hostnameLength);
  }
  hostname[hostnameLength] = '\0';
}

void WifiConnectionTask(void*) {
  bool modeInitialized = false;
  bool activeAccessPointMode = false;
  uint32_t appliedSettingsGeneration = 0;
  ChikoSettings activeSettings = {};
  bool landingPageServerStarted = false;
  bool attemptedLandingPageServerStart = false;
  unsigned long lastLandingPageServerAttempt = 0;
  unsigned long lastReconnectAttempt = 0;

  while (true) {
    const bool requestedAccessPointMode = accessPointModeRequested;
    const uint32_t settingsGeneration = getWifiSettingsGeneration();
    const bool settingsApplyRequested =
        settingsGeneration != appliedSettingsGeneration;

    ChikoSettings requestedSettings;
    getChikoSettings(&requestedSettings);
    const bool modeChanged =
        modeInitialized && requestedAccessPointMode != activeAccessPointMode;
    const bool networkChanged =
        modeInitialized && networkSettingsChanged(requestedSettings, activeSettings);
    if (!modeInitialized || modeChanged ||
        (settingsApplyRequested && networkChanged)) {
      if (modeInitialized) {
        WiFi.disconnect(true);
        if (activeAccessPointMode) {
          WiFi.softAPdisconnect(true);
        }
      }

      if (requestedAccessPointMode) {
        WiFi.mode(WIFI_AP);
        const bool accessPointStarted =
            requestedSettings.apPassword[0] == '\0'
                ? WiFi.softAP(requestedSettings.robotName)
                : WiFi.softAP(requestedSettings.robotName,
                              requestedSettings.apPassword);
        if (accessPointStarted) {
          chikoLog(LOG_TAG, "Access point started. IP address: %s",
                   WiFi.softAPIP().toString().c_str());
        } else {
          chikoLog(LOG_TAG, "Failed to start the access point.");
        }
        activeAccessPointMode = true;
      } else {
        WiFi.mode(WIFI_STA);
        char hostname[sizeof(requestedSettings.robotName)];
        makeWifiHostname(requestedSettings.robotName, hostname,
                         sizeof(hostname));
        WiFi.setHostname(hostname);
        WiFi.begin(requestedSettings.stationSsid,
                   requestedSettings.stationPassword);
        chikoLog(LOG_TAG, "Connecting to station network: %s",
                 requestedSettings.stationSsid);

        const unsigned long connectStartedAt = millis();
        while (WiFi.status() != WL_CONNECTED &&
               !accessPointModeRequested &&
               millis() - connectStartedAt < STATION_CONNECT_TIMEOUT_MS) {
          vTaskDelay(pdMS_TO_TICKS(250));
        }

        if (WiFi.status() == WL_CONNECTED) {
          chikoLog(LOG_TAG, "Connected to WiFi. IP address: %s",
                   WiFi.localIP().toString().c_str());
        } else if (!accessPointModeRequested) {
          chikoLog(LOG_TAG, "Station connection timed out; falling back to access point.");
          accessPointModeRequested = true;
        }
        lastReconnectAttempt = millis();
        activeAccessPointMode = false;
      }

      activeSettings = requestedSettings;
      modeInitialized = true;
      appliedSettingsGeneration = settingsGeneration;
    } else if (settingsApplyRequested) {
      activeSettings = requestedSettings;
      appliedSettingsGeneration = settingsGeneration;
    }

    if (!landingPageServerStarted &&
        (!attemptedLandingPageServerStart ||
         millis() - lastLandingPageServerAttempt >= 5000)) {
      attemptedLandingPageServerStart = true;
      lastLandingPageServerAttempt = millis();
      landingPageServerStarted = startWifiLandingPageServer();
      if (!landingPageServerStarted) {
        chikoLog(LOG_TAG, "Failed to start the WiFi landing page server.");
      }
    }

    if (!activeAccessPointMode &&
        WiFi.status() != WL_CONNECTED &&
        millis() - lastReconnectAttempt >= STATION_RECONNECT_INTERVAL_MS) {
      chikoLog(LOG_TAG, "Station disconnected; retrying connection.");
      WiFi.reconnect();
      lastReconnectAttempt = millis();
    }

    vTaskDelay(pdMS_TO_TICKS(500));
  }
}

}  // namespace

void toggleWifiMode(void) {
  accessPointModeRequested = !accessPointModeRequested;
  notifySystemClockSettingsChanged();
  chikoLog(LOG_TAG, "Requested WiFi mode: %s",
           accessPointModeRequested ? "Access Point" : "Station");
}

void requestWifiSettingsApply(void) {
  portENTER_CRITICAL(&wifiSettingsMux);
  ++wifiSettingsGeneration;
  portEXIT_CRITICAL(&wifiSettingsMux);
}

void initialize_Wifi(void) {
  ChikoSettings settings;
  accessPointModeRequested =
      getChikoSettings(&settings) &&
      settings.wifiBootMode == CHIKO_WIFI_BOOT_ACCESS_POINT;
  if (wifiConnectionTaskHandle == nullptr) {
    const BaseType_t result = xTaskCreatePinnedToCore(
        WifiConnectionTask, "WifiConnectionTask", 10000, nullptr, 1,
        &wifiConnectionTaskHandle, 1);
    if (result != pdPASS) {
      wifiConnectionTaskHandle = nullptr;
      chikoLog(LOG_TAG, "Failed to create WiFi connection task.");
      return;
    }
  }
}

bool getTimeFromNTP(struct tm* timeinfo, long gmtOffset_sec, int daylightOffset_sec) {
  configTime(gmtOffset_sec, daylightOffset_sec, "pool.ntp.org");
  if (!getLocalTime(timeinfo, 10000)) {
    chikoLog(LOG_TAG, "Failed to obtain time from NTP server");
    return false;
  }
  return true;
}
