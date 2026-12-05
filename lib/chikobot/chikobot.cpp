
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
#include "chiko_custom_actions.h"
#include "chiko_definations.h"
#include "chiko_face.h"
#include "chiko_joint.h"
#include "chiko_logs.h"
#include "chiko_settings.h"
#include "chiko_wifi.h"
#include "chiko_wifi_server.h"
#include <string.h>

const char LOG_TAG[] = "CHIKO";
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
volatile uint8_t customEyeState = LOOK_STRAIGHT;
volatile bool customEyeStateActive = false;
volatile bool displayPowerDownRequested = false;
TaskHandle_t displayTaskHandle = nullptr;
volatile RemoteCommand pendingRemoteCommand = RemoteCommand::Stop;
TaskHandle_t remoteControlTaskHandle = nullptr;
TaskHandle_t customActionTaskHandle = nullptr;
portMUX_TYPE customActionMux = portMUX_INITIALIZER_UNLOCKED;
int8_t runningCustomActionIndex = -1;
int8_t runningCustomActIndex = -1;
bool customActionStarting = false;
bool customActionStopRequested = false;
bool remoteControlStarting = false;
bool walkingActionStarting = false;
bool danceActionStarting = false;
bool jointsPowerChanging = false;
CustomActionDefinition activeCustomAction = {};
CustomActDefinition activeCustomAct = {};
CustomActionCollection activeCustomActActions = {};
bool activeCustomActMode = false;
// Variables for interrupt and timing
//volatile bool actionReady = false;

void walkEnterRoutine(void);
void walkLoopRoutine(void);
void walkExitRoutine(void);
void danceEnterRoutine(void);
void danceLoopRoutine(void);
void danceExitRoutine(void);
void toggleWalkingAction(void);
void startDanceAction(void);
void handleTopDoubleTap(void);
void handleBottomDoubleTap(void);
void handleLeftDoubleTap(void);
void handleRightDoubleTap(void);
void handleFrontDoubleTap(void);
void handleBackDoubleTap(void);
bool triggerCustomAction(uint8_t index);
bool triggerCustomAct(uint8_t index);
bool setWifiJointPower(bool enabled);
void bindCustomActionGestures(void);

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

void drawEyesDirection(EyeDirection direction) {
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
}

void drawCustomEyesState(uint8_t state) {
  if (state <= LOOK_DOWN) {
    drawEyesDirection(static_cast<EyeDirection>(state));
  } else if (state == CUSTOM_ACTION_EYE_HAPPY) {
    eyes_reset(false);
    eyes_happy();
  } else if (state == CUSTOM_ACTION_EYE_SLEEPY) {
    eyes_sleep();
  }
}

