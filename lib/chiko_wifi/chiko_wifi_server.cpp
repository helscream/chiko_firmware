#include "chiko_wifi_server.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <errno.h>
#include <math.h>
#include <memory>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include <chiko_battery.h>
#include <chiko_BMA250.h>
#include <chiko_clock.h>
#include <chiko_custom_actions.h>
#include <chiko_joint.h>
#include <chiko_logs.h>
#include <chiko_settings.h>
#include <chiko_wifi.h>

namespace {
// Static UI assets are compressed into PROGMEM arrays during the build.
#include "generated_web_pages.h"

WebServer wifiServer(80);
DNSServer captiveDnsServer;
TaskHandle_t wifiServerTaskHandle = nullptr;
TaskHandle_t offsetSaveTaskHandle = nullptr;
bool wifiServerConfigured = false;
bool captiveDnsStarted = false;
unsigned long lastCaptiveDnsStartAttempt = 0;
WifiRemoteControlHandler remoteControlHandler = nullptr;
WifiCalibrationReadyHandler calibrationReadyHandler = nullptr;
WifiJointPowerHandler jointPowerHandler = nullptr;
WifiCustomActionRunHandler customActionRunHandler = nullptr;
WifiCustomActRunHandler customActRunHandler = nullptr;
WifiCustomActionStopHandler customActionStopHandler = nullptr;
WifiCustomEyeHandler customEyeHandler = nullptr;
WifiCustomActionStatusHandler customActionStatusHandler = nullptr;
WifiCustomActStatusHandler customActStatusHandler = nullptr;
WifiCustomActionConfigChangedHandler customActionConfigChangedHandler = nullptr;
const char LOG_TAG[] = "WIFI_SERVER";
constexpr unsigned long CAPTIVE_DNS_RETRY_INTERVAL_MS = 5000;
constexpr uint32_t WIFI_SERVER_TASK_STACK_SIZE = 10000;
constexpr uint8_t PLAYGROUND_BUTTON_COUNT = 3;
constexpr uint8_t PLAYGROUND_BUTTONS_VERSION = 1;
constexpr size_t PLAYGROUND_BUTTON_LABEL_CAPACITY = 25;
constexpr uint8_t PLAYGROUND_BUTTON_DISABLED = 0;
constexpr uint8_t PLAYGROUND_BUTTON_ACTION = 1;
constexpr uint8_t PLAYGROUND_BUTTON_EYES = 2;
constexpr uint8_t PLAYGROUND_BUTTON_ACT = 3;
constexpr uint8_t DIRECTION_PAD_BINDING_COUNT = 4;
constexpr uint8_t DIRECTION_PAD_BINDINGS_VERSION = 1;
constexpr uint8_t DIRECTION_PAD_UNASSIGNED = 0;
constexpr uint8_t DIRECTION_PAD_ACTION = 1;
constexpr uint8_t DIRECTION_PAD_LEGACY_DISABLED = 2;
constexpr uint8_t DIRECTION_PAD_ACT = 3;
const char PLAYGROUND_BUTTONS_NAMESPACE[] = "chiko_play";
const char PLAYGROUND_BUTTONS_KEY[] = "buttons";
const char DIRECTION_PAD_NAMESPACE[] = "chiko_dpad";
const char DIRECTION_PAD_KEY[] = "bindings";

struct PlaygroundButton {
  char label[PLAYGROUND_BUTTON_LABEL_CAPACITY];
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t type;
  uint8_t eyeTarget;
};

struct StoredPlaygroundButtons {
  uint8_t version;
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT];
};

struct DirectionPadBinding {
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t type;
};

struct StoredDirectionPadBindings {
  uint8_t version;
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT];
};

bool customActionExists(const CustomActionCollection& actions,
                        const char* name, uint8_t* index);
bool customActExists(const CustomActCollection& acts,
                     const char* name, uint8_t* index);
bool customSequenceIsRunning();
bool customActionIsUsedByAct(const char* actionName);
bool customActIsUsedInPlayground(const char* actName);

size_t boundedStringLength(const char* value, size_t capacity) {
  size_t length = 0;
  while (length < capacity && value[length] != '\0') {
    ++length;
  }
  return length;
}

bool isValidPlaygroundLabel(const char* label) {
  const size_t length =
      boundedStringLength(label, PLAYGROUND_BUTTON_LABEL_CAPACITY);
  if (length == 0 || length >= PLAYGROUND_BUTTON_LABEL_CAPACITY) {
    return false;
  }
  bool hasNonSpace = false;
  for (size_t index = 0; index < length; ++index) {
    const unsigned char character = static_cast<unsigned char>(label[index]);
    if (character < 0x20 || character > 0x7e) {
      return false;
    }
    hasNonSpace = hasNonSpace || character != ' ';
  }
  return hasNonSpace;
}

void makeDefaultPlaygroundButtons(PlaygroundButton* buttons) {
  memset(buttons, 0, sizeof(PlaygroundButton) * PLAYGROUND_BUTTON_COUNT);
  snprintf(buttons[0].label, sizeof(buttons[0].label), "%s", "Happy");
  snprintf(buttons[1].label, sizeof(buttons[1].label), "%s", "Sleepy");
  snprintf(buttons[2].label, sizeof(buttons[2].label), "%s", "Blink");
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    buttons[index].type = PLAYGROUND_BUTTON_EYES;
  }
  buttons[0].eyeTarget = CUSTOM_ACTION_EYE_HAPPY;
  buttons[1].eyeTarget = CUSTOM_ACTION_EYE_SLEEPY;
  buttons[2].eyeTarget = CUSTOM_ACTION_EYE_BLINK;
}

bool isValidPlaygroundButtons(const PlaygroundButton* buttons) {
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    const PlaygroundButton& button = buttons[index];
    if (!isValidPlaygroundLabel(button.label) ||
        button.type > PLAYGROUND_BUTTON_ACT) {
      return false;
    }
    if (button.type == PLAYGROUND_BUTTON_ACTION ||
        button.type == PLAYGROUND_BUTTON_ACT) {
      const size_t actionNameLength =
          boundedStringLength(button.actionName, sizeof(button.actionName));
      if (actionNameLength == 0 ||
          actionNameLength >= sizeof(button.actionName)) {
        return false;
      }
    }
    if (button.type == PLAYGROUND_BUTTON_EYES &&
        button.eyeTarget > CUSTOM_ACTION_EYE_BLINK) {
      return false;
    }
  }
  return true;
}

bool loadPlaygroundButtons(PlaygroundButton* buttons) {
  Preferences preferences;
  if (!preferences.begin(PLAYGROUND_BUTTONS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Playground button settings.");
    return false;
  }
  const size_t storedSize = preferences.getBytesLength(PLAYGROUND_BUTTONS_KEY);
  if (storedSize == 0) {
    makeDefaultPlaygroundButtons(buttons);
    preferences.end();
    return true;
  }

  StoredPlaygroundButtons stored = {};
  const bool loaded =
      storedSize == sizeof(stored) &&
      preferences.getBytes(PLAYGROUND_BUTTONS_KEY, &stored, sizeof(stored)) ==
          sizeof(stored) &&
      stored.version == PLAYGROUND_BUTTONS_VERSION &&
      isValidPlaygroundButtons(stored.buttons);
  preferences.end();
  if (!loaded) {
    chikoLog(LOG_TAG, "Stored Playground button settings are invalid.");
    return false;
  }
  memcpy(buttons, stored.buttons, sizeof(stored.buttons));
  return true;
}

bool savePlaygroundButtons(const PlaygroundButton* buttons) {
  if (!isValidPlaygroundButtons(buttons)) {
    return false;
  }
  StoredPlaygroundButtons stored = {};
  stored.version = PLAYGROUND_BUTTONS_VERSION;
  memcpy(stored.buttons, buttons, sizeof(stored.buttons));

  Preferences preferences;
  if (!preferences.begin(PLAYGROUND_BUTTONS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Playground button settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(PLAYGROUND_BUTTONS_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write Playground button settings.");
  }
  return saved;
}

bool isValidDirectionPadBindings(const DirectionPadBinding* bindings) {
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    const DirectionPadBinding& binding = bindings[index];
    if (binding.type > DIRECTION_PAD_ACT) {
      return false;
    }
    if (binding.type == DIRECTION_PAD_ACTION ||
        binding.type == DIRECTION_PAD_ACT) {
      const size_t actionNameLength =
          boundedStringLength(binding.actionName, sizeof(binding.actionName));
      if (actionNameLength == 0 ||
          actionNameLength >= sizeof(binding.actionName)) {
        return false;
      }
    }
  }
  return true;
}

void makeDefaultDirectionPadBindings(DirectionPadBinding* bindings) {
  memset(bindings, 0, sizeof(DirectionPadBinding) *
                          DIRECTION_PAD_BINDING_COUNT);
}

bool loadDirectionPadBindings(DirectionPadBinding* bindings) {
  Preferences preferences;
  if (!preferences.begin(DIRECTION_PAD_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open direction pad settings.");
    return false;
  }
  const size_t storedSize = preferences.getBytesLength(DIRECTION_PAD_KEY);
  if (storedSize == 0) {
    makeDefaultDirectionPadBindings(bindings);
    preferences.end();
    return true;
  }

  StoredDirectionPadBindings stored = {};
  const bool loaded =
      storedSize == sizeof(stored) &&
      preferences.getBytes(DIRECTION_PAD_KEY, &stored, sizeof(stored)) ==
          sizeof(stored) &&
      stored.version == DIRECTION_PAD_BINDINGS_VERSION &&
      isValidDirectionPadBindings(stored.bindings);
  preferences.end();
  if (!loaded) {
    chikoLog(LOG_TAG, "Stored direction pad settings are invalid.");
    return false;
  }
  memcpy(bindings, stored.bindings, sizeof(stored.bindings));
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    if (bindings[index].type != DIRECTION_PAD_ACTION &&
        bindings[index].type != DIRECTION_PAD_ACT) {
      bindings[index].type = DIRECTION_PAD_UNASSIGNED;
      bindings[index].actionName[0] = '\0';
    }
  }
  return true;
}

bool saveDirectionPadBindings(const DirectionPadBinding* bindings) {
  if (!isValidDirectionPadBindings(bindings)) {
    return false;
  }
  StoredDirectionPadBindings stored = {};
  stored.version = DIRECTION_PAD_BINDINGS_VERSION;
  memcpy(stored.bindings, bindings, sizeof(stored.bindings));

  Preferences preferences;
  if (!preferences.begin(DIRECTION_PAD_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open direction pad settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(DIRECTION_PAD_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write direction pad settings.");
  }
  return saved;
}

bool customActIsUsedInPlayground(const char* actName) {
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
  if (!loadPlaygroundButtons(buttons) ||
      !loadDirectionPadBindings(bindings)) {
    return true;
  }
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    if (buttons[index].type == PLAYGROUND_BUTTON_ACT &&
        strcmp(buttons[index].actionName, actName) == 0) {
      return true;
    }
  }
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    if (bindings[index].type == DIRECTION_PAD_ACT &&
        strcmp(bindings[index].actionName, actName) == 0) {
      return true;
    }
  }
  return false;
}

// Keep only the newest unsaved value for each joint instead of queuing every tap.
constexpr uint8_t JOINT_OFFSET_COUNT = 4;
const SelectedJoint OFFSET_JOINTS[JOINT_OFFSET_COUNT] = {
    LEFTFOOT, LEFTLEG, RIGHTFOOT, RIGHTLEG};
portMUX_TYPE offsetSaveStatusMux = portMUX_INITIALIZER_UNLOCKED;
float pendingOffsetValues[JOINT_OFFSET_COUNT] = {};
uint32_t pendingOffsetQueuedAt[JOINT_OFFSET_COUNT] = {};
bool pendingOffsetDirty[JOINT_OFFSET_COUNT] = {};
bool offsetSaveInProgress = false;
bool offsetSaveFailed = false;

int8_t getOffsetJointIndex(SelectedJoint joint) {
  for (uint8_t index = 0; index < JOINT_OFFSET_COUNT; ++index) {
    if (OFFSET_JOINTS[index] == joint) {
      return static_cast<int8_t>(index);
    }
  }
  return -1;
}

void OffsetSaveTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    for (;;) {
      int8_t index = -1;
      float offset = 0.0f;
      uint32_t queuedAt = 0;

      portENTER_CRITICAL(&offsetSaveStatusMux);
      for (uint8_t candidate = 0; candidate < JOINT_OFFSET_COUNT; ++candidate) {
        if (pendingOffsetDirty[candidate]) {
          index = static_cast<int8_t>(candidate);
          offset = pendingOffsetValues[candidate];
          queuedAt = pendingOffsetQueuedAt[candidate];
          pendingOffsetDirty[candidate] = false;
          offsetSaveInProgress = true;
          break;
        }
      }
      if (index < 0) {
        offsetSaveInProgress = false;
      }
      portEXIT_CRITICAL(&offsetSaveStatusMux);

      if (index < 0) {
        break;
      }

      const uint32_t saveStartedAt = millis();
      const bool saved = persistJointOffset(OFFSET_JOINTS[index], offset);
      const uint32_t saveFinishedAt = millis();
      portENTER_CRITICAL(&offsetSaveStatusMux);
      if (!saved) {
        offsetSaveFailed = true;
      }
      offsetSaveInProgress = false;
      portEXIT_CRITICAL(&offsetSaveStatusMux);

      chikoLog(LOG_TAG,
               "Joint offset flash save %s (queued %lu ms, write %lu ms).",
               saved ? "succeeded" : "FAILED",
               static_cast<unsigned long>(saveStartedAt - queuedAt),
               static_cast<unsigned long>(saveFinishedAt - saveStartedAt));
    }
  }
}

