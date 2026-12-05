
#include "chikobot.h"

#include <Arduino.h>
#include <U8g2lib.h>
#include <esp_sleep.h>
#include <stdio.h>
#include <time.h>

#include "chiko_BMA250.h"
#include "chiko_LED.h"
#include "chiko_action.h"
#include "chiko_battery.h"
#include "chiko_clock.h"
#include "chiko_definations.h"
#include "chiko_face.h"
#include "chiko_joint.h"
#include "chiko_logs.h"
#include "chiko_settings.h"
#include "chiko_wifi.h"
#include "chiko_wifi_server.h"
#include <string.h>

const char LOG_TAG[] = "CHIKO";
constexpr unsigned long HOLD_TIME_MS = 5000;
constexpr unsigned long DEBOUNCE_TIME_MS = 50;

// Left and right gestures select the outer views; top and bottom return to eyes.
enum class ScreenPage : uint8_t {
  Clock,
  Eyes,
  Wifi
};

enum class RemoteCommand : uint8_t {
  Forward,
  Backward,
  Left,
  Right,
  Stop
};

// Declare joint objects for the robot's limbs.
// Each Joint object represents a servo or actuator controlling a limb segment.
Joint LeftLeg, RightLeg, LeftFoot, RightFoot;
// Accelerometer object for gesture detection (double-tap events)
BMA250 accelerometer;
// Action object for walking routine.
// Encapsulates the walking state machine (enter, loop, exit routines)


U8G2_SSD1309_128X64_NONAME2_F_4W_HW_SPI u8g2(U8G2_R0, /* cs=*/U8X8_PIN_NONE, /* dc=*/26, /* reset=*/25);

action chikoWalkAction;
action chikoDanceAction;
volatile ScreenPage currentScreen = ScreenPage::Eyes;
volatile EyeDirection eyeDirection = LOOK_STRAIGHT;
volatile bool displayPowerDownRequested = false;
TaskHandle_t displayTaskHandle = nullptr;
volatile RemoteCommand pendingRemoteCommand = RemoteCommand::Stop;
TaskHandle_t remoteControlTaskHandle = nullptr;
// Variables for interrupt and timing
//volatile bool actionReady = false;

void walkEnterRoutine(void);
void walkLoopRoutine(void);
void walkExitRoutine(void);
void danceEnterRoutine(void);
void danceLoopRoutine(void);
void danceExitRoutine(void);

void drawPageIndicator(ScreenPage selectedPage) {
  const uint8_t pagePositions[] = {55, 64, 73};
  const ScreenPage pages[] = {
      ScreenPage::Clock, ScreenPage::Eyes, ScreenPage::Wifi};
  for (uint8_t index = 0; index < 3; ++index) {
    if (pages[index] == selectedPage) {
      u8g2.drawDisc(pagePositions[index], 61, 2);
    } else {
      u8g2.drawCircle(pagePositions[index], 61, 2);
    }
  }
}

void drawClockPage(void) {
  struct tm timeInfo;
  char timeText[6];
  char dateText[16];

  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr(4, 10, "CLOCK");

  if (getLocalTime(&timeInfo, 10)) {
    strftime(timeText, sizeof(timeText), "%H:%M", &timeInfo);
    strftime(dateText, sizeof(dateText), "%a %d %b", &timeInfo);
    u8g2.setFont(u8g2_font_courB18_tn);
    u8g2.drawStr(34, 39, timeText);
    u8g2.setFont(u8g2_font_6x10_tf);
    u8g2.drawStr(34, 52, dateText);
  } else {
    u8g2.drawStr(17, 34, "Waiting for time");
  }

  drawPageIndicator(ScreenPage::Clock);
  u8g2.sendBuffer();
}