// Keep OLED writes in one task so eye animations and text views cannot race.
void DisplayTask(void*) {
  initialize_face(u8g2);

  ScreenPage lastScreen = ScreenPage::Clock;
  unsigned long lastBlink = millis();
  unsigned long eyePoseUntil = 0;
  bool eyePoseVisible = false;
  bool customPoseVisible = false;
  uint8_t lastCustomPose = LOOK_STRAIGHT;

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
        customPoseVisible = false;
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

    if (customEyeStateActive) {
      const uint8_t desiredPose = customEyeState;
      if (desiredPose == CUSTOM_ACTION_EYE_BLINK) {
        eyes_blink(12);
        if (customEyeState == desiredPose) {
          customEyeStateActive = false;
        }
        customPoseVisible = false;
        eyePoseVisible = false;
        lastBlink = millis();
        vTaskDelay(pdMS_TO_TICKS(50));
        continue;
      }
      if (!customPoseVisible || desiredPose != lastCustomPose) {
        drawCustomEyesState(desiredPose);
        lastCustomPose = desiredPose;
        customPoseVisible = true;
      }
      eyePoseVisible = false;
      lastBlink = millis();
      vTaskDelay(pdMS_TO_TICKS(50));
      continue;
    }

    if (customPoseVisible) {
      eyes_reset(true);
      customPoseVisible = false;
      eyePoseVisible = false;
      lastBlink = millis();
    }

    const EyeDirection direction = eyeDirection;
    if (direction != LOOK_STRAIGHT) {
      drawEyesDirection(direction);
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

Joint* getCustomActionJoint(uint8_t target) {
  switch (target) {
  case LEFTFOOT:
    return &LeftFoot;
  case RIGHTFOOT:
    return &RightFoot;
  case LEFTLEG:
    return &LeftLeg;
  case RIGHTLEG:
    return &RightLeg;
  default:
    return nullptr;
  }
}

bool customActionShouldContinue(void) {
  portENTER_CRITICAL(&customActionMux);
  const bool shouldContinue = !customActionStopRequested;
  portEXIT_CRITICAL(&customActionMux);
  return shouldContinue;
}

void setCustomEyesState(uint8_t state) {
  customEyeState = state;
  customEyeStateActive = true;
  currentScreen = ScreenPage::Eyes;
}

bool setWifiCustomEyes(uint8_t target) {
  if (target > CUSTOM_ACTION_EYE_BLINK) {
    return false;
  }
  setCustomEyesState(target);
  return true;
}

void clearCustomEyesState(void) {
  customEyeState = LOOK_STRAIGHT;
  customEyeStateActive = false;
  eyeDirection = LOOK_STRAIGHT;
}

bool findCustomActionByName(const CustomActionCollection& actions,
                            const char* name,
                            CustomActionDefinition* action) {
  for (uint8_t index = 0; index < actions.count; ++index) {
    if (strcmp(actions.actions[index].name, name) == 0) {
      *action = actions.actions[index];
      return true;
    }
  }
  return false;
}

bool executeCustomActionRoutine(const CustomActionRoutine& routine,
                                bool checkStopRequest) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    if (checkStopRequest && !customActionShouldContinue()) {
      return false;
    }

    const CustomActionCommand& command = routine.commands[index];
    if (command.type == CUSTOM_ACTION_EYES_COMMAND) {
      setCustomEyesState(command.target);
      continue;
    }

    Joint* joint = getCustomActionJoint(command.target);
    if (joint == nullptr) {
      chikoLog(LOG_TAG, "Custom action contains an invalid joint.");
      continue;
    }
    joint->setAngle(command.angleDegrees, command.speedPercent);
    if (command.blocking != 0) {
      waitTillAllJointsAvailable();
    }
  }
  return true;
}

void executeCustomAct(const CustomActDefinition& act,
                      const CustomActionCollection& actions) {
  for (uint8_t stepIndex = 0; stepIndex < act.stepCount; ++stepIndex) {
    if (!customActionShouldContinue()) {
      break;
    }
    const CustomActStep& step = act.steps[stepIndex];
    CustomActionDefinition action = {};
    if (!findCustomActionByName(actions, step.actionName, &action)) {
      chikoLog(LOG_TAG, "Act references a missing custom action: %s",
               step.actionName);
      break;
    }

    bool interrupted = false;
    if (step.runEnter != 0 &&
        !executeCustomActionRoutine(action.enterRoutine, true)) {
      interrupted = true;
    }
    for (uint8_t iteration = 0;
         !interrupted && iteration < step.loopCount; ++iteration) {
      if (!customActionShouldContinue() ||
          !executeCustomActionRoutine(action.loopRoutine, true)) {
        interrupted = true;
        break;
      }
      vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
    }
    if (step.runExit != 0) {
      executeCustomActionRoutine(action.exitRoutine, false);
    }
    if (interrupted || !customActionShouldContinue()) {
      break;
    }
  }
}