bool startOffsetSaveWorker() {
  if (offsetSaveTaskHandle != nullptr) {
    return true;
  }

  // The HTTP server runs on core 1; keep flash persistence on the other core.
  const BaseType_t result = xTaskCreatePinnedToCore(
      OffsetSaveTask, "OffsetSave", 4096, nullptr, 1, &offsetSaveTaskHandle, 0);
  if (result != pdPASS) {
    offsetSaveTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create joint offset save task.");
    return false;
  }
  return true;
}

bool scheduleOffsetSave(SelectedJoint joint, float offset) {
  const int8_t index = getOffsetJointIndex(joint);
  if (index < 0 || offsetSaveTaskHandle == nullptr) {
    return false;
  }

  portENTER_CRITICAL(&offsetSaveStatusMux);
  bool alreadyPending = offsetSaveInProgress;
  for (uint8_t candidate = 0; candidate < JOINT_OFFSET_COUNT; ++candidate) {
    alreadyPending = alreadyPending || pendingOffsetDirty[candidate];
  }
  if (!alreadyPending) {
    offsetSaveFailed = false;
  }
  pendingOffsetValues[index] = offset;
  pendingOffsetQueuedAt[index] = millis();
  pendingOffsetDirty[index] = true;
  portEXIT_CRITICAL(&offsetSaveStatusMux);

  xTaskNotifyGive(offsetSaveTaskHandle);
  return true;
}









// Convert the public joint names used by the page into firmware joint IDs.
bool parseJoint(const String& name, SelectedJoint* joint) {
  if (name == "left-foot") {
    *joint = LEFTFOOT;
  } else if (name == "left-leg") {
    *joint = LEFTLEG;
  } else if (name == "right-foot") {
    *joint = RIGHTFOOT;
  } else if (name == "right-leg") {
    *joint = RIGHTLEG;
  } else {
    return false;
  }
  return true;
}

void appendJsonString(String& json, const char* value) {
  json += '"';
  for (const unsigned char* character =
           reinterpret_cast<const unsigned char*>(value);
       *character != '\0'; ++character) {
    if (*character == '"' || *character == '\\') {
      json += '\\';
      json += static_cast<char>(*character);
    } else if (*character < 0x20) {
      char escaped[7];
      snprintf(escaped, sizeof(escaped), "\\u%04x",
               static_cast<unsigned>(*character));
      json += escaped;
    } else {
      json += static_cast<char>(*character);
    }
  }
  json += '"';
}

bool parseActionInteger(const char* text, long minimum, long maximum,
                       long* value) {
  if (text == nullptr || text[0] == '\0') {
    return false;
  }
  char* end = nullptr;
  errno = 0;
  const long parsed = strtol(text, &end, 10);
  if (end == text || *end != '\0' || errno == ERANGE ||
      parsed < minimum || parsed > maximum) {
    return false;
  }
  *value = parsed;
  return true;
}