void drawWifiPage(void) {
  const wifi_mode_t mode = WiFi.getMode();
  const bool accessPointMode = mode == WIFI_AP || mode == WIFI_AP_STA;
  const char* modeText;
  const char* statusText;
  if (accessPointMode) {
    modeText = "Mode: Access Point";
    statusText = "AP ready";
  } else if (mode == WIFI_STA) {
    modeText = "Mode: Station";
    statusText = WiFi.status() == WL_CONNECTED
                     ? "Station connected"
                     : "Connecting to Wi-Fi";
  } else {
    modeText = "Mode: Starting";
    statusText = "Wi-Fi initializing";
  }
  const IPAddress ip = accessPointMode ? WiFi.softAPIP() : WiFi.localIP();
  const bool hasIp = ip[0] != 0 || ip[1] != 0 || ip[2] != 0 || ip[3] != 0;
  if (accessPointMode) {
    statusText = hasIp ? "AP ready" : "AP unavailable";
  }
  char ipText[24];
  if (!hasIp) {
    strcpy(ipText, "IP: unavailable");
  } else {
    snprintf(ipText, sizeof(ipText), "IP: %u.%u.%u.%u",
             static_cast<unsigned>(ip[0]), static_cast<unsigned>(ip[1]),
             static_cast<unsigned>(ip[2]), static_cast<unsigned>(ip[3]));
  }

  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr(4, 10, "WI-FI / AP");
  u8g2.drawStr(4, 24, modeText);
  u8g2.drawStr(4, 37, statusText);
  u8g2.drawStr(4, 49, ipText);
  u8g2.drawStr(4, 59, "Function: toggle");
  u8g2.sendBuffer();
}

// Keep OLED writes in one task so eye animations and text views cannot race.
void DisplayTask(void*) {
  initialize_face(u8g2);

  ScreenPage lastScreen = ScreenPage::Clock;
  unsigned long lastBlink = millis();
  unsigned long eyePoseUntil = 0;
  bool eyePoseVisible = false;

  while (true) {
    if (displayPowerDownRequested) {
      eyes_sleep();
      u8g2.setPowerSave(true);
      displayTaskHandle = nullptr;
      vTaskDelete(nullptr);
    }

    const ScreenPage screen = currentScreen;
    if (screen != lastScreen) {
      if (screen == ScreenPage::Eyes) {
        eyes_reset(true);
        eyePoseVisible = false;
        lastBlink = millis();
      }
      lastScreen = screen;
    }

    if (screen == ScreenPage::Clock) {
      drawClockPage();
      vTaskDelay(pdMS_TO_TICKS(250));
      continue;
    }
    if (screen == ScreenPage::Wifi) {
      drawWifiPage();
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }

    const EyeDirection direction = eyeDirection;
    if (direction != LOOK_STRAIGHT) {
      switch (direction) {
      case LOOK_LEFT:
        eyes_saccade(-1, 0);
        break;
      case LOOK_RIGHT:
        eyes_saccade(1, 0);
        break;
      case LOOK_UP:
        eyes_saccade(0, -1);
        break;
      case LOOK_DOWN:
        eyes_saccade(0, 1);
        break;
      default:
        eyes_reset(true);
        break;
      }
      eyeDirection = LOOK_STRAIGHT;
      eyePoseUntil = millis() + 500;
      eyePoseVisible = true;
    } else if (eyePoseVisible &&
               static_cast<int32_t>(millis() - eyePoseUntil) >= 0) {
      eyes_reset(true);
      eyePoseVisible = false;
    } else if (!eyePoseVisible && millis() - lastBlink >= 3000) {
      eyes_blink(12);
      lastBlink = millis();
    }

    vTaskDelay(pdMS_TO_TICKS(50));
  }
}

void toggleWalkingAction(void) {
  if (chikoWalkAction.actionTaskHandle != nullptr) {
    chikoLog(LOG_TAG, "Stopping walking action.");
    chikoWalkAction.stop();
    return;
  }

  if (chikoDanceAction.actionTaskHandle != nullptr) {
    chikoLog(LOG_TAG, "Cannot start walking while the dance action is running.");
    return;
  }

  chikoLog(LOG_TAG, "Starting walking action.");
  chikoWalkAction.begin();
  if (chikoWalkAction.actionTaskHandle == nullptr) {
    chikoLog(LOG_TAG, "Failed to create walking action task.");
  }
}