void customActionTask(void*) {
  const bool isAct = activeCustomActMode;
  const CustomActionDefinition action = activeCustomAction;
  const CustomActDefinition act = activeCustomAct;
  const CustomActionCollection actActions = activeCustomActActions;
  if (isAct) {
    executeCustomAct(act, actActions);
  } else {
    executeCustomActionRoutine(action.enterRoutine, true);
    while (customActionShouldContinue()) {
      executeCustomActionRoutine(action.loopRoutine, true);
      vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
    }
    executeCustomActionRoutine(action.exitRoutine, false);
  }
  waitTillAllJointsAvailable();
  clearCustomEyesState();

  portENTER_CRITICAL(&customActionMux);
  runningCustomActionIndex = -1;
  runningCustomActIndex = -1;
  customActionTaskHandle = nullptr;
  customActionStopRequested = false;
  activeCustomActMode = false;
  portEXIT_CRITICAL(&customActionMux);
  chikoLog(LOG_TAG, isAct ? "Custom Act finished." : "Custom action stopped.");
  vTaskDelete(nullptr);
}

int8_t getRunningCustomActionIndex(void) {
  portENTER_CRITICAL(&customActionMux);
  const int8_t index = runningCustomActionIndex;
  portEXIT_CRITICAL(&customActionMux);
  return index;
}

int8_t getRunningCustomActIndex(void) {
  portENTER_CRITICAL(&customActionMux);
  const int8_t index = runningCustomActIndex;
  portEXIT_CRITICAL(&customActionMux);
  return index;
}

bool stopCustomAction(void) {
  portENTER_CRITICAL(&customActionMux);
  const bool stopping =
      runningCustomActionIndex >= 0 || runningCustomActIndex >= 0;
  if (stopping) {
    customActionStopRequested = true;
  }
  portEXIT_CRITICAL(&customActionMux);
  return stopping;
}

bool triggerCustomAction(uint8_t index) {
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActIndex >= 0) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (runningCustomActionIndex >= 0) {
    const bool isSameAction =
        runningCustomActionIndex == static_cast<int8_t>(index);
    if (isSameAction && !customActionStarting) {
      customActionStopRequested = true;
    }
    portEXIT_CRITICAL(&customActionMux);
    return isSameAction && !customActionStarting;
  }
  portEXIT_CRITICAL(&customActionMux);

  CustomActionCollection actions;
  if (!getCustomActions(&actions) || index >= actions.count) {
    return false;
  }

  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoWalkAction.actionTaskHandle != nullptr ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  activeCustomAction = actions.actions[index];
  activeCustomActMode = false;
  runningCustomActionIndex = static_cast<int8_t>(index);
  customActionStarting = true;
  customActionStopRequested = false;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      customActionTask, "CustomAction", 8192, nullptr, 1, &taskHandle, 0);

  portENTER_CRITICAL(&customActionMux);
  customActionStarting = false;
  if (result == pdPASS) {
    customActionTaskHandle = taskHandle;
  } else {
    runningCustomActionIndex = -1;
    customActionStopRequested = false;
  }
  portEXIT_CRITICAL(&customActionMux);

  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create custom action task.");
    return false;
  }
  chikoLog(LOG_TAG, "Started custom action: %s", activeCustomAction.name);
  return true;
}

bool triggerCustomAct(uint8_t index) {
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (runningCustomActIndex >= 0) {
    const bool isSameAct =
        runningCustomActIndex == static_cast<int8_t>(index);
    if (isSameAct && !customActionStarting) {
      customActionStopRequested = true;
    }
    portEXIT_CRITICAL(&customActionMux);
    return isSameAct && !customActionStarting;
  }
  portEXIT_CRITICAL(&customActionMux);

  CustomActCollection acts;
  CustomActionCollection actions;
  if (!getCustomActs(&acts) || index >= acts.count ||
      !getCustomActions(&actions)) {
    return false;
  }
  for (uint8_t stepIndex = 0; stepIndex < acts.acts[index].stepCount;
       ++stepIndex) {
    CustomActionDefinition action = {};
    if (!findCustomActionByName(actions,
                                acts.acts[index].steps[stepIndex].actionName,
                                &action)) {
      chikoLog(LOG_TAG, "Act references a missing custom action: %s",
               acts.acts[index].steps[stepIndex].actionName);
      return false;
    }
  }

  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoWalkAction.actionTaskHandle != nullptr ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  activeCustomAct = acts.acts[index];
  activeCustomActActions = actions;
  activeCustomActMode = true;
  runningCustomActIndex = static_cast<int8_t>(index);
  customActionStarting = true;
  customActionStopRequested = false;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      customActionTask, "CustomAct", 8192, nullptr, 1, &taskHandle, 0);

  portENTER_CRITICAL(&customActionMux);
  customActionStarting = false;
  if (result == pdPASS) {
    customActionTaskHandle = taskHandle;
  } else {
    runningCustomActIndex = -1;
    activeCustomActMode = false;
    customActionStopRequested = false;
  }
  portEXIT_CRITICAL(&customActionMux);

  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create custom Act task.");
    return false;
  }
  chikoLog(LOG_TAG, "Started custom Act: %s", activeCustomAct.name);
  return true;
}

