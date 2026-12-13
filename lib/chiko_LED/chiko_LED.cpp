#include "chiko_LED.h"

#include <Arduino.h>

#include "chiko_definations.h"

void statusLedTask(void*) {
  ledcAttachChannel(LED_PIN, 5000, 8, 7); // 5 kHz PWM, 8-bit resolution
  while (true) {
    for (int brightness = 0; brightness <= 255; brightness += 5) {
      ledcWrite(LED_PIN, brightness);
      vTaskDelay(30 / portTICK_PERIOD_MS);
    }
    for (int brightness = 255; brightness >= 0; brightness -= 5) {
      ledcWrite(LED_PIN, brightness);
      vTaskDelay(30 / portTICK_PERIOD_MS);
    }
    vTaskDelay(1000 / portTICK_PERIOD_MS); // Small delay to avoid watchdog reset
  }
  vTaskDelete(NULL); // Delete this task if it ever exits (it won't)
}


void initilize_LED(){
        // Setup status LED task
    xTaskCreatePinnedToCore(
      statusLedTask,   // Function to implement the task
      "StatusLedTask", // Name of the task
      1000,             // Stack size in words
      NULL,             // Task input parameter
      1,                // Priority of the task
      NULL,             // Task handle
      1);               // Core where the task should run
}