void startDanceAction(void) {
  if (chikoDanceAction.actionTaskHandle != nullptr) {
    chikoLog(LOG_TAG, "Dance action is already running.");
    return;
  }

  if (chikoWalkAction.actionTaskHandle != nullptr) {
    chikoLog(LOG_TAG, "Stopping walking before starting the dance.");
    chikoWalkAction.stop();
    while (chikoWalkAction.actionTaskHandle != nullptr) {
      delay(10);
    }
  }

  chikoLog(LOG_TAG, "Starting dance action.");
  chikoDanceAction.begin(0);
  if (chikoDanceAction.actionTaskHandle == nullptr) {
    chikoLog(LOG_TAG, "Failed to create dance action task.");
  }
}

void stopChikoActionsAndWait(void) {
  if (chikoWalkAction.actionTaskHandle != nullptr) {
    chikoWalkAction.stop();
  }
  if (chikoDanceAction.actionTaskHandle != nullptr) {
    chikoDanceAction.stop();
  }
  while (chikoWalkAction.actionTaskHandle != nullptr ||
         chikoDanceAction.actionTaskHandle != nullptr) {
    delay(10);
  }
}

void setNeutralJointPose(void) {
  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  RightLeg.setAngle(0, 50);
  LeftLeg.setAngle(0, 50);
  waitTillAllJointsAvailable();
}

void executeWifiRemoteCommand(RemoteCommand command) {
  stopChikoActionsAndWait();
  if (command == RemoteCommand::Stop) {
    setNeutralJointPose();
  } else if (command == RemoteCommand::Forward) {
    RightFoot.setAngle(12, 40);
    LeftFoot.setAngle(12, 40);
    RightLeg.setAngle(8, 40);
    LeftLeg.setAngle(8, 40);
  } else if (command == RemoteCommand::Backward) {
    RightFoot.setAngle(-12, 40);
    LeftFoot.setAngle(-12, 40);
    RightLeg.setAngle(-8, 40);
    LeftLeg.setAngle(-8, 40);
  } else if (command == RemoteCommand::Left) {
    RightFoot.setAngle(-12, 40);
    LeftFoot.setAngle(12, 40);
    RightLeg.setAngle(-8, 40);
    LeftLeg.setAngle(8, 40);
  } else {
    RightFoot.setAngle(12, 40);
    LeftFoot.setAngle(-12, 40);
    RightLeg.setAngle(8, 40);
    LeftLeg.setAngle(-8, 40);
  }
  waitTillAllJointsAvailable();
}

void WifiRemoteControlTask(void*) {
  const RemoteCommand command = pendingRemoteCommand;
  executeWifiRemoteCommand(command);
  remoteControlTaskHandle = nullptr;
  vTaskDelete(nullptr);
}

bool applyWifiRemoteCommand(const char* direction) {
  if (direction == nullptr || remoteControlTaskHandle != nullptr) {
    return false;
  }

  if (strcmp(direction, "forward") == 0) {
    pendingRemoteCommand = RemoteCommand::Forward;
  } else if (strcmp(direction, "backward") == 0) {
    pendingRemoteCommand = RemoteCommand::Backward;
  } else if (strcmp(direction, "left") == 0) {
    pendingRemoteCommand = RemoteCommand::Left;
  } else if (strcmp(direction, "right") == 0) {
    pendingRemoteCommand = RemoteCommand::Right;
  } else if (strcmp(direction, "stop") == 0) {
    pendingRemoteCommand = RemoteCommand::Stop;
  } else {
    return false;
  }

  const BaseType_t result = xTaskCreatePinnedToCore(
      WifiRemoteControlTask, "WifiRemoteControl", 4096, nullptr, 1,
      &remoteControlTaskHandle, 1);
  if (result != pdPASS) {
    remoteControlTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create Wi-Fi remote command task.");
    return false;
  }
  return true;
}