bool parseActionRoutine(const String& source, CustomActionRoutine* routine) {
  if (routine == nullptr || source.length() >= 512) {
    return false;
  }
  *routine = {};
  if (source.length() == 0) {
    return true;
  }

  char input[512];
  memcpy(input, source.c_str(), source.length() + 1);
  char* commandStart = input;
  while (commandStart != nullptr) {
    if (routine->commandCount >= CUSTOM_ACTION_MAX_COMMANDS ||
        commandStart[0] == '\0') {
      return false;
    }

    char* nextCommand = strchr(commandStart, ';');
    if (nextCommand != nullptr) {
      *nextCommand = '\0';
      ++nextCommand;
      if (nextCommand[0] == '\0') {
        return false;
      }
    }

    char* fields[5] = {};
    uint8_t fieldCount = 0;
    char* fieldStart = commandStart;
    while (fieldStart != nullptr) {
      if (fieldCount >= 5 || fieldStart[0] == '\0') {
        return false;
      }
      fields[fieldCount++] = fieldStart;
      char* separator = strchr(fieldStart, ':');
      if (separator == nullptr) {
        fieldStart = nullptr;
      } else {
        *separator = '\0';
        fieldStart = separator + 1;
      }
    }

    CustomActionCommand command = {};
    long parsed = 0;
    if (strcmp(fields[0], "j") == 0 && fieldCount == 5) {
      command.type = CUSTOM_ACTION_JOINT_COMMAND;
      if (!parseActionInteger(fields[1], LEFTFOOT, RIGHTLEG, &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
      if (!parseActionInteger(fields[2], -90, 90, &parsed)) {
        return false;
      }
      command.angleDegrees = static_cast<int8_t>(parsed);
      if (!parseActionInteger(fields[3], 1, 100, &parsed)) {
        return false;
      }
      command.speedPercent = static_cast<uint8_t>(parsed);
      if (!parseActionInteger(fields[4], 0, 1, &parsed)) {
        return false;
      }
      command.blocking = static_cast<uint8_t>(parsed);
    } else if (strcmp(fields[0], "e") == 0 && fieldCount == 2) {
      command.type = CUSTOM_ACTION_EYES_COMMAND;
      if (!parseActionInteger(fields[1], LOOK_STRAIGHT,
                              CUSTOM_ACTION_EYE_BLINK,
                              &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
    } else {
      return false;
    }
    routine->commands[routine->commandCount++] = command;
    commandStart = nextCommand;
  }
  return true;
}

bool parseCustomActSteps(const String& source,
                         const CustomActionCollection& actions,
                         CustomActDefinition* act) {
  if (act == nullptr || source.length() == 0 || source.length() >= 512) {
    return false;
  }
  char input[512];
  memcpy(input, source.c_str(), source.length() + 1);
  act->stepCount = 0;
  memset(act->steps, 0, sizeof(act->steps));
  char* stepStart = input;
  while (stepStart != nullptr) {
    if (act->stepCount >= CUSTOM_ACT_MAX_STEPS || stepStart[0] == '\0') {
      return false;
    }

    char* nextStep = strchr(stepStart, ';');
    if (nextStep != nullptr) {
      *nextStep = '\0';
      ++nextStep;
      if (nextStep[0] == '\0') {
        return false;
      }
    }

    char* fields[4] = {};
    uint8_t fieldCount = 0;
    char* fieldStart = stepStart;
    while (fieldStart != nullptr) {
      if (fieldCount >= 4 || fieldStart[0] == '\0') {
        return false;
      }
      fields[fieldCount++] = fieldStart;
      char* separator = strchr(fieldStart, ':');
      if (separator == nullptr) {
        fieldStart = nullptr;
      } else {
        *separator = '\0';
        fieldStart = separator + 1;
      }
    }
    if (fieldCount != 4 ||
        strlen(fields[0]) >= sizeof(act->steps[0].actionName)) {
      return false;
    }

    uint8_t actionIndex = 0;
    if (!customActionExists(actions, fields[0], &actionIndex)) {
      return false;
    }
    long parsed = 0;
    CustomActStep& step = act->steps[act->stepCount];
    memcpy(step.actionName, fields[0], strlen(fields[0]) + 1);
    if (!parseActionInteger(
            fields[1], 0, CUSTOM_ACT_MAX_LOOP_COUNT, &parsed)) {
      return false;
    }
    step.loopCount = static_cast<uint8_t>(parsed);
    if (!parseActionInteger(fields[2], 0, 1, &parsed)) {
      return false;
    }
    step.runEnter = static_cast<uint8_t>(parsed);
    if (!parseActionInteger(fields[3], 0, 1, &parsed)) {
      return false;
    }
    step.runExit = static_cast<uint8_t>(parsed);
    ++act->stepCount;
    stepStart = nextStep;
  }
  return act->stepCount > 0;
}

void appendActionRoutineJson(String& json,
                             const CustomActionRoutine& routine) {
  json += '[';
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    if (index != 0) {
      json += ',';
    }
    const CustomActionCommand& command = routine.commands[index];
    json += F("{\"type\":\"");
    json += command.type == CUSTOM_ACTION_JOINT_COMMAND ? F("joint") : F("eyes");
    json += F("\",\"target\":");
    json += String(command.target);
    json += F(",\"angle\":");
    json += String(static_cast<int>(command.angleDegrees));
    json += F(",\"speed\":");
    json += String(command.speedPercent);
    json += F(",\"blocking\":");
    json += command.blocking ? F("true") : F("false");
    json += '}';
  }
  json += ']';
}

bool parseActionIndex(const String& source, long minimum, long maximum,
                      long* index) {
  if (source.length() == 0) {
    return false;
  }
  return parseActionInteger(source.c_str(), minimum, maximum, index);
}

void handleGetCustomActions() {
  CustomActionCollection actions;
  if (!getCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"custom actions unavailable\"}");
    return;
  }

  String response;
  size_t responseCapacity = 64;
  for (uint8_t index = 0; index < actions.count; ++index) {
    const CustomActionDefinition& action = actions.actions[index];
    const size_t commandCount =
        action.enterRoutine.commandCount + action.loopRoutine.commandCount +
        action.exitRoutine.commandCount;
    responseCapacity += 100 + strlen(action.name) + commandCount * 80;
  }
  if (!response.reserve(responseCapacity)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to list custom actions\"}");
    return;
  }
  response += F("{\"runningIndex\":");
  if (customActionStatusHandler == nullptr) {
    response += F("-1");
  } else {
    response += String(static_cast<int>(customActionStatusHandler()));
  }
  response += F(",\"runningActIndex\":");
  if (customActStatusHandler == nullptr) {
    response += F("-1");
  } else {
    response += String(static_cast<int>(customActStatusHandler()));
  }
  response += F(",\"actions\":[");
  for (uint8_t index = 0; index < actions.count; ++index) {
    if (index != 0) {
      response += ',';
    }
    const CustomActionDefinition& action = actions.actions[index];
    response += F("{\"name\":");
    appendJsonString(response, action.name);
    response += F(",\"gestureFace\":");
    response += String(static_cast<int>(action.gestureFace));
    response += F(",\"enter\":");
    appendActionRoutineJson(response, action.enterRoutine);
    response += F(",\"loop\":");
    appendActionRoutineJson(response, action.loopRoutine);
    response += F(",\"exit\":");
    appendActionRoutineJson(response, action.exitRoutine);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleGetCustomActionStatus() {
  const int8_t runningIndex =
      customActionStatusHandler == nullptr ? -1 : customActionStatusHandler();
  const int8_t runningActIndex =
      customActStatusHandler == nullptr ? -1 : customActStatusHandler();
  char response[64];
  snprintf(response, sizeof(response),
           "{\"runningIndex\":%d,\"runningActIndex\":%d}",
           static_cast<int>(runningIndex), static_cast<int>(runningActIndex));
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

bool routineWithinJointAngleLimits(const CustomActionRoutine& routine,
                                   const uint8_t jointMaxAngles[4]) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    const CustomActionCommand& command = routine.commands[index];
    if (command.type != CUSTOM_ACTION_JOINT_COMMAND) {
      continue;
    }
    const int maximumAngle = jointMaxAngles[command.target];
    if (command.angleDegrees < -maximumAngle ||
        command.angleDegrees > maximumAngle) {
      return false;
    }
  }
  return true;
}

void handleSaveCustomAction() {
  if (customSequenceIsRunning()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running action or Act before editing\"}");
    return;
  }

  CustomActionCollection actions;
  if (!getCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"custom actions unavailable\"}");
    return;
  }
  long index;
  const String rawIndex = wifiServer.arg("index");
  if (!parseActionIndex(rawIndex, -1, CUSTOM_ACTION_MAX_ACTIONS - 1, &index)) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  if ((index < 0 && actions.count >= CUSTOM_ACTION_MAX_ACTIONS) ||
      (index >= 0 && index >= actions.count)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action list is full or index is invalid\"}");
    return;
  }

  CustomActionDefinition definition = {};
  const String name = wifiServer.arg("name");
  if (name.length() == 0 || name.length() >= sizeof(definition.name)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action name must contain 1 to 24 characters\"}");
    return;
  }
  memcpy(definition.name, name.c_str(), name.length() + 1);

  long gesture;
  if (!parseActionIndex(wifiServer.arg("gesture"), -1, FRONT, &gesture) ||
      !parseActionRoutine(wifiServer.arg("enter"), &definition.enterRoutine) ||
      !parseActionRoutine(wifiServer.arg("loop"), &definition.loopRoutine) ||
      !parseActionRoutine(wifiServer.arg("exit"), &definition.exitRoutine)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"gesture or routine command is invalid\"}");
    return;
  }
  definition.gestureFace = static_cast<int8_t>(gesture);

  if (index >= 0 &&
      strcmp(actions.actions[index].name, definition.name) != 0 &&
      customActionIsUsedByAct(actions.actions[index].name)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"remove this action from its Acts before renaming it\"}");
    return;
  }

  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json", "{\"error\":\"settings unavailable\"}");
    return;
  }
  if (!routineWithinJointAngleLimits(definition.enterRoutine,
                                     settings.jointMaxAngles) ||
      !routineWithinJointAngleLimits(definition.loopRoutine,
                                     settings.jointMaxAngles) ||
      !routineWithinJointAngleLimits(definition.exitRoutine,
                                     settings.jointMaxAngles)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"a joint command exceeds its configured angle limit\"}");
    return;
  }

  if (index < 0) {
    actions.actions[actions.count++] = definition;
  } else {
    actions.actions[index] = definition;
  }
  if (!isValidCustomActionCollection(actions)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action name or double-tap face is already used\"}");
    return;
  }
  if (!saveCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"could not save custom action\"}");
    return;
  }
  if (customActionConfigChangedHandler != nullptr) {
    customActionConfigChangedHandler();
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleDeleteCustomAction() {
  if (customSequenceIsRunning()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running action or Act before editing\"}");
    return;
  }
  CustomActionCollection actions;
  long index;
  if (!getCustomActions(&actions) ||
      !parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACTION_MAX_ACTIONS - 1, &index) ||
      index >= actions.count) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  if (customActionIsUsedByAct(actions.actions[index].name)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"remove this action from its Acts before deleting it\"}");
    return;
  }
  for (uint8_t position = static_cast<uint8_t>(index);
       position + 1 < actions.count; ++position) {
    actions.actions[position] = actions.actions[position + 1];
  }
  --actions.count;
  actions.actions[actions.count] = {};
  if (!saveCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"could not delete custom action\"}");
    return;
  }
  if (customActionConfigChangedHandler != nullptr) {
    customActionConfigChangedHandler();
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleRunCustomAction() {
  long index;
  if (!parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACTION_MAX_ACTIONS - 1, &index)) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  if (customActionRunHandler == nullptr ||
      customActionStatusHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom actions are unavailable\"}");
    return;
  }
  const int8_t runningIndex = customActionStatusHandler();
  if (customActStatusHandler != nullptr &&
      customActStatusHandler() >= 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another Act is running\"}");
    return;
  }
  if (runningIndex >= 0 && runningIndex != index) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another custom action is running\"}");
    return;
  }
  if (runningIndex < 0 && !areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before running actions\"}");
    return;
  }
  if (!customActionRunHandler(static_cast<uint8_t>(index))) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"action could not be started\"}");
    return;
  }
  wifiServer.send(202, "application/json",
                  runningIndex == index
                      ? "{\"ok\":true,\"stopping\":true}"
                      : "{\"ok\":true,\"stopping\":false}");
}

void handleStopCustomAction() {
  if (customActionStopHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom action control is unavailable\"}");
    return;
  }
  const bool stopping = customActionStopHandler();
  wifiServer.send(stopping ? 202 : 200, "application/json",
                  stopping ? "{\"ok\":true,\"stopping\":true}"
                           : "{\"ok\":true,\"stopping\":false}");
}

bool customSequenceIsRunning() {
  return (customActionStatusHandler != nullptr &&
          customActionStatusHandler() >= 0) ||
         (customActStatusHandler != nullptr &&
          customActStatusHandler() >= 0);
}

bool customActionIsUsedByAct(const char* actionName) {
  CustomActCollection acts;
  if (!getCustomActs(&acts)) {
    return true;
  }
  for (uint8_t actIndex = 0; actIndex < acts.count; ++actIndex) {
    const CustomActDefinition& act = acts.acts[actIndex];
    for (uint8_t stepIndex = 0; stepIndex < act.stepCount; ++stepIndex) {
      if (strcmp(act.steps[stepIndex].actionName, actionName) == 0) {
        return true;
      }
    }
  }
  return false;
}

