#include "chiko_LED.h"

#include <Arduino.h>
#include <WiFi.h>

#include "chiko_battery.h"
#include "chiko_definations.h"
#include "chiko_logs.h"
#include "chiko_ota.h"
#include "chiko_settings.h"
#include "chikobot.h"

namespace {

const char LOG_TAG[] = "STATUS_LED";
constexpr uint32_t LED_UPDATE_INTERVAL_MS = 20;
constexpr uint8_t LED_PWM_CHANNEL = 7;
constexpr uint16_t LED_PWM_FREQUENCY = 5000;
constexpr uint8_t LED_PWM_RESOLUTION = 8;

uint8_t configuredBrightness(const ChikoSettings& settings) {
  return static_cast<uint8_t>(
      (static_cast<uint16_t>(settings.statusLedBrightnessPercent) * 255) /
      100);
}

uint8_t triangularBrightness(uint32_t now, uint32_t period,
                             uint8_t maximum) {
  const uint32_t halfPeriod = period / 2;
  const uint32_t phase = now % period;
  const uint32_t value = phase <= halfPeriod ? phase : period - phase;
  return static_cast<uint8_t>((value * maximum) / halfPeriod);
}

bool inPulsePattern(uint32_t now, uint32_t period, uint8_t pulseCount,
                    uint32_t pulseWidth, uint32_t pulseSpacing) {
  const uint32_t phase = now % period;
  for (uint8_t pulse = 0; pulse < pulseCount; ++pulse) {
    const uint32_t start = static_cast<uint32_t>(pulse) * pulseSpacing;
    if (phase >= start && phase < start + pulseWidth) return true;
  }
  return false;
}

void statusLedTask(void*) {
  if (!ledcAttachChannel(LED_PIN, LED_PWM_FREQUENCY, LED_PWM_RESOLUTION,
                         LED_PWM_CHANNEL)) {
    chikoLog(LOG_TAG, "Could not attach PWM to GPIO %u.",
             static_cast<unsigned>(LED_PIN));
    vTaskDelete(nullptr);
    return;
  }

  while (true) {
    ChikoSettings settings = {};
    if (!getChikoSettings(&settings)) {
      ledcWrite(LED_PIN, 0);
      vTaskDelay(pdMS_TO_TICKS(LED_UPDATE_INTERVAL_MS));
      continue;
    }

    uint8_t brightness = 0;
    const uint8_t maximumBrightness = configuredBrightness(settings);
    if (settings.statusLedEnabled && maximumBrightness > 0) {
      const uint32_t now = millis();
      const wifi_mode_t wifiMode = WiFi.getMode();
      BatteryStatus battery = {};
      getBatteryStatus(&battery);
      const bool lowBattery =
          battery.available && !battery.charging &&
          battery.voltage < settings.batteryMinVoltage;

      if (lowBattery) {
        brightness = inPulsePattern(now, 1600, 3, 110, 220)
                         ? maximumBrightness
                         : 0;
      } else if (isChikoFirmwareUpdateActive()) {
        brightness = triangularBrightness(now, 1600, maximumBrightness);
      } else if (wifiMode == WIFI_AP || wifiMode == WIFI_AP_STA) {
        brightness = now % 200 < 100 ? maximumBrightness : 0;
      } else if (wifiMode == WIFI_OFF) {
        brightness = triangularBrightness(now, 1800, maximumBrightness);
      } else if (WiFi.status() != WL_CONNECTED) {
        brightness = inPulsePattern(now, 1600, 2, 110, 240)
                         ? maximumBrightness
                         : 0;
      } else if (settings.statusLedActivityEnabled &&
                 isChikoActionActive()) {
        brightness = now % 1800 < 100 ? maximumBrightness : 0;
      } else {
        brightness = maximumBrightness / 4;
      }
    }

    ledcWrite(LED_PIN, brightness);
    vTaskDelay(pdMS_TO_TICKS(LED_UPDATE_INTERVAL_MS));
  }
}

}  // namespace

void initilize_LED() {
  const BaseType_t result = xTaskCreatePinnedToCore(
      statusLedTask, "StatusLedTask", 2048, nullptr, 1, nullptr, 1);
  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create status LED task.");
  }
}