bool wifiCalibrationReady(void) {
  return remoteControlTaskHandle == nullptr &&
         chikoWalkAction.actionTaskHandle == nullptr &&
         chikoDanceAction.actionTaskHandle == nullptr;
}

void goToDeepSleep() {
  chikoLog(LOG_TAG,"Disabling joints for deep sleep.");
  // disable_joints();
  chikoLog(LOG_TAG,"Going to deep sleep...");
  delay(100); // Short delay to ensure serial message is sent
  esp_sleep_enable_ext0_wakeup((gpio_num_t)POWER_BUTTON_PIN, HIGH); // Wake up when pin is HIGH
  esp_deep_sleep_start();
}

void PowerButtonPressTask(void*) {
  // The power button is active HIGH; a hold enters deep sleep.
  const unsigned long buttonPressStart = millis();
  while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
    if (millis() - buttonPressStart >= HOLD_TIME_MS) {
      chikoLog(LOG_TAG, "Ready to sleep ... You can release the button.");
      while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
        delay(100);
      }
      chikoLog(LOG_TAG, "ZZZzzzz...!");
      displayPowerDownRequested = true;
      while (displayTaskHandle != nullptr) {
        delay(10);
      }
      goToDeepSleep();
    }
    delay(10);
  }
  vTaskDelete(nullptr);
}



void IRAM_ATTR handleButtonInterrupt() {
  if (digitalRead(POWER_BUTTON_PIN) == HIGH) {
    xTaskCreatePinnedToCore(
        PowerButtonPressTask, "PowerButtonPressTask", 10000, nullptr, 1,
        nullptr, 1);
  }
}

void FunctionButtonTask(void*) {
  if (currentScreen == ScreenPage::Wifi) {
    toggleWifiMode();
  } else {
    chikoLog(LOG_TAG, "Open the Wi-Fi view to toggle Wi-Fi mode.");
  }
  vTaskDelete(NULL);
}

void IRAM_ATTR handleFunctionButtonInterrupt() {
  if (digitalRead(FUNCTION_BUTTON_PIN) == LOW) {
    return;
  }

  static unsigned long lastDebounceTime = 0;
  if (millis() - lastDebounceTime > DEBOUNCE_TIME_MS) {
    lastDebounceTime = millis();
    xTaskCreatePinnedToCore(
        FunctionButtonTask, "FunctionButtonTask", 10000, nullptr, 1, nullptr,
        1);
  }
}




void initilize_chikobot(void){
  Serial.begin(115200);
  chikoLog(LOG_TAG,"Chiko Here!");
  initializeChikoSettings();
  pinMode(POWER_BUTTON_PIN, INPUT_PULLDOWN);
	attachInterrupt(digitalPinToInterrupt(POWER_BUTTON_PIN), handleButtonInterrupt, CHANGE);
  // Check if woke from deep sleep
	if (esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT0) {
		chikoLog(LOG_TAG,"Hello Again!");
	} else {
		chikoLog(LOG_TAG,"Hello.");
	}
  // Function button pin setup
  pinMode(FUNCTION_BUTTON_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(FUNCTION_BUTTON_PIN), handleFunctionButtonInterrupt, CHANGE);
  // Setup charge indicator pin
  pinMode(CHARGE_INDICATOR_PIN, INPUT_PULLUP);
  
  
  
  initialize_joints(&LeftFoot, &LeftLeg, &RightFoot, &RightLeg);
    chikoLog(LOG_TAG,"Joints Initialized.");

  chikoWalkAction.create(walkEnterRoutine, walkLoopRoutine, walkExitRoutine);
  chikoDanceAction.create(danceEnterRoutine, danceLoopRoutine, danceExitRoutine);

  u8g2.begin();
  const BaseType_t displayTaskResult = xTaskCreatePinnedToCore(
      DisplayTask, "DisplayTask", 10000, nullptr, 2, &displayTaskHandle, 1);
  if (displayTaskResult != pdPASS) {
    displayTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create display task.");
  }

  initilize_LED();
  initilize_batteryMonitor();

    accelerometer.initialize();
    
    accelerometer.attachDoubleTapToAction(TOP, [](){
      chikoLog(LOG_TAG, "Top face double-tapped: eyes view.");
      currentScreen = ScreenPage::Eyes;
      eyeDirection = LOOK_UP;
    });

    accelerometer.attachDoubleTapToAction(BOTTOM, [](){
      chikoLog(LOG_TAG, "Bottom face double-tapped: eyes view.");
      currentScreen = ScreenPage::Eyes;
      eyeDirection = LOOK_DOWN;
    });

    accelerometer.attachDoubleTapToAction(LEFT, [](){
      chikoLog(LOG_TAG, "Left face double-tapped: clock view.");
      currentScreen = ScreenPage::Clock;
    });

    accelerometer.attachDoubleTapToAction(RIGHT, [](){
      chikoLog(LOG_TAG, "Right face double-tapped: Wi-Fi view.");
      currentScreen = ScreenPage::Wifi;
    });

    accelerometer.attachDoubleTapToAction(BACK, toggleWalkingAction);
    accelerometer.attachDoubleTapToAction(FRONT, startDanceAction);

    setWifiRobotControlHandlers(applyWifiRemoteCommand, wifiCalibrationReady);
    initialize_Wifi();
    chikoLog(LOG_TAG,"WiFi Initialized.");

    delay(1000);
    initialize_SystemClock();

    chikoLog(LOG_TAG,"ChikoBot Initialization completed!");

}