void handleGetActs() {
  CustomActCollection acts;
  if (!getCustomActs(&acts)) {
    wifiServer.send(500, "application/json", "{\"error\":\"Acts unavailable\"}");
    return;
  }
  String response;
  size_t capacity = 96;
  for (uint8_t index = 0; index < acts.count; ++index) {
    const CustomActDefinition& act = acts.acts[index];
    capacity += 80 + strlen(act.name) +
                act.stepCount * (100 + CUSTOM_ACT_NAME_CAPACITY);
  }
  if (!response.reserve(capacity)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to list Acts\"}");
    return;
  }
  response += F("{\"runningIndex\":");
  if (customActStatusHandler == nullptr) {
    response += F("-1");
  } else {
    response += String(static_cast<int>(customActStatusHandler()));
  }
  response += F(",\"runningActionIndex\":");
  if (customActionStatusHandler == nullptr) {
    response += F("-1");
  } else {
    response += String(static_cast<int>(customActionStatusHandler()));
  }
  response += F(",\"acts\":[");
  for (uint8_t index = 0; index < acts.count; ++index) {
    if (index != 0) {
      response += ',';
    }
    const CustomActDefinition& act = acts.acts[index];
    response += F("{\"name\":");
    appendJsonString(response, act.name);
    response += F(",\"steps\":[");
    for (uint8_t stepIndex = 0; stepIndex < act.stepCount; ++stepIndex) {
      if (stepIndex != 0) {
        response += ',';
      }
      const CustomActStep& step = act.steps[stepIndex];
      response += F("{\"actionName\":");
      appendJsonString(response, step.actionName);
      response += F(",\"loopCount\":");
      response += String(step.loopCount);
      response += F(",\"runEnter\":");
      response += step.runEnter != 0 ? F("true") : F("false");
      response += F(",\"runExit\":");
      response += step.runExit != 0 ? F("true") : F("false");
      response += '}';
    }
    response += F("]}");
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleGetActStatus() {
  const int8_t runningIndex =
      customActStatusHandler == nullptr ? -1 : customActStatusHandler();
  const int8_t runningActionIndex =
      customActionStatusHandler == nullptr ? -1
                                           : customActionStatusHandler();
  char response[64];
  snprintf(response, sizeof(response),
           "{\"runningIndex\":%d,\"runningActionIndex\":%d}",
           static_cast<int>(runningIndex),
           static_cast<int>(runningActionIndex));
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleSaveAct() {
  if (customSequenceIsRunning()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running action or Act before editing\"}");
    return;
  }

  struct ActSaveWorkspace {
    CustomActCollection acts;
    CustomActionCollection actions;
    CustomActDefinition definition;
  };
  std::unique_ptr<ActSaveWorkspace, decltype(&free)> workspace(
      static_cast<ActSaveWorkspace*>(malloc(sizeof(ActSaveWorkspace))), free);
  if (!workspace) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to save Act\"}");
    return;
  }
  memset(workspace.get(), 0, sizeof(*workspace));
  CustomActCollection& acts = workspace->acts;
  CustomActionCollection& actions = workspace->actions;
  CustomActDefinition& definition = workspace->definition;

  if (!getCustomActs(&acts) || !getCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"custom actions or Acts unavailable\"}");
    return;
  }
  long index;
  if (!parseActionIndex(wifiServer.arg("index"), -1,
                        CUSTOM_ACT_MAX_ACTS - 1, &index) ||
      (index < 0 && acts.count >= CUSTOM_ACT_MAX_ACTS) ||
      (index >= 0 && index >= acts.count)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"Act list is full or index is invalid\"}");
    return;
  }

  const String name = wifiServer.arg("name");
  if (name.length() == 0 || name.length() >= sizeof(definition.name)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"Act name must contain 1 to 24 characters\"}");
    return;
  }
  memcpy(definition.name, name.c_str(), name.length() + 1);
  if (!parseCustomActSteps(wifiServer.arg("steps"), actions, &definition)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"one or more Act steps are invalid\"}");
    return;
  }

  if (index >= 0 &&
      strcmp(acts.acts[index].name, definition.name) != 0 &&
      customActIsUsedInPlayground(acts.acts[index].name)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"change Playground bindings before renaming this Act\"}");
    return;
  }

  if (index < 0) {
    acts.acts[acts.count++] = definition;
  } else {
    acts.acts[index] = definition;
  }
  if (!isValidCustomActCollection(acts)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"Act names must be unique and each Act needs valid steps\"}");
    return;
  }
  if (!saveCustomActs(&acts)) {
    wifiServer.send(500, "application/json", "{\"error\":\"could not save Act\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleDeleteAct() {
  if (customSequenceIsRunning()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running action or Act before editing\"}");
    return;
  }
  CustomActCollection acts;
  long index;
  if (!getCustomActs(&acts) ||
      !parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACT_MAX_ACTS - 1, &index) ||
      index >= acts.count) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid Act index\"}");
    return;
  }
  if (customActIsUsedInPlayground(acts.acts[index].name)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"unassign this Act from the Playground before deleting it\"}");
    return;
  }
  for (uint8_t position = static_cast<uint8_t>(index);
       position + 1 < acts.count; ++position) {
    acts.acts[position] = acts.acts[position + 1];
  }
  --acts.count;
  acts.acts[acts.count] = {};
  if (!saveCustomActs(&acts)) {
    wifiServer.send(500, "application/json", "{\"error\":\"could not delete Act\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleRunAct() {
  long index;
  if (!parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACT_MAX_ACTS - 1, &index)) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid Act index\"}");
    return;
  }
  if (customActRunHandler == nullptr || customActStatusHandler == nullptr ||
      customActionStatusHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"Act control is unavailable\"}");
    return;
  }
  const int8_t runningActionIndex = customActionStatusHandler();
  const int8_t runningActIndex = customActStatusHandler();
  if (runningActionIndex >= 0 ||
      (runningActIndex >= 0 && runningActIndex != index)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another action or Act is running\"}");
    return;
  }
  if (runningActIndex < 0 && !areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before running Acts\"}");
    return;
  }
  if (!customActRunHandler(static_cast<uint8_t>(index))) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"Act could not be started\"}");
    return;
  }
  wifiServer.send(202, "application/json",
                  runningActIndex == index
                      ? "{\"ok\":true,\"stopping\":true}"
                      : "{\"ok\":true,\"stopping\":false}");
}