void triggerCustomActionForFace(TapFace face) {
  CustomActionCollection actions;
  if (!getCustomActions(&actions)) {
    return;
  }
  for (uint8_t index = 0; index < actions.count; ++index) {
    if (actions.actions[index].gestureFace == static_cast<int8_t>(face)) {
      triggerCustomAction(index);
      return;
    }
  }
}

void customTapTop(void) { triggerCustomActionForFace(TOP); }
void customTapBottom(void) { triggerCustomActionForFace(BOTTOM); }
void customTapLeft(void) { triggerCustomActionForFace(LEFT); }
void customTapRight(void) { triggerCustomActionForFace(RIGHT); }
void customTapBack(void) { triggerCustomActionForFace(BACK); }
void customTapFront(void) { triggerCustomActionForFace(FRONT); }

void bindCustomActionGestures(void) {
  CustomActionCollection actions;
  getCustomActions(&actions);
  bool customFace[6] = {};
  for (uint8_t index = 0; index < actions.count; ++index) {
    const int8_t face = actions.actions[index].gestureFace;
    if (face >= TOP && face <= FRONT) {
      customFace[face] = true;
    }
  }

  accelerometer.attachDoubleTapToAction(
      TOP, customFace[TOP] ? customTapTop : handleTopDoubleTap);
  accelerometer.attachDoubleTapToAction(
      BOTTOM, customFace[BOTTOM] ? customTapBottom : handleBottomDoubleTap);
  accelerometer.attachDoubleTapToAction(
      LEFT, customFace[LEFT] ? customTapLeft : handleLeftDoubleTap);
  accelerometer.attachDoubleTapToAction(
      RIGHT, customFace[RIGHT] ? customTapRight : handleRightDoubleTap);
  accelerometer.attachDoubleTapToAction(
      BACK, customFace[BACK] ? customTapBack : handleBackDoubleTap);
  accelerometer.attachDoubleTapToAction(
      FRONT, customFace[FRONT] ? customTapFront : handleFrontDoubleTap);
}

void customActionConfigurationChanged(void) {
  bindCustomActionGestures();
}

void handleTopDoubleTap(void) {
  customEyeStateActive = false;
  currentScreen = ScreenPage::Eyes;
  eyeDirection = LOOK_UP;
}

void handleBottomDoubleTap(void) {
  customEyeStateActive = false;
  currentScreen = ScreenPage::Eyes;
  eyeDirection = LOOK_DOWN;
}

void handleLeftDoubleTap(void) {
  currentScreen = ScreenPage::Clock;
}

void handleRightDoubleTap(void) {
  currentScreen = ScreenPage::Wifi;
}

void handleBackDoubleTap(void) {
  toggleWalkingAction();
}

void handleFrontDoubleTap(void) {
  startDanceAction();
}

