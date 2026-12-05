#include "chiko_clock.h"

#include "chiko_settings.h"

#include <sys/time.h>

const char LOG_TAG[] = "SYSTEM_CLOCK";

namespace {

TaskHandle_t clockTaskHandle = nullptr;

// Keep retrying while station Wi-Fi is connected; the display reads system time directly.
void clockTask(void*) {
  while (true) {
    if (WiFi.getMode() == WIFI_STA && WiFi.status() == WL_CONNECTED) {
      ChikoSettings settings;
      struct tm timeInfo;
      getChikoSettings(&settings);
      if (getTimeFromNTP(&timeInfo,
                         static_cast<long>(settings.timezoneOffsetMinutes) * 60L,
                         static_cast<int>(settings.daylightOffsetMinutes) * 60)) {
        chikoLog(LOG_TAG, "Time synchronized from NTP server.");
        ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(3600000));
        continue;
      }
    }

    ulTaskNotifyTake(pdTRUE, pdMS_TO_TICKS(10000));
  }
}

}  // namespace

void notifySystemClockSettingsChanged(void) {
  if (clockTaskHandle != nullptr) {
    xTaskNotifyGive(clockTaskHandle);
  }
}

void applySystemClockSettings(void) {
  if (WiFi.getMode() != WIFI_STA || WiFi.status() != WL_CONNECTED) {
    return;
  }

  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    chikoLog(LOG_TAG, "Could not read settings to update the timezone.");
    return;
  }
  configTime(static_cast<long>(settings.timezoneOffsetMinutes) * 60L,
             static_cast<int>(settings.daylightOffsetMinutes) * 60,
             "pool.ntp.org");
}

bool setSystemTimeFromClient(uint64_t epochMilliseconds) {
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    chikoLog(LOG_TAG, "Could not read settings to update the system time.");
    return false;
  }

  configTime(static_cast<long>(settings.timezoneOffsetMinutes) * 60L,
             static_cast<int>(settings.daylightOffsetMinutes) * 60,
             "pool.ntp.org");

  struct timeval clientTime;
  clientTime.tv_sec = static_cast<time_t>(epochMilliseconds / 1000);
  clientTime.tv_usec =
      static_cast<suseconds_t>((epochMilliseconds % 1000) * 1000);
  if (settimeofday(&clientTime, nullptr) != 0) {
    chikoLog(LOG_TAG, "Failed to set system time from the connected client.");
    return false;
  }
  return true;
}

void initialize_SystemClock(void) {
  if (clockTaskHandle != nullptr) {
    return;
  }

  const BaseType_t result = xTaskCreatePinnedToCore(
      clockTask, "SystemClockTask", 10000, nullptr, 1, &clockTaskHandle, 1);
  if (result != pdPASS) {
    clockTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create system clock task.");
  }
}