void walkEnterRoutine(void) {
  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  RightLeg.setAngle(0, 50);
  LeftLeg.setAngle(0, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(40, 100);
  LeftFoot.setAngle(20, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(20, 100);
  RightLeg.setAngle(15, 50);
  LeftLeg.setAngle(15, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  waitTillAllJointsAvailable();
}

void walkLoopRoutine(void) {
  RightFoot.setAngle(-20, 50);
  LeftFoot.setAngle(-40, 100);
  waitTillAllJointsAvailable();

  LeftFoot.setAngle(-20, 100);
  RightLeg.setAngle(-15, 50);
  LeftLeg.setAngle(-15, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(40, 100);
  LeftFoot.setAngle(20, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(20, 100);
  RightLeg.setAngle(15, 50);
  LeftLeg.setAngle(15, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  waitTillAllJointsAvailable();
}

void walkExitRoutine(void) {
  RightFoot.setAngle(-20, 50);
  LeftFoot.setAngle(-40, 100);
  waitTillAllJointsAvailable();

  LeftFoot.setAngle(-20, 100);
  RightLeg.setAngle(0, 50);
  LeftLeg.setAngle(0, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  waitTillAllJointsAvailable();
}

void danceEnterRoutine(void) {
  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  RightLeg.setAngle(0, 50);
  LeftLeg.setAngle(0, 50);
  waitTillAllJointsAvailable();
}

void danceLoopRoutine(void) {
  RightFoot.setAngle(18, 60);
  LeftFoot.setAngle(-18, 60);
  RightLeg.setAngle(10, 50);
  LeftLeg.setAngle(-10, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(-18, 60);
  LeftFoot.setAngle(18, 60);
  RightLeg.setAngle(-10, 50);
  LeftLeg.setAngle(10, 50);
  waitTillAllJointsAvailable();

  RightFoot.setAngle(0, 60);
  LeftFoot.setAngle(0, 60);
  RightLeg.setAngle(12, 50);
  LeftLeg.setAngle(12, 50);
  waitTillAllJointsAvailable();

  RightLeg.setAngle(-12, 50);
  LeftLeg.setAngle(-12, 50);
  waitTillAllJointsAvailable();
}

void danceExitRoutine(void) {
  RightFoot.setAngle(0, 50);
  LeftFoot.setAngle(0, 50);
  RightLeg.setAngle(0, 50);
  LeftLeg.setAngle(0, 50);
  waitTillAllJointsAvailable();
}