// Serve the small landing page. The larger pages below are stored in PROGMEM.
void handleLandingPage() {
  ChikoSettings settings;
  getChikoSettings(&settings);

  String page;
  page.reserve(5000);
  page += F("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">");
  page += F("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
  page += F("<meta name=\"theme-color\" content=\"#12243a\"><title>");
  page += settings.robotName;
  page += F("</title><style>:root{color-scheme:dark;font-family:system-ui,-apple-system,");
  page += F("BlinkMacSystemFont,\"Segoe UI\",sans-serif}*{box-sizing:border-box}");
  page += F("body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 50% 0%,");
  page += F("#1b3858 0,#0b1524 62%);color:#edf4ff;padding:22px 16px 38px}");
  page += F("main{width:min(100%,720px);margin:auto}.hero{text-align:center;padding:14px 0 22px}");
  page += F(".robot-icon{width:72px;height:72px;margin:0 auto 12px;display:grid;place-items:center;");
  page += F("border:1px solid #3c6686;border-radius:24px;background:linear-gradient(145deg,#21496a,#12243a);");
  page += F("box-shadow:0 12px 35px #0005;color:#8ed8ff}.robot-icon svg{width:44px;height:44px}");
  page += F("h1{font-size:clamp(2rem,8vw,3rem);letter-spacing:.02em;margin:0}");
  page += F(".subtitle{color:#aabbd0;margin:7px 0 0}.statusbar{display:grid;");
  page += F("grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:8px 0 22px}");
  page += F(".status{min-height:132px;padding:17px 14px;border:1px solid #2a4561;");
  page += F("border-radius:20px;background:#12243a;box-shadow:0 12px 32px #0003}");
  page += F(".metric{height:48px;display:flex;align-items:center;justify-content:center;gap:10px}");
  page += F(".metric strong{font-size:1.35rem;font-variant-numeric:tabular-nums}");
  page += F(".status-label{display:block;text-align:center;margin-top:9px;color:#aabbd0;font-size:.88rem}");
  page += F(".status-detail{display:block;text-align:center;margin-top:4px;color:#718aa5;font-size:.78rem}");
  page += F(".clock-icon{width:30px;height:30px;color:#8ed8ff}.battery-icon{width:38px;height:24px}");
  page += F(".wifi-icon{width:34px;height:30px;color:#8ed8ff}.wifi-wave{opacity:.2;transition:opacity .2s}");
  page += F(".wifi-wave.active{opacity:1}.wifi-dot{opacity:.2}.wifi-dot.active{opacity:1}");
  page += F(".battery-fill{transition:width .25s,fill .25s}.actions{display:grid;gap:12px}");
  page += F(".button{display:flex;align-items:center;justify-content:center;gap:11px;min-height:58px;");
  page += F("padding:14px 18px;border:1px solid #38516d;border-radius:17px;background:#1a2e47;");
  page += F("color:#edf4ff;font-size:1rem;font-weight:720;text-decoration:none;transition:transform .15s,background .15s}");
  page += F(".button:hover{background:#254361}.button:active{transform:scale(.985)}");
  page += F(".button.primary{border-color:#51c6f2;background:#51c6f2;color:#071827}");
  page += F(".button svg{width:22px;height:22px;flex:none}.network{text-align:center;color:#718aa5;");
  page += F("font-size:.82rem;margin:16px 0 0}.status-error{color:#ff9eaa}");
  page += F("@media(max-width:520px){body{padding:14px 12px 28px}.statusbar{gap:8px}");
  page += F(".status{min-height:116px;padding:14px 7px}.metric{gap:6px}.metric strong{font-size:1.12rem}");
  page += F(".status-label{font-size:.8rem}.status-detail{font-size:.72rem}}</style></head><body><main>");
  page += F("<header class=\"hero\"><div class=\"robot-icon\" aria-hidden=\"true\"><svg viewBox=\"0 0 48 48\" fill=\"none\">");
  page += F("<path d=\"M24 7v5M20 7h8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/>");
  page += F("<rect x=\"8\" y=\"13\" width=\"32\" height=\"27\" rx=\"8\" stroke=\"currentColor\" stroke-width=\"2.5\"/>");
  page += F("<path d=\"M4 23v8m40-8v8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/>");
  page += F("<circle cx=\"18\" cy=\"25\" r=\"2.5\" fill=\"currentColor\"/><circle cx=\"30\" cy=\"25\" r=\"2.5\" fill=\"currentColor\"/>");
  page += F("<path d=\"M18 33h12\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/></svg></div><h1>");
  page += settings.robotName;
  page += F("</h1><p class=\"subtitle\">Robot dashboard</p></header>");
  page += F("<section class=\"statusbar\" aria-label=\"Robot status\">");
  page += F("<article class=\"status\"><div class=\"metric\"><svg class=\"clock-icon\" viewBox=\"0 0 32 32\" fill=\"none\">");
  page += F("<circle cx=\"16\" cy=\"16\" r=\"12\" stroke=\"currentColor\" stroke-width=\"2\"/>");
  page += F("<path d=\"M16 8v8l5 3\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"/>");
  page += F("</svg><strong id=\"currentTime\">--:--</strong></div><small class=\"status-label\">Local time</small>");
  page += F("<small class=\"status-detail\" id=\"timeDetail\">Waiting for clock</small></article>");
  page += F("<article class=\"status\"><div class=\"metric\"><svg class=\"battery-icon\" viewBox=\"0 0 38 24\" fill=\"none\">");
  page += F("<rect x=\"1.5\" y=\"4.5\" width=\"30\" height=\"15\" rx=\"3\" stroke=\"#9db2c9\" stroke-width=\"2\"/>");
  page += F("<path d=\"M33 9v6\" stroke=\"#9db2c9\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<rect id=\"batteryFill\" class=\"battery-fill\" x=\"4\" y=\"7\" width=\"0\" height=\"10\" rx=\"1.5\" fill=\"#62e6a8\"/>");
  page += F("</svg><strong id=\"batteryValue\">--.- V</strong></div><small class=\"status-label\">Battery</small>");
  page += F("<small class=\"status-detail\" id=\"batteryDetail\">Checking charge</small></article>");
  page += F("<article class=\"status\"><div class=\"metric\"><svg id=\"wifiIcon\" class=\"wifi-icon\" viewBox=\"0 0 36 32\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path class=\"wifi-wave\" data-wave=\"1\" d=\"M7 12a16 16 0 0 1 22 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<path class=\"wifi-wave\" data-wave=\"2\" d=\"M11 17a10 10 0 0 1 14 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<path class=\"wifi-wave\" data-wave=\"3\" d=\"M15 22a4.5 4.5 0 0 1 6 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<circle class=\"wifi-dot\" cx=\"18\" cy=\"27\" r=\"2.5\" fill=\"currentColor\"/></svg>");
  page += F("<strong id=\"wifiValue\">--</strong></div><small class=\"status-label\">Wi-Fi</small>");
  page += F("<small class=\"status-detail\" id=\"wifiDetail\">Checking connection</small></article></section>");
  page += F("<nav class=\"actions\" aria-label=\"Robot controls\">");
  page += F("<a class=\"button primary\" href=\"/remote\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M12 3v18m0-18L7 8m5-5 5 5M3 12h18m-18 0 5-5m-5 5 5 5m13-5-5-5m5 5-5 5\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Playground</a>");
  page += F("<a class=\"button\" href=\"/actions\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M12 3v18M3 12h18M5.6 5.6l12.8 12.8m0-12.8L5.6 18.4\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>Actions</a>");
  page += F("<a class=\"button\" href=\"/acts\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M4 5h16M4 12h16M4 19h16\" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/>");
  page += F("<circle cx=\"7\" cy=\"5\" r=\"1.5\" fill=\"currentColor\"/><circle cx=\"7\" cy=\"12\" r=\"1.5\" fill=\"currentColor\"/>");
  page += F("<circle cx=\"7\" cy=\"19\" r=\"1.5\" fill=\"currentColor\"/></svg>Acts</a>");
  page += F("<a class=\"button\" href=\"/calibrate\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M14 6a5 5 0 0 0-6.5 6.5L3 17l4 4 4.5-4.5A5 5 0 0 0 18 10l-3 3-4-4 3-3Z\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Calibrate joints</a>");
  page += F("<a class=\"button\" href=\"/settings\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<circle cx=\"12\" cy=\"12\" r=\"3\" stroke=\"currentColor\" stroke-width=\"1.8\"/>");
  page += F("<path d=\"M19.14 12.94c.04-.31.06-.62.06-.94s-.02-.63-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.28 7.28 0 0 0-1.63-.94l-.36-2.54A.49.49 0 0 0 13.88 2h-3.76a.49.49 0 0 0-.49.42L9.27 4.96a7.28 7.28 0 0 0-1.63.94l-2.39-.96a.5.5 0 0 0-.61.22L2.72 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.05.3-.07.61-.07.94s.02.63.07.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.12.21.37.29.61.22l2.39-.96c.5.39 1.05.71 1.63.94l.36 2.54c.04.24.25.42.49.42h3.76c.24 0 .45-.18.49-.42l.36-2.54a7.28 7.28 0 0 0 1.63-.94l2.39.96c.24.09.49-.01.61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58Z\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Settings</a>");
  page += F("</nav><p class=\"network\" id=\"networkDetail\">Loading robot status...</p>");
  page += F("</main><script>");
  page += F("const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));");
  page += F("function updateBattery(s){const fill=document.getElementById('batteryFill');");
  page += F("const value=document.getElementById('batteryValue');const detail=document.getElementById('batteryDetail');");
  page += F("if(!s.batteryAvailable){value.textContent='--.- V';detail.textContent='Reading battery';fill.setAttribute('width','0');return;}");
  page += F("const v=Number(s.batteryVoltage);const level=clamp((v-3)/1.2,0,1);");
  page += F("const color=s.charging?'#51c6f2':v<s.batteryThreshold?'#ff647c':v<s.batteryThreshold+.15?'#ffc85a':'#62e6a8';");
  page += F("fill.setAttribute('width',String(24*level));fill.setAttribute('fill',color);");
  page += F("value.textContent=v.toFixed(2)+' V';detail.textContent=s.charging?'Charging':v<s.batteryThreshold?'Low battery':'Healthy';}");
  page += F("function updateWifi(s){const ap=s.wifiMode==='ap';const connected=s.wifiConnected;");
  page += F("const hasSignal=s.wifiSignalAvailable;");
  page += F("const rssi=Number(s.rssi);const strength=rssi>=-55?3:rssi>=-67?2:rssi>=-80?1:0;");
  page += F("document.querySelectorAll('[data-wave]').forEach(w=>{const n=Number(w.dataset.wave);");
  page += F("w.classList.toggle('active',hasSignal&&n>=4-strength);});");
  page += F("document.querySelector('.wifi-dot').classList.toggle('active',ap||hasSignal);");
  page += F("document.getElementById('wifiValue').textContent=hasSignal?rssi+' dBm':ap?'AP':'--';");
  page += F("document.getElementById('wifiDetail').textContent=ap?(hasSignal?'Client signal':'Access point ready'):connected?'Station signal':'Connecting';");
  page += F("document.getElementById('networkDetail').textContent=(ap?'Access point':s.wifiMode==='station'?'Station':'Wi-Fi offline')+' · '+s.ip+(ap?' · '+s.clients+' connected':'');}");
  page += F("async function refreshStatus(){try{const r=await fetch('/api/status',{cache:'no-store'});");
  page += F("const s=await r.json();if(!r.ok)throw new Error(s.error||('HTTP '+r.status));");
  page += F("document.getElementById('currentTime').textContent=s.timeValid?s.time:'--:--';");
  page += F("document.getElementById('timeDetail').textContent=s.timeValid?'Robot local time':'Waiting for time sync';");
  page += F("updateBattery(s);updateWifi(s);if(s.wifiMode==='ap')syncClientClock();");
  page += F("document.getElementById('networkDetail').classList.remove('status-error');");
  page += F("}catch(e){document.getElementById('networkDetail').textContent='Unable to refresh robot status';");
  page += F("document.getElementById('networkDetail').classList.add('status-error');}}");
  page += F("let lastClientClockSync=0;let clientClockSyncInProgress=false;");
  page += F("async function syncClientClock(){const now=Date.now();");
  page += F("if(clientClockSyncInProgress||now-lastClientClockSync<300000)return;");
  page += F("clientClockSyncInProgress=true;const local=new Date(now);");
  page += F("const standardOffset=Math.max(new Date(local.getFullYear(),0,1).getTimezoneOffset(),");
  page += F("new Date(local.getFullYear(),6,1).getTimezoneOffset());");
  page += F("const body=new URLSearchParams({epochMilliseconds:String(now),");
  page += F("timezoneOffsetMinutes:String(-standardOffset),");
  page += F("daylightOffsetMinutes:String(standardOffset-local.getTimezoneOffset())});");
  page += F("try{const r=await fetch('/api/time',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});");
  page += F("if(!r.ok)throw new Error('time sync rejected');lastClientClockSync=now;");
  page += F("document.getElementById('currentTime').textContent=local.toLocaleTimeString([],");
  page += F("{hour:'2-digit',minute:'2-digit',hour12:false});");
  page += F("document.getElementById('timeDetail').textContent='Synced from connected device';");
  page += F("}catch(e){document.getElementById('timeDetail').textContent='Client time sync failed';}");
  page += F("finally{clientClockSyncInProgress=false;}}");
  page += F("refreshStatus();setInterval(refreshStatus,10000);</script></body></html>");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "text/html; charset=utf-8", page);
}

void handleGetDashboardStatus() {
  ChikoSettings settings;
  BatteryStatus battery;
  getChikoSettings(&settings);
  getBatteryStatus(&battery);

  char timeText[6] = "--:--";
  bool timeValid = false;
  const time_t currentTime = time(nullptr);
  if (currentTime >= 1700000000) {
    struct tm timeInfo;
    if (localtime_r(&currentTime, &timeInfo) != nullptr &&
        strftime(timeText, sizeof(timeText), "%H:%M", &timeInfo) > 0) {
      timeValid = true;
    }
  }

  const wifi_mode_t mode = WiFi.getMode();
  const bool accessPointMode = (mode & WIFI_AP) != 0;
  const bool stationMode = (mode & WIFI_STA) != 0;
  const bool stationConnected =
      stationMode && WiFi.status() == WL_CONNECTED;
  bool wifiSignalAvailable = stationConnected;
  int rssi = stationConnected ? WiFi.RSSI() : -127;
  uint8_t connectedClients = 0;
  if (accessPointMode) {
    wifi_sta_list_t stations = {};
    if (esp_wifi_ap_get_sta_list(&stations) == ESP_OK) {
      connectedClients = static_cast<uint8_t>(stations.num);
      if (stations.num > 0) {
        int totalRssi = 0;
        for (int index = 0; index < stations.num; ++index) {
          totalRssi += stations.sta[index].rssi;
        }
        rssi = totalRssi / stations.num;
        wifiSignalAvailable = true;
      }
    } else {
      connectedClients = WiFi.softAPgetStationNum();
    }
  }
  const IPAddress ip =
      accessPointMode ? WiFi.softAPIP() : WiFi.localIP();

  String response;
  response.reserve(256);
  response += F("{\"time\":\"");
  response += timeText;
  response += F("\",\"timeValid\":");
  response += timeValid ? F("true") : F("false");
  response += F(",\"batteryAvailable\":");
  response += battery.available ? F("true") : F("false");
  response += F(",\"batteryVoltage\":");
  response += String(battery.voltage, 2);
  response += F(",\"batteryThreshold\":");
  response += String(settings.batteryMinVoltage, 2);
  response += F(",\"charging\":");
  response += battery.charging ? F("true") : F("false");
  response += F(",\"wifiMode\":\"");
  response += accessPointMode ? F("ap") : stationMode ? F("station") : F("offline");
  response += F("\",\"wifiConnected\":");
  response += stationConnected ? F("true") : F("false");
  response += F(",\"wifiSignalAvailable\":");
  response += wifiSignalAvailable ? F("true") : F("false");
  response += F(",\"rssi\":");
  response += String(rssi);
  response += F(",\"clients\":");
  response += String(connectedClients);
  response += F(",\"ip\":\"");
  response += ip.toString();
  response += F("\"}");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void sendCompressedPage(const uint8_t* page, size_t length) {
  wifiServer.sendHeader("Content-Encoding", "gzip");
  wifiServer.send_P(200, "text/html; charset=utf-8",
                    reinterpret_cast<PGM_P>(page), length);
}

void handleRemotePage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  sendCompressedPage(REMOTE_PAGE_GZIP, sizeof(REMOTE_PAGE_GZIP));
}

void handleCustomActionsPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  sendCompressedPage(CUSTOM_ACTIONS_PAGE_GZIP,
                    sizeof(CUSTOM_ACTIONS_PAGE_GZIP));
}

void handleActsPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  sendCompressedPage(ACTS_PAGE_GZIP, sizeof(ACTS_PAGE_GZIP));
}

void handleCalibrationPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  sendCompressedPage(CALIBRATION_PAGE_GZIP, sizeof(CALIBRATION_PAGE_GZIP));
}

void handleSettingsPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  sendCompressedPage(SETTINGS_PAGE_GZIP, sizeof(SETTINGS_PAGE_GZIP));
}

void handleGetSettings() {
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json", "{\"error\":\"settings unavailable\"}");
    return;
  }

  String response;
  response.reserve(280);
  response += F("{\"robotName\":");
  appendJsonString(response, settings.robotName);
  response += F(",\"stationSsid\":");
  appendJsonString(response, settings.stationSsid);
  response += F(",\"apOpen\":");
  response += settings.apPassword[0] == '\0' ? F("true") : F("false");
  response += F(",\"timezoneOffsetMinutes\":");
  response += String(settings.timezoneOffsetMinutes);
  response += F(",\"daylightOffsetMinutes\":");
  response += String(settings.daylightOffsetMinutes);
  response += F(",\"batteryMinVoltage\":");
  response += String(settings.batteryMinVoltage, 2);
  response += F(",\"maxJointSpeedDegreesPerSecond\":");
  response += String(settings.maxJointSpeedDegreesPerSecond);
  response += F(",\"jointMaxAngles\":[");
  for (uint8_t index = 0; index < sizeof(settings.jointMaxAngles); ++index) {
    if (index != 0) {
      response += ',';
    }
    response += String(settings.jointMaxAngles[index]);
  }
  response += F("],\"wifiBootMode\":");
  response += String(settings.wifiBootMode);
  response += F(",\"captivePortalEnabled\":");
  response += settings.captivePortalEnabled ? F("true") : F("false");
  response += F(",\"powerButtonStopEnabled\":");
  response += settings.powerButtonStopEnabled ? F("true") : F("false");
  response += F(",\"powerButtonSleepEnabled\":");
  response += settings.powerButtonSleepEnabled ? F("true") : F("false");
  response += F(",\"powerButtonHoldSeconds\":");
  response += String(settings.powerButtonHoldSeconds);
  response += F("}");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