void toggleWalkingAction(void) {
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    chikoLog(LOG_TAG, "Stop the custom action before starting walking.");
    return;
  }
  if (chikoWalkAction.actionTaskHandle != nullptr) {
    portEXIT_CRITICAL(&customActionMux);
    chikoLog(LOG_TAG, "Stopping walking action.");
    chikoWalkAction.stop();
    return;
  }
  walkingActionStarting = true;
  portEXIT_CRITICAL(&customActionMux);

  chikoLog(LOG_TAG, "Starting walking action.");
  chikoWalkAction.begin();
  portENTER_CRITICAL(&customActionMux);
  walkingActionStarting = false;
  portEXIT_CRITICAL(&customActionMux);
  if (chikoWalkAction.actionTaskHandle == nullptr) {
    chikoLog(LOG_TAG, "Failed to create walking action task.");
  }
}

void startDanceAction(void) {
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    chikoLog(LOG_TAG, "Stop the custom action before starting the dance.");
    return;
  }
  danceActionStarting = true;
  portEXIT_CRITICAL(&customActionMux);

  if (chikoWalkAction.actionTaskHandle != nullptr) {
    chikoLog(LOG_TAG, "Stopping walking before starting the dance.");
    chikoWalkAction.stop();
    while (chikoWalkAction.actionTaskHandle != nullptr) {
      delay(10);
    }
  }

  chikoLog(LOG_TAG, "Starting dance action.");
  chikoDanceAction.begin(0);
  portENTER_CRITICAL(&customActionMux);
  danceActionStarting = false;
  portEXIT_CRITICAL(&customActionMux);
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
  for (;;) {
    portENTER_CRITICAL(&customActionMux);
    const bool starting = remoteControlStarting;
    portEXIT_CRITICAL(&customActionMux);
    if (!starting) {
      break;
    }
    vTaskDelay(1);
  }

  const RemoteCommand command = pendingRemoteCommand;
  executeWifiRemoteCommand(command);
  portENTER_CRITICAL(&customActionMux);
  remoteControlTaskHandle = nullptr;
  portEXIT_CRITICAL(&customActionMux);
  vTaskDelete(nullptr);
}

bool setWifiJointPower(bool enabled) {
  portENTER_CRITICAL(&customActionMux);
  if (jointsPowerChanging) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (areJointsActive() == enabled) {
    portEXIT_CRITICAL(&customActionMux);
    return true;
  }
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || chikoWalkAction.actionTaskHandle != nullptr ||
      danceActionStarting || chikoDanceAction.actionTaskHandle != nullptr) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  jointsPowerChanging = true;
  portEXIT_CRITICAL(&customActionMux);

  if (allJointsStatus()) {
    portENTER_CRITICAL(&customActionMux);
    jointsPowerChanging = false;
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (enabled) {
    enable_joints();
  } else {
    disable_joints();
  }

  portENTER_CRITICAL(&customActionMux);
  jointsPowerChanging = false;
  portEXIT_CRITICAL(&customActionMux);
  chikoLog(LOG_TAG, "Joint servos %s from the web interface.",
           enabled ? "enabled" : "disabled");
  return true;
}

bool applyWifiRemoteCommand(const char* direction) {
  if (direction == nullptr) {
    return false;
  }

  RemoteCommand command;
  if (strcmp(direction, "forward") == 0) {
    command = RemoteCommand::Forward;
  } else if (strcmp(direction, "backward") == 0) {
    command = RemoteCommand::Backward;
  } else if (strcmp(direction, "left") == 0) {
    command = RemoteCommand::Left;
  } else if (strcmp(direction, "right") == 0) {
    command = RemoteCommand::Right;
  } else if (strcmp(direction, "stop") == 0) {
    command = RemoteCommand::Stop;
  } else {
    return false;
  }

  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting || jointsPowerChanging ||
      !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  remoteControlStarting = true;
  pendingRemoteCommand = command;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      WifiRemoteControlTask, "WifiRemoteControl", 4096, nullptr, 1,
      &taskHandle, 1);
  portENTER_CRITICAL(&customActionMux);
  if (result == pdPASS) {
    remoteControlTaskHandle = taskHandle;
  }
  remoteControlStarting = false;
  portEXIT_CRITICAL(&customActionMux);
  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create Wi-Fi remote command task.");
    return false;
  }
  return true;
}