bool copySettingString(const String& source, char* destination,
                       size_t destinationSize, bool allowEmpty) {
  const size_t length = source.length();
  if (length >= destinationSize || (!allowEmpty && length == 0)) {
    return false;
  }
  for (size_t index = 0; index < length; ++index) {
    if (source.charAt(index) == '\0') {
      return false;
    }
  }
  memcpy(destination, source.c_str(), length);
  destination[length] = '\0';
  return true;
}

bool parseSettingInteger(const String& source, long* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  const long parsed = strtol(text, &end, 10);
  if (end == text || *end != '\0') {
    return false;
  }
  *value = parsed;
  return true;
}

bool parseEpochMilliseconds(const String& source, uint64_t* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  errno = 0;
  const unsigned long long parsed = strtoull(text, &end, 10);
  if (end == text || *end != '\0' || errno == ERANGE ||
      parsed < 1577836800000ULL || parsed > 4102444800000ULL) {
    return false;
  }
  *value = static_cast<uint64_t>(parsed);
  return true;
}

bool parseSettingFloat(const String& source, float* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  const float parsed = strtof(text, &end);
  if (end == text || *end != '\0' || !isfinite(parsed)) {
    return false;
  }
  *value = parsed;
  return true;
}

void handleClientTimeSync() {
  if ((WiFi.getMode() & WIFI_AP) == 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"client time is only accepted in access point mode\"}");
    return;
  }

  uint64_t epochMilliseconds;
  long timezoneOffsetMinutes;
  long daylightOffsetMinutes;
  if (!parseEpochMilliseconds(wifiServer.arg("epochMilliseconds"),
                              &epochMilliseconds) ||
      !parseSettingInteger(wifiServer.arg("timezoneOffsetMinutes"),
                           &timezoneOffsetMinutes) ||
      !parseSettingInteger(wifiServer.arg("daylightOffsetMinutes"),
                           &daylightOffsetMinutes) ||
      timezoneOffsetMinutes < -720 || timezoneOffsetMinutes > 840 ||
      daylightOffsetMinutes < -120 || daylightOffsetMinutes > 120) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid client time or timezone\"}");
    return;
  }

  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"settings unavailable\"}");
    return;
  }
  const int16_t timezoneOffset =
      static_cast<int16_t>(timezoneOffsetMinutes);
  const int16_t daylightOffset =
      static_cast<int16_t>(daylightOffsetMinutes);
  if (settings.timezoneOffsetMinutes != timezoneOffset ||
      settings.daylightOffsetMinutes != daylightOffset) {
    settings.timezoneOffsetMinutes = timezoneOffset;
    settings.daylightOffsetMinutes = daylightOffset;
    if (!saveChikoSettings(&settings)) {
      wifiServer.send(500, "application/json",
                      "{\"error\":\"failed to save timezone settings\"}");
      return;
    }
  }

  if (!setSystemTimeFromClient(epochMilliseconds)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to set system time\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleSaveSettings() {
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json", "{\"error\":\"settings unavailable\"}");
    return;
  }

  const String robotName = wifiServer.arg("robotName");
  const String apPassword = wifiServer.arg("apPassword");
  const String clearApPassword = wifiServer.arg("clearApPassword");
  const String stationSsid = wifiServer.arg("stationSsid");
  const String stationPassword = wifiServer.arg("stationPassword");
  const String clearStationPassword = wifiServer.arg("clearStationPassword");
  if (!copySettingString(robotName, settings.robotName,
                         sizeof(settings.robotName), false) ||
      !copySettingString(stationSsid, settings.stationSsid,
                         sizeof(settings.stationSsid), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"robot name or station network name is invalid\"}");
    return;
  }
  if (clearApPassword == "1") {
    if (apPassword.length() > 0) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"choose either an access point password or an open network\"}");
      return;
    }
    settings.apPassword[0] = '\0';
  } else if (apPassword.length() > 0 &&
             !copySettingString(apPassword, settings.apPassword,
                                sizeof(settings.apPassword), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"access point password must be 8 to 63 characters\"}");
    return;
  }
  if (clearStationPassword == "1") {
    if (stationPassword.length() > 0) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"choose either a new or cleared station password\"}");
      return;
    }
    settings.stationPassword[0] = '\0';
  } else if (stationPassword.length() > 0 &&
             !copySettingString(stationPassword, settings.stationPassword,
                                sizeof(settings.stationPassword), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"station password is too long\"}");
    return;
  }

  long timezoneOffsetMinutes;
  long daylightOffsetMinutes;
  long maxJointSpeedDegreesPerSecond;
  long jointMaxAngles[4];
  long wifiBootMode;
  long captivePortalEnabled;
  long powerButtonStopEnabled;
  long powerButtonSleepEnabled;
  long powerButtonHoldSeconds;
  float batteryMinVoltage;
  if (!parseSettingInteger(wifiServer.arg("timezoneOffsetMinutes"),
                           &timezoneOffsetMinutes) ||
      !parseSettingInteger(wifiServer.arg("daylightOffsetMinutes"),
                           &daylightOffsetMinutes) ||
      !parseSettingFloat(wifiServer.arg("batteryMinVoltage"),
                         &batteryMinVoltage) ||
      !parseSettingInteger(
          wifiServer.arg("maxJointSpeedDegreesPerSecond"),
          &maxJointSpeedDegreesPerSecond) ||
      !parseSettingInteger(wifiServer.arg("wifiBootMode"), &wifiBootMode) ||
      !parseSettingInteger(wifiServer.arg("captivePortalEnabled"),
                           &captivePortalEnabled) ||
      !parseSettingInteger(wifiServer.arg("powerButtonStopEnabled"),
                           &powerButtonStopEnabled) ||
      !parseSettingInteger(wifiServer.arg("powerButtonSleepEnabled"),
                           &powerButtonSleepEnabled) ||
      !parseSettingInteger(wifiServer.arg("powerButtonHoldSeconds"),
                           &powerButtonHoldSeconds) ||
      timezoneOffsetMinutes < -720 || timezoneOffsetMinutes > 840 ||
      daylightOffsetMinutes < -120 || daylightOffsetMinutes > 120 ||
      maxJointSpeedDegreesPerSecond <
          MIN_JOINT_SPEED_DEGREES_PER_SECOND ||
      maxJointSpeedDegreesPerSecond >
          MAX_JOINT_SPEED_DEGREES_PER_SECOND ||
      wifiBootMode < CHIKO_WIFI_BOOT_STATION ||
      wifiBootMode > CHIKO_WIFI_BOOT_ACCESS_POINT ||
      captivePortalEnabled < 0 || captivePortalEnabled > 1 ||
      powerButtonStopEnabled < 0 || powerButtonStopEnabled > 1 ||
      powerButtonSleepEnabled < 0 || powerButtonSleepEnabled > 1 ||
      powerButtonHoldSeconds < 1 || powerButtonHoldSeconds > 30) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"one or more settings are invalid\"}");
    return;
  }
  const char* jointAngleFields[] = {"leftFootMaxAngle", "rightFootMaxAngle",
                                    "leftLegMaxAngle", "rightLegMaxAngle"};
  for (uint8_t index = 0; index < 4; ++index) {
    if (!parseSettingInteger(wifiServer.arg(jointAngleFields[index]),
                             &jointMaxAngles[index]) ||
        jointMaxAngles[index] < 0 || jointMaxAngles[index] > 90) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"joint angle limits must be 0 to 90 degrees\"}");
      return;
    }
  }
  settings.timezoneOffsetMinutes =
      static_cast<int16_t>(timezoneOffsetMinutes);
  settings.daylightOffsetMinutes =
      static_cast<int16_t>(daylightOffsetMinutes);
  settings.batteryMinVoltage = batteryMinVoltage;
  settings.maxJointSpeedDegreesPerSecond =
      static_cast<uint16_t>(maxJointSpeedDegreesPerSecond);
  for (uint8_t index = 0; index < 4; ++index) {
    settings.jointMaxAngles[index] =
        static_cast<uint8_t>(jointMaxAngles[index]);
  }
  settings.wifiBootMode = static_cast<uint8_t>(wifiBootMode);
  settings.captivePortalEnabled =
      static_cast<uint8_t>(captivePortalEnabled);
  settings.powerButtonStopEnabled =
      static_cast<uint8_t>(powerButtonStopEnabled);
  settings.powerButtonSleepEnabled =
      static_cast<uint8_t>(powerButtonSleepEnabled);
  settings.powerButtonHoldSeconds =
      static_cast<uint8_t>(powerButtonHoldSeconds);

  if (!saveChikoSettings(&settings)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"settings are invalid or could not be saved\"}");
    return;
  }

  applyJointMotionLimits(settings.maxJointSpeedDegreesPerSecond,
                         settings.jointMaxAngles);
  wifiServer.send(200, "application/json", "{\"ok\":true}");
  applySystemClockSettings();
  requestWifiSettingsApply();
  notifySystemClockSettingsChanged();
}

void handleGetPlaygroundButtons() {
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  if (!loadPlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"Playground button settings unavailable\"}");
    return;
  }

  String response;
  if (!response.reserve(512)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to load Playground buttons\"}");
    return;
  }
  response += F("{\"buttons\":[");
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    if (index != 0) {
      response += ',';
    }
    response += F("{\"label\":");
    appendJsonString(response, buttons[index].label);
    response += F(",\"type\":");
    response += String(buttons[index].type);
    response += F(",\"actionName\":");
    appendJsonString(response,
                     buttons[index].type == PLAYGROUND_BUTTON_ACTION
                         ? buttons[index].actionName
                         : "");
    response += F(",\"actName\":");
    appendJsonString(response,
                     buttons[index].type == PLAYGROUND_BUTTON_ACT
                         ? buttons[index].actionName
                         : "");
    response += F(",\"eyeTarget\":");
    response += String(buttons[index].eyeTarget);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

bool customActionExists(const CustomActionCollection& actions,
                        const char* name, uint8_t* index) {
  for (uint8_t actionIndex = 0; actionIndex < actions.count; ++actionIndex) {
    if (strcmp(actions.actions[actionIndex].name, name) == 0) {
      *index = actionIndex;
      return true;
    }
  }
  return false;
}

bool customActExists(const CustomActCollection& acts,
                     const char* name, uint8_t* index) {
  for (uint8_t actIndex = 0; actIndex < acts.count; ++actIndex) {
    if (strcmp(acts.acts[actIndex].name, name) == 0) {
      *index = actIndex;
      return true;
    }
  }
  return false;
}

void handleGetDirectionPadBindings() {
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
  if (!loadDirectionPadBindings(bindings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"direction pad settings unavailable\"}");
    return;
  }

  String response;
  if (!response.reserve(384)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to load direction pad\"}");
    return;
  }
  response += F("{\"bindings\":[");
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    if (index != 0) {
      response += ',';
    }
    response += F("{\"type\":");
    response += String(bindings[index].type);
    response += F(",\"actionName\":");
    appendJsonString(response, bindings[index].actionName);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleSaveDirectionPadBindings() {
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
  CustomActionCollection actions = {};
  CustomActCollection acts = {};
  bool actionsLoaded = false;
  bool actsLoaded = false;
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    char fieldName[20];
    snprintf(fieldName, sizeof(fieldName), "type%u", index);
    const String typeSource = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "actionName%u", index);
    const String actionName = wifiServer.arg(fieldName);
    long type;
    if (!parseSettingInteger(typeSource, &type) ||
        type < DIRECTION_PAD_UNASSIGNED || type > DIRECTION_PAD_ACT) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"direction pad setting is invalid\"}");
      return;
    }
    bindings[index].type = static_cast<uint8_t>(type);
    if (type == DIRECTION_PAD_ACTION || type == DIRECTION_PAD_ACT) {
      if (!copySettingString(actionName, bindings[index].actionName,
                             sizeof(bindings[index].actionName), false)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"choose a saved item for each linked direction\"}");
        return;
      }
      if (type == DIRECTION_PAD_ACTION) {
        if (!actionsLoaded) {
          if (!getCustomActions(&actions)) {
            wifiServer.send(503, "application/json",
                            "{\"error\":\"custom actions are unavailable\"}");
            return;
          }
          actionsLoaded = true;
        }
        uint8_t actionIndex = 0;
        if (!customActionExists(actions, bindings[index].actionName,
                                &actionIndex)) {
          wifiServer.send(400, "application/json",
                          "{\"error\":\"a selected custom action no longer exists\"}");
          return;
        }
      } else {
        if (!actsLoaded) {
          if (!getCustomActs(&acts)) {
            wifiServer.send(503, "application/json",
                            "{\"error\":\"Acts are unavailable\"}");
            return;
          }
          actsLoaded = true;
        }
        uint8_t actIndex = 0;
        if (!customActExists(acts, bindings[index].actionName, &actIndex)) {
          wifiServer.send(400, "application/json",
                          "{\"error\":\"a selected Act no longer exists\"}");
          return;
        }
      }
    }
  }
  if (!isValidDirectionPadBindings(bindings)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"direction pad bindings are invalid\"}");
    return;
  }
  if (!saveDirectionPadBindings(bindings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to save direction pad settings\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleSavePlaygroundButtons() {
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  CustomActionCollection actions = {};
  CustomActCollection acts = {};
  bool actionsLoaded = false;
  bool actsLoaded = false;
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    char fieldName[20];
    snprintf(fieldName, sizeof(fieldName), "label%u", index);
    const String label = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "type%u", index);
    const String typeSource = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "actionName%u", index);
    const String actionName = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "eyeTarget%u", index);
    const String eyeTargetSource = wifiServer.arg(fieldName);
    long type;
    long eyeTarget;
    if (!copySettingString(label, buttons[index].label,
                           sizeof(buttons[index].label), false) ||
        !parseSettingInteger(typeSource, &type) ||
        !parseSettingInteger(eyeTargetSource, &eyeTarget) ||
        type < PLAYGROUND_BUTTON_DISABLED || type > PLAYGROUND_BUTTON_ACT ||
        eyeTarget < LOOK_STRAIGHT || eyeTarget > CUSTOM_ACTION_EYE_BLINK) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"custom button settings are invalid\"}");
      return;
    }
    buttons[index].type = static_cast<uint8_t>(type);
    buttons[index].eyeTarget = static_cast<uint8_t>(eyeTarget);
    if (type == PLAYGROUND_BUTTON_ACTION ||
        type == PLAYGROUND_BUTTON_ACT) {
      if (!copySettingString(actionName, buttons[index].actionName,
                             sizeof(buttons[index].actionName), false)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"choose a saved item for each button\"}");
        return;
      }
      if (type == PLAYGROUND_BUTTON_ACTION) {
        if (!actionsLoaded) {
          if (!getCustomActions(&actions)) {
            wifiServer.send(503, "application/json",
                            "{\"error\":\"custom actions are unavailable\"}");
            return;
          }
          actionsLoaded = true;
        }
        uint8_t actionIndex = 0;
        if (!customActionExists(actions, buttons[index].actionName,
                                &actionIndex)) {
          wifiServer.send(400, "application/json",
                          "{\"error\":\"a selected custom action no longer exists\"}");
          return;
        }
      } else {
        if (!actsLoaded) {
          if (!getCustomActs(&acts)) {
            wifiServer.send(503, "application/json",
                            "{\"error\":\"Acts are unavailable\"}");
            return;
          }
          actsLoaded = true;
        }
        uint8_t actIndex = 0;
        if (!customActExists(acts, buttons[index].actionName, &actIndex)) {
          wifiServer.send(400, "application/json",
                          "{\"error\":\"a selected Act no longer exists\"}");
          return;
        }
      }
    }
  }
  if (!isValidPlaygroundButtons(buttons)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"custom button labels or targets are invalid\"}");
    return;
  }
  if (!savePlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to save custom button settings\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleRunPlaygroundButton() {
  long index;
  if (!parseSettingInteger(wifiServer.arg("index"), &index) || index < 0 ||
      index >= PLAYGROUND_BUTTON_COUNT) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid custom button index\"}");
    return;
  }
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  if (!loadPlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"Playground button settings unavailable\"}");
    return;
  }
  const PlaygroundButton& button = buttons[index];
  if (button.type == PLAYGROUND_BUTTON_DISABLED) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"custom button is disabled\"}");
    return;
  }
  if (button.type == PLAYGROUND_BUTTON_EYES) {
    if (customEyeHandler == nullptr) {
      wifiServer.send(503, "application/json",
                      "{\"error\":\"eye control is unavailable\"}");
      return;
    }
    if (!customEyeHandler(button.eyeTarget)) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"eye command was rejected\"}");
      return;
    }
    wifiServer.send(202, "application/json",
                    "{\"ok\":true,\"type\":\"eyes\"}");
    return;
  }

  if (button.type == PLAYGROUND_BUTTON_ACT) {
    CustomActCollection acts = {};
    if (!getCustomActs(&acts)) {
      wifiServer.send(503, "application/json",
                      "{\"error\":\"Acts are unavailable\"}");
      return;
    }
    uint8_t actIndex = 0;
    if (!customActExists(acts, button.actionName, &actIndex)) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"linked Act no longer exists\"}");
      return;
    }
    if (customActRunHandler == nullptr || customActStatusHandler == nullptr ||
        customActionStatusHandler == nullptr) {
      wifiServer.send(503, "application/json",
                      "{\"error\":\"Act control is unavailable\"}");
      return;
    }
    const int8_t runningActIndex = customActStatusHandler();
    const int8_t runningActionIndex = customActionStatusHandler();
    if (runningActionIndex >= 0 ||
        (runningActIndex >= 0 && runningActIndex != actIndex)) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"another action or Act is running\"}");
      return;
    }
    if (runningActIndex < 0 && !areJointsActive()) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"enable joints before running Acts\"}");
      return;
    }
    if (!customActRunHandler(actIndex)) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"Act could not be started\"}");
      return;
    }
    wifiServer.send(202, "application/json",
                    runningActIndex == actIndex
                        ? "{\"ok\":true,\"type\":\"act\",\"stopping\":true}"
                        : "{\"ok\":true,\"type\":\"act\",\"stopping\":false}");
    return;
  }

  CustomActionCollection actions = {};
  if (!getCustomActions(&actions)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom actions are unavailable\"}");
    return;
  }
  uint8_t actionIndex = 0;
  if (!customActionExists(actions, button.actionName, &actionIndex)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"linked custom action no longer exists\"}");
    return;
  }
  if (!areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before running actions\"}");
    return;
  }
  if (customActionRunHandler == nullptr ||
      customActionStatusHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom action control is unavailable\"}");
    return;
  }
  const int8_t runningIndex = customActionStatusHandler();
  if (customActStatusHandler != nullptr &&
      customActStatusHandler() >= 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another Act is running\"}");
    return;
  }
  if (runningIndex >= 0 && runningIndex != actionIndex) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another custom action is running\"}");
    return;
  }
  if (!customActionRunHandler(actionIndex)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"action could not be started\"}");
    return;
  }
  wifiServer.send(202, "application/json",
                  runningIndex == actionIndex
                      ? "{\"ok\":true,\"type\":\"action\",\"stopping\":true}"
                      : "{\"ok\":true,\"type\":\"action\",\"stopping\":false}");
}

void handleRemoteCommand() {
  const String direction = wifiServer.arg("direction");
  if (direction != "forward" && direction != "backward" &&
      direction != "left" && direction != "right" && direction != "stop") {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid direction\"}");
    return;
  }
  if (!areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before sending movement commands\"}");
    return;
  }
  if (remoteControlHandler == nullptr) {
    wifiServer.send(503, "application/json", "{\"error\":\"remote control unavailable\"}");
    return;
  }
  if (!remoteControlHandler(direction.c_str())) {
    wifiServer.send(409, "application/json", "{\"error\":\"command rejected\"}");
    return;
  }
  wifiServer.send(202, "application/json", "{\"ok\":true,\"queued\":true}");
}

void handleGetJointPowerStatus() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json",
                  areJointsActive() ? "{\"enabled\":true}"
                                    : "{\"enabled\":false}");
}

void handleSetJointPower() {
  const String enabledArgument = wifiServer.arg("enabled");
  if (enabledArgument != "0" && enabledArgument != "1") {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"enabled must be 0 or 1\"}");
    return;
  }
  if (jointPowerHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"joint power control unavailable\"}");
    return;
  }
  const bool enabled = enabledArgument == "1";
  if (!jointPowerHandler(enabled)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop robot movement and wait for joints before changing power\"}");
    return;
  }
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json",
                  enabled ? "{\"ok\":true,\"enabled\":true}"
                          : "{\"ok\":true,\"enabled\":false}");
}