bool wifiCalibrationReady(void) {
  portENTER_CRITICAL(&customActionMux);
  const bool ready = !remoteControlStarting &&
                     remoteControlTaskHandle == nullptr &&
                     !jointsPowerChanging &&
                     !walkingActionStarting &&
                     chikoWalkAction.actionTaskHandle == nullptr &&
                     !danceActionStarting &&
                     chikoDanceAction.actionTaskHandle == nullptr &&
                     runningCustomActionIndex < 0 &&
                     runningCustomActIndex < 0 && !customActionStarting;
  portEXIT_CRITICAL(&customActionMux);
  return ready;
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
  const unsigned long buttonPressStart = millis();
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    chikoLog(LOG_TAG, "Could not read power-button settings.");
    vTaskDelete(nullptr);
    return;
  }
  if (settings.powerButtonStopEnabled) {
    stopCustomAction();
    stopChikoActionsAndWait();
  }
  if (!settings.powerButtonSleepEnabled) {
    vTaskDelete(nullptr);
    return;
  }

  const unsigned long holdTimeMs =
      static_cast<unsigned long>(settings.powerButtonHoldSeconds) * 1000UL;
  while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
    if (millis() - buttonPressStart >= holdTimeMs) {
      chikoLog(LOG_TAG, "Ready to sleep ... You can release the button.");
      while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
        delay(100);
      }
      chikoLog(LOG_TAG, "ZZZzzzz...!");
      stopCustomAction();
      stopChikoActionsAndWait();
      while (getRunningCustomActionIndex() >= 0 ||
             getRunningCustomActIndex() >= 0) {
        delay(10);
      }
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
  const unsigned long startupStart = millis();
  Serial.begin(115200);
  chikoLog(LOG_TAG,"Chiko Here!");
  initializeChikoSettings();
  pinMode(POWER_BUTTON_PIN, INPUT_PULLDOWN);
  ChikoSettings powerButtonSettings;
  const bool wokeFromPowerButton =
      esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT0;
  if (wokeFromPowerButton) {
    chikoLog(LOG_TAG,"Hello Again!");
    if (getChikoSettings(&powerButtonSettings) &&
        powerButtonSettings.powerButtonSleepEnabled) {
      const unsigned long wakeHoldTimeMs =
          static_cast<unsigned long>(
              powerButtonSettings.powerButtonHoldSeconds) *
          1000UL;
      while (digitalRead(POWER_BUTTON_PIN) == HIGH &&
             millis() - startupStart < wakeHoldTimeMs) {
        delay(10);
      }
      if (digitalRead(POWER_BUTTON_PIN) != HIGH) {
        chikoLog(LOG_TAG, "Wake hold was too short; returning to deep sleep.");
        goToDeepSleep();
      }
    }
  } else {
    chikoLog(LOG_TAG,"Hello.");
  }
  initializeCustomActions();
  initializeCustomActs();
	attachInterrupt(digitalPinToInterrupt(POWER_BUTTON_PIN), handleButtonInterrupt, CHANGE);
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
    accelerometer.attachDoubleTapToAction(TOP, handleTopDoubleTap);
    accelerometer.attachDoubleTapToAction(BOTTOM, handleBottomDoubleTap);
    accelerometer.attachDoubleTapToAction(LEFT, handleLeftDoubleTap);
    accelerometer.attachDoubleTapToAction(RIGHT, handleRightDoubleTap);
    accelerometer.attachDoubleTapToAction(BACK, handleBackDoubleTap);
    accelerometer.attachDoubleTapToAction(FRONT, handleFrontDoubleTap);
    bindCustomActionGestures();

    setWifiRobotControlHandlers(applyWifiRemoteCommand, wifiCalibrationReady);
    setWifiJointPowerHandler(setWifiJointPower);
    setWifiCustomEyeHandler(setWifiCustomEyes);
    setWifiCustomActionHandlers(triggerCustomAction, stopCustomAction,
                                getRunningCustomActionIndex,
                                customActionConfigurationChanged);
    setWifiCustomActHandlers(triggerCustomAct, getRunningCustomActIndex);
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