// Return the live offsets; the page uses this after loading or a failed request.
void handleGetOffsets() {
  char response[96];
  snprintf(response, sizeof(response),
           "{\"left-foot\":%.1f,\"left-leg\":%.1f,"
           "\"right-foot\":%.1f,\"right-leg\":%.1f}",
           getJointOffset(LEFTFOOT), getJointOffset(LEFTLEG),
           getJointOffset(RIGHTFOOT), getJointOffset(RIGHTLEG));
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

// The web UI offers only these relative adjustments.
bool isAllowedOffsetStep(long step) {
  switch (step) {
  case -10:
  case -5:
  case -2:
  case -1:
  case 1:
  case 2:
  case 5:
  case 10:
    return true;
  default:
    return false;
  }
}

// Report whether a background flash save is pending or has failed.
void handleGetOffsetSaveStatus() {
  uint8_t pending = 0;
  bool failed;
  portENTER_CRITICAL(&offsetSaveStatusMux);
  pending = offsetSaveInProgress ? 1 : 0;
  for (uint8_t index = 0; index < JOINT_OFFSET_COUNT; ++index) {
    if (pendingOffsetDirty[index]) {
      pending = 1;
      break;
    }
  }
  failed = offsetSaveFailed;
  portEXIT_CRITICAL(&offsetSaveStatusMux);

  char response[48];
  snprintf(response, sizeof(response), "{\"pending\":%u,\"failed\":%s}",
           static_cast<unsigned>(pending), failed ? "true" : "false");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

// Apply the servo change and reply first; persist it afterward on the worker task.
void handleSetOffset() {
  const uint32_t requestStartedAt = millis();
  wifiServer.sendHeader("Cache-Control", "no-store");
  SelectedJoint joint = NONE_SELECTED;
  const String jointName = wifiServer.arg("joint");
  const String rawStep = wifiServer.arg("step");
  const char* stepText = rawStep.c_str();
  char* parseEnd = nullptr;
  const long step = strtol(stepText, &parseEnd, 10);
  const bool validRequest = parseJoint(jointName, &joint) &&
                            parseEnd != stepText && *parseEnd == '\0' &&
                            isAllowedOffsetStep(step);
  const uint32_t validatedAt = millis();

  if (!validRequest) {
    chikoLog(LOG_TAG, "Rejected offset request: joint=%s step=%s",
             jointName.c_str(), rawStep.c_str());
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid joint or step\"}");
    return;
  }
  if (calibrationReadyHandler == nullptr) {
    chikoLog(LOG_TAG, "Offset request rejected: calibration handler is not configured.");
    wifiServer.send(503, "application/json", "{\"error\":\"calibration unavailable\"}");
    return;
  }
  const bool calibrationReady = calibrationReadyHandler();
  const uint32_t readinessCheckedAt = millis();
  if (!calibrationReady) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop walking or dancing before calibrating\"}");
    return;
  }
  const float currentOffset = getJointOffset(joint);
  const uint32_t offsetReadAt = millis();
  if (!isfinite(currentOffset)) {
    chikoLog(LOG_TAG, "Offset for %s is not finite.", jointName.c_str());
    wifiServer.send(500, "application/json",
                    "{\"error\":\"current joint offset is invalid\"}");
    return;
  }
  const float value = fmaxf(-45.0f, fminf(45.0f, currentOffset + step));
  const uint32_t offsetCalculatedAt = millis();
  if (!applyJointOffset(joint, value)) {
    chikoLog(LOG_TAG, "Failed to apply offset for joint %s.", jointName.c_str());
    wifiServer.send(500, "application/json", "{\"error\":\"failed to apply joint offset\"}");
    return;
  }
  const uint32_t appliedAt = millis();

  // Reply before starting the potentially slow NVS write.
  char response[48];
  snprintf(response, sizeof(response), "{\"ok\":true,\"value\":%.1f}", value);
  const uint32_t responseWriteStartedAt = millis();
  wifiServer.send(202, "application/json", response);
  const uint32_t responseWriteFinishedAt = millis();

  // The HTTP task records the latest value; the worker coalesces and persists it.
  if (!scheduleOffsetSave(joint, value)) {
    chikoLog(LOG_TAG, "Failed to schedule offset save for joint %s.", jointName.c_str());
    portENTER_CRITICAL(&offsetSaveStatusMux);
    offsetSaveFailed = true;
    portEXIT_CRITICAL(&offsetSaveStatusMux);
    return;
  }
  chikoLog(LOG_TAG,
           "Offset timings ms: parse+validate=%lu, calibration guard=%lu, "
           "offset calculation=%lu, servo write=%lu, HTTP response write=%lu, "
           "save schedule=%lu, total=%lu.",
           static_cast<unsigned long>(validatedAt - requestStartedAt),
           static_cast<unsigned long>(readinessCheckedAt - validatedAt),
           static_cast<unsigned long>(offsetCalculatedAt - offsetReadAt),
           static_cast<unsigned long>(appliedAt - offsetCalculatedAt),
           static_cast<unsigned long>(responseWriteFinishedAt -
                                     responseWriteStartedAt),
           static_cast<unsigned long>(millis() - responseWriteFinishedAt),
           static_cast<unsigned long>(millis() - requestStartedAt));
}

// API misses return JSON errors; browser page misses go back to the home page.
void handleUnknownPage() {
  if (wifiServer.uri().startsWith("/api/")) {
    wifiServer.send(404, "application/json", "{\"error\":\"not found\"}");
    return;
  }
  if (WiFi.getMode() == WIFI_AP) {
    ChikoSettings settings;
    if (!getChikoSettings(&settings) || !settings.captivePortalEnabled) {
      wifiServer.send(404, "text/plain", "not found");
      return;
    }
  }
  wifiServer.sendHeader("Location", "/", true);
  wifiServer.send(302, "text/plain", "");
}

void serviceCaptivePortalDns() {
  ChikoSettings settings;
  const bool captivePortalEnabled =
      getChikoSettings(&settings) && settings.captivePortalEnabled != 0;
  if (WiFi.getMode() != WIFI_AP || !captivePortalEnabled) {
    if (captiveDnsStarted) {
      captiveDnsServer.stop();
      captiveDnsStarted = false;
    }
    lastCaptiveDnsStartAttempt = 0;
    return;
  }

  if (!captiveDnsStarted &&
      (lastCaptiveDnsStartAttempt == 0 ||
       millis() - lastCaptiveDnsStartAttempt >=
           CAPTIVE_DNS_RETRY_INTERVAL_MS)) {
    lastCaptiveDnsStartAttempt = millis();
    const IPAddress apAddress = WiFi.softAPIP();
    if (apAddress[0] != 0) {
      captiveDnsStarted =
          captiveDnsServer.start(53, "*", apAddress);
      if (!captiveDnsStarted) {
        chikoLog(LOG_TAG, "Failed to start captive portal DNS.");
      }
    }
  }

  if (captiveDnsStarted) {
    captiveDnsServer.processNextRequest();
  }
}

void WifiLandingPageServerTask(void*) {
  // WebServer is synchronous; handlers must stay short to keep the page responsive.
  while (true) {
    wifiServer.handleClient();
    serviceCaptivePortalDns();
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

}  // namespace

void setWifiRobotControlHandlers(WifiRemoteControlHandler remoteHandler,
                                 WifiCalibrationReadyHandler calibrationHandler) {
  remoteControlHandler = remoteHandler;
  calibrationReadyHandler = calibrationHandler;
}

void setWifiJointPowerHandler(WifiJointPowerHandler powerHandler) {
  jointPowerHandler = powerHandler;
}

void setWifiCustomActionHandlers(
    WifiCustomActionRunHandler runHandler,
    WifiCustomActionStopHandler stopHandler,
    WifiCustomActionStatusHandler statusHandler,
    WifiCustomActionConfigChangedHandler configChangedHandler) {
  customActionRunHandler = runHandler;
  customActionStopHandler = stopHandler;
  customActionStatusHandler = statusHandler;
  customActionConfigChangedHandler = configChangedHandler;
}

void setWifiCustomActHandlers(WifiCustomActRunHandler runHandler,
                              WifiCustomActStatusHandler statusHandler) {
  customActRunHandler = runHandler;
  customActStatusHandler = statusHandler;
}

void setWifiCustomEyeHandler(WifiCustomEyeHandler eyeHandler) {
  customEyeHandler = eyeHandler;
}

bool startWifiLandingPageServer() {
  if (wifiServerTaskHandle != nullptr) {
    return true;
  }
  if (!startOffsetSaveWorker()) {
    return false;
  }

  // Start persistence separately, then register routes once before serving clients.
  if (!wifiServerConfigured) {
    wifiServer.on("/", HTTP_GET, handleLandingPage);
    wifiServer.on("/remote", HTTP_GET, handleRemotePage);
    wifiServer.on("/actions", HTTP_GET, handleCustomActionsPage);
    wifiServer.on("/acts", HTTP_GET, handleActsPage);
    wifiServer.on("/calibrate", HTTP_GET, handleCalibrationPage);
    wifiServer.on("/settings", HTTP_GET, handleSettingsPage);
    wifiServer.on("/api/status", HTTP_GET, handleGetDashboardStatus);
    wifiServer.on("/api/time", HTTP_POST, handleClientTimeSync);
    wifiServer.on("/api/remote", HTTP_POST, handleRemoteCommand);
    wifiServer.on("/api/joints/status", HTTP_GET, handleGetJointPowerStatus);
    wifiServer.on("/api/joints/power", HTTP_POST, handleSetJointPower);
    wifiServer.on("/api/actions", HTTP_GET, handleGetCustomActions);
    wifiServer.on("/api/actions/status", HTTP_GET, handleGetCustomActionStatus);
    wifiServer.on("/api/actions", HTTP_POST, handleSaveCustomAction);
    wifiServer.on("/api/actions/delete", HTTP_POST, handleDeleteCustomAction);
    wifiServer.on("/api/actions/run", HTTP_POST, handleRunCustomAction);
    wifiServer.on("/api/actions/stop", HTTP_POST, handleStopCustomAction);
    wifiServer.on("/api/acts", HTTP_GET, handleGetActs);
    wifiServer.on("/api/acts", HTTP_POST, handleSaveAct);
    wifiServer.on("/api/acts/status", HTTP_GET, handleGetActStatus);
    wifiServer.on("/api/acts/delete", HTTP_POST, handleDeleteAct);
    wifiServer.on("/api/acts/run", HTTP_POST, handleRunAct);
    wifiServer.on("/api/playground/dpad", HTTP_GET,
                  handleGetDirectionPadBindings);
    wifiServer.on("/api/playground/dpad", HTTP_POST,
                  handleSaveDirectionPadBindings);
    wifiServer.on("/api/playground/buttons", HTTP_GET,
                  handleGetPlaygroundButtons);
    wifiServer.on("/api/playground/buttons", HTTP_POST,
                  handleSavePlaygroundButtons);
    wifiServer.on("/api/playground/buttons/run", HTTP_POST,
                  handleRunPlaygroundButton);
    wifiServer.on("/api/settings", HTTP_GET, handleGetSettings);
    wifiServer.on("/api/settings", HTTP_POST, handleSaveSettings);
    wifiServer.on("/api/offsets", HTTP_GET, handleGetOffsets);
    wifiServer.on("/api/offset", HTTP_POST, handleSetOffset);
    wifiServer.on("/api/offset/status", HTTP_GET, handleGetOffsetSaveStatus);
    wifiServer.onNotFound(handleUnknownPage);
    wifiServerConfigured = true;
  }
  wifiServer.begin();

  const BaseType_t result = xTaskCreatePinnedToCore(
      WifiLandingPageServerTask, "WifiLandingPageServer",
      WIFI_SERVER_TASK_STACK_SIZE, nullptr, 1,
      &wifiServerTaskHandle, 1);
  if (result != pdPASS) {
    wifiServerTaskHandle = nullptr;
    wifiServer.stop();
    return false;
  }

  return true;
}
