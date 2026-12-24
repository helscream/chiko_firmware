
#include "chikobot.h"

#include <Arduino.h>
#include <ArduinoJson.h>
#include <U8g2lib.h>
#include <esp_sleep.h>
#include <math.h>
#include <stdio.h>
#include <time.h>
#include <sys/time.h>

#include "chiko_BMA250.h"
#include "chiko_LED.h"
#include "chiko_action.h"
#include "chiko_battery.h"
#include "chiko_clock.h"
#include "chiko_custom_actions.h"
#include "chiko_definations.h"
#include "chiko_firebase.h"
#include "chiko_face.h"
#include "chiko_joint.h"
#include "chiko_logs.h"
#include "chiko_painted_faces.h"
#include "face_animation.h"
#include "firebase_collections.h"
#include "motion_policy.h"
#include "chiko_settings.h"
#include "chiko_ota.h"
#include "chiko_wifi.h"
#include "chiko_wifi_server.h"
#include <string.h>

const char LOG_TAG[] = "CHIKO";
constexpr unsigned long DEBOUNCE_TIME_MS = 50;

// Left/right select outer views, top/bottom return to eyes, and back shows the ID.
enum class ScreenPage : uint8_t {
  Clock,
  Eyes,
  Wifi,
  RobotId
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
BMA250Diagnostics accelerometerStartupDiagnostics = {};
static const char* accelerometerModelForChipId(uint8_t chipId) {
  switch (chipId) {
    case 0x03: return "BMA250";
    case 0xF9: return "BMA250E";
    default: return "Unknown";
  }
}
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
volatile uint8_t displayPowerOffCountdownSeconds = 0;
volatile bool displayPowerOffCountdownCancellable = false;
portMUX_TYPE faceSyncDisplayMux = portMUX_INITIALIZER_UNLOCKED;
bool faceSyncDisplayActive = false;
uint8_t faceSyncDisplayPercent = 0;
TaskHandle_t displayTaskHandle = nullptr;
volatile RemoteCommand pendingRemoteCommand = RemoteCommand::Stop;
TaskHandle_t remoteControlTaskHandle = nullptr;
TaskHandle_t customActionTaskHandle = nullptr;
portMUX_TYPE customActionMux = portMUX_INITIALIZER_UNLOCKED;
int8_t runningCustomActionIndex = -1;
int8_t runningCustomActIndex = -1;
int8_t activeRoutineGestureFace = CUSTOM_ACTION_NO_GESTURE;
bool customActionStarting = false;
bool customActionStopRequested = false;
bool customActionResetRequested = false;
uint8_t activeCustomActionLoopCount = 0;
bool remoteControlStarting = false;
bool walkingActionStarting = false;
bool danceActionStarting = false;
bool jointsPowerChanging = false;
bool jointsAutoDisabled = false;
bool calibrationChanging = false;
portMUX_TYPE deviceCommandMux = portMUX_INITIALIZER_UNLOCKED;
bool remotePowerOffRequested = false;
unsigned long lastJointActivity = 0;
CustomActionDefinition activeCustomAction = {};
CustomActDefinition activeCustomAct = {};
CustomActionCollection activeCustomActActions = {};
bool activeCustomActMode = false;
bool activeCustomPreviewMode = false;
enum class AlarmPhase : uint8_t { Idle, Executing, Waiting };
constexpr uint8_t CHIKO_ALARM_CAPACITY = 8;
struct ChikoAlarm {
  bool enabled;
  uint8_t hour;
  uint8_t minute;
  uint8_t runCount;
  uint8_t type;
  uint8_t dayMask;
  char target[CUSTOM_ACTION_NAME_CAPACITY];
};
portMUX_TYPE alarmMux = portMUX_INITIALIZER_UNLOCKED;
ChikoAlarm chikoAlarms[CHIKO_ALARM_CAPACITY] = {};
uint8_t chikoAlarmCount = 0;
AlarmPhase alarmPhase = AlarmPhase::Idle;
int8_t activeAlarmIndex = -1;
bool alarmDismissRequested = false;
bool alarmCancelRequested = false;
bool alarmRunInProgress = false;
uint8_t alarmCompletedRuns = 0;
int32_t alarmLastTriggeredDay[CHIKO_ALARM_CAPACITY] = {
    -1, -1, -1, -1, -1, -1, -1, -1};
unsigned long alarmWaitStarted = 0;
unsigned long alarmLastFailureLog = 0;
SemaphoreHandle_t paintedFaceMutex = nullptr;
int8_t paintedFaceActive = -1;
int8_t paintedFacePending = -1;
PaintedFaceManifest paintedFaceManifest = {};
PaintedFaceManifest paintedFacePendingManifest = {};
PaintedFaceAnimation paintedFaceAnimation;
bool paintedFacePendingEye = false;
bool paintedFaceEyeActive = false;
bool paintedFacePendingStop = false;
uint8_t paintedFacePendingLoopCount = 0;
bool paintedFaceEyeTransient = false;
uint8_t paintedFaceEye = LOOK_STRAIGHT;
// Variables for interrupt and timing
//volatile bool actionReady = false;

void walkEnterRoutine(void);
void walkLoopRoutine(void);
void walkExitRoutine(void);
void danceEnterRoutine(void);
void danceLoopRoutine(void);
void danceExitRoutine(void);
void startDanceAction(void);
void handleTopDoubleTap(void);
void handleBottomDoubleTap(void);
void handleLeftDoubleTap(void);
void handleRightDoubleTap(void);
void handleFrontDoubleTap(void);
void handleBackDoubleTap(void);
bool triggerCustomAction(uint8_t index, int8_t gestureFace = -1,
                         uint8_t loopCount = 0);
bool triggerCustomAct(uint8_t index, int8_t gestureFace = -1);
bool previewCustomRoutine(const CustomActionRoutine& routine);
bool previewCustomAct(const CustomActDefinition& act);
bool setWifiJointPower(bool enabled);
bool setWifiCustomEyes(uint8_t target);
bool playPaintedFace(uint8_t slot, const char* revision = nullptr,
                     bool allowFinishing = false, uint8_t loopCount = 0);
void stopPaintedFace();
bool stopCustomAction(void);
bool resetCustomPose(void);
void setNeutralJointPose(void);
int8_t getRunningCustomActionIndex(void);
int8_t getRunningCustomActIndex(void);
bool applyWifiRemoteCommand(const char* direction);
bool triggerCustomAct(uint8_t index, int8_t gestureFace);
bool wifiCalibrationReady(void);
void bindCustomActionGestures(void);
bool wakeIdleJoints(void);
void pollJointIdle(void);
bool beginCalibrationChange(void);
void endCalibrationChange(void);

namespace {

bool copyFirebaseString(JsonVariantConst source, char* destination,
                        size_t destinationCapacity) {
  if (!source.is<const char*>()) {
    return false;
  }
  const char* text = source.as<const char*>();
  const size_t length = strlen(text);
  if (length == 0 || length >= destinationCapacity) {
    return false;
  }
  memcpy(destination, text, length + 1);
  return true;
}

bool copyFirebaseInteger(JsonVariantConst source, long minimum, long maximum,
                         long* destination) {
  if (!source.is<long>()) {
    return false;
  }
  const long value = source.as<long>();
  if (value < minimum || value > maximum) {
    return false;
  }
  *destination = value;
  return true;
}

bool readFirebaseAlarmEntry(JsonObjectConst source, ChikoAlarm* alarm) {
  if (alarm == nullptr || !source["enabled"].is<bool>() ||
      !source["time"].is<const char*>() ||
      !source["type"].is<const char*>() ||
      !source["target"].is<const char*>() ||
      !source["runCount"].is<long>() || !source["days"].is<long>()) {
    return false;
  }
  const char* timeText = source["time"].as<const char*>();
  if (strlen(timeText) != 5 || timeText[2] != ':' ||
      timeText[0] < '0' || timeText[0] > '9' ||
      timeText[1] < '0' || timeText[1] > '9' ||
      timeText[3] < '0' || timeText[3] > '9' ||
      timeText[4] < '0' || timeText[4] > '9') return false;
  alarm->hour = static_cast<uint8_t>((timeText[0] - '0') * 10 + timeText[1] - '0');
  alarm->minute = static_cast<uint8_t>((timeText[3] - '0') * 10 + timeText[4] - '0');
  if (alarm->hour > 23 || alarm->minute > 59) return false;
  const char* type = source["type"].as<const char*>();
  if (strcmp(type, "action") == 0) alarm->type = WIFI_DOUBLE_TAP_ACTION;
  else if (strcmp(type, "act") == 0) alarm->type = WIFI_DOUBLE_TAP_ACT;
  else return false;
  const char* target = source["target"].as<const char*>();
  const size_t targetLength = strlen(target);
  if (targetLength >= sizeof(alarm->target) ||
      (source["enabled"].as<bool>() && targetLength == 0)) return false;
  memcpy(alarm->target, target, targetLength + 1);
  const long runCount = source["runCount"].as<long>();
  const long dayMask = source["days"].as<long>();
  if (runCount < 1 || runCount > 5 || dayMask < 1 || dayMask > 127) return false;
  alarm->runCount = alarm->type == WIFI_DOUBLE_TAP_ACT
      ? 1 : static_cast<uint8_t>(runCount);
  alarm->dayMask = static_cast<uint8_t>(dayMask);
  alarm->enabled = source["enabled"].as<bool>();
  return true;
}

bool readFirebaseAlarms(JsonObjectConst settings,
                        ChikoAlarm alarms[CHIKO_ALARM_CAPACITY],
                        uint8_t* alarmCount) {
  if (alarms == nullptr || alarmCount == nullptr) return false;
  *alarmCount = 0;
  if (!settings["alarms"].isNull()) {
    if (!settings["alarms"].is<JsonArrayConst>()) return false;
    JsonArrayConst remoteAlarms = settings["alarms"].as<JsonArrayConst>();
    if (remoteAlarms.size() > CHIKO_ALARM_CAPACITY) return false;
    for (JsonVariantConst entry : remoteAlarms) {
      if (!entry.is<JsonObjectConst>() ||
          !readFirebaseAlarmEntry(entry.as<JsonObjectConst>(),
                                  &alarms[*alarmCount])) return false;
      ++*alarmCount;
    }
    return true;
  }
  const bool legacyProvided = !settings["alarmEnabled"].isNull() ||
      !settings["alarmTime"].isNull() || !settings["alarmTarget"].isNull() ||
      !settings["alarmRunCount"].isNull() || !settings["alarmType"].isNull();
  if (!legacyProvided) {
    portENTER_CRITICAL(&alarmMux);
    *alarmCount = chikoAlarmCount;
    memcpy(alarms, chikoAlarms, sizeof(chikoAlarms));
    portEXIT_CRITICAL(&alarmMux);
    return true;
  }
  if ((!settings["alarmEnabled"].isNull() &&
       !settings["alarmEnabled"].is<bool>()) ||
      (!settings["alarmTime"].isNull() &&
       !settings["alarmTime"].is<const char*>()) ||
      (!settings["alarmType"].isNull() &&
       !settings["alarmType"].is<const char*>()) ||
      (!settings["alarmTarget"].isNull() &&
       !settings["alarmTarget"].is<const char*>()) ||
      (!settings["alarmRunCount"].isNull() &&
       !settings["alarmRunCount"].is<long>())) return false;
  JsonDocument legacyDocument;
  JsonObject legacy = legacyDocument.to<JsonObject>();
  legacy["enabled"] = settings["alarmEnabled"].isNull()
      ? false : settings["alarmEnabled"].as<bool>();
  legacy["time"] = settings["alarmTime"].isNull()
      ? "07:00" : settings["alarmTime"].as<const char*>();
  legacy["type"] = settings["alarmType"].isNull()
      ? "action" : settings["alarmType"].as<const char*>();
  legacy["target"] = settings["alarmTarget"].isNull()
      ? "" : settings["alarmTarget"].as<const char*>();
  legacy["runCount"] = settings["alarmRunCount"].isNull()
      ? 1 : settings["alarmRunCount"].as<long>();
  legacy["days"] = 127;
  if (!readFirebaseAlarmEntry(legacy, &alarms[0])) return false;
  if (!alarms[0].enabled && alarms[0].target[0] == '\0' &&
      alarms[0].hour == 7 && alarms[0].minute == 0 &&
      alarms[0].type == WIFI_DOUBLE_TAP_ACTION && alarms[0].runCount == 1) {
    return true;
  }
  *alarmCount = 1;
  return true;
}

void applyChikoAlarms(const ChikoAlarm alarms[CHIKO_ALARM_CAPACITY],
                      uint8_t alarmCount) {
  portENTER_CRITICAL(&alarmMux);
  const bool wasExecuting = alarmPhase == AlarmPhase::Executing;
  alarmCancelRequested = wasExecuting;
  memcpy(chikoAlarms, alarms, sizeof(chikoAlarms));
  chikoAlarmCount = alarmCount;
  if (!wasExecuting) {
    activeAlarmIndex = -1;
    alarmPhase = AlarmPhase::Idle;
    alarmDismissRequested = false;
    alarmRunInProgress = false;
    alarmCompletedRuns = 0;
  }
  portEXIT_CRITICAL(&alarmMux);
}

bool alarmTargetsExist(const ChikoAlarm alarms[CHIKO_ALARM_CAPACITY],
                       uint8_t alarmCount) {
  CustomActionCollection actions = {};
  CustomActCollection acts = {};
  if (!getCustomActions(&actions) || !getCustomActs(&acts)) return false;
  for (uint8_t index = 0; index < alarmCount; ++index) {
    if (!alarms[index].enabled) continue;
    bool found = false;
    if (alarms[index].type == WIFI_DOUBLE_TAP_ACTION) {
      for (uint8_t target = 0; target < actions.count; ++target)
        found = found || strcmp(actions.actions[target].name,
                                alarms[index].target) == 0;
    } else {
      for (uint8_t target = 0; target < acts.count; ++target)
        found = found || strcmp(acts.acts[target].name,
                                alarms[index].target) == 0;
    }
    if (!found) return false;
  }
  return true;
}

void exportChikoAlarms(JsonObject destination,
                       const ChikoAlarm alarms[CHIKO_ALARM_CAPACITY],
                       uint8_t alarmCount) {
  JsonArray outputAlarms = destination["alarms"].to<JsonArray>();
  for (uint8_t index = 0; index < alarmCount; ++index) {
    const ChikoAlarm& alarm = alarms[index];
    JsonObject entry = outputAlarms.add<JsonObject>();
    char timeText[6];
    snprintf(timeText, sizeof(timeText), "%02u:%02u", alarm.hour, alarm.minute);
    entry["enabled"] = alarm.enabled;
    entry["time"] = timeText;
    entry["type"] = alarm.type == WIFI_DOUBLE_TAP_ACT ? "act" : "action";
    // Passing a pointer makes ArduinoJson copy these stack-backed arrays.
    const char* target = alarm.target;
    entry["target"] = target;
    entry["runCount"] = alarm.runCount;
    entry["days"] = alarm.dayMask;
  }
  const ChikoAlarm defaultAlarm = {
      false, 7, 0, 1, WIFI_DOUBLE_TAP_ACTION, 0x7f, ""};
  const ChikoAlarm& first = alarmCount ? alarms[0] : defaultAlarm;
  char timeText[6];
  snprintf(timeText, sizeof(timeText), "%02u:%02u", first.hour, first.minute);
  destination["alarmEnabled"] = first.enabled;
  destination["alarmTime"] = timeText;
  destination["alarmType"] = first.type == WIFI_DOUBLE_TAP_ACT ? "act" : "action";
  const char* firstTarget = first.target;
  destination["alarmTarget"] = firstTarget;
  destination["alarmRunCount"] = first.runCount;
}

void exportActionRoutine(JsonArray destination,
                         const CustomActionRoutine& routine) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    const CustomActionCommand& command = routine.commands[index];
    JsonObject output = destination.add<JsonObject>();
    output["type"] = command.type == CUSTOM_ACTION_JOINT_COMMAND
                         ? "joint"
                         : command.type == CUSTOM_ACTION_EYES_COMMAND
                               ? "eyes"
                               : command.type == CUSTOM_ACTION_PAINTED_FACE_COMMAND
                                     ? "face"
                                     : "delay";
    output["target"] = command.target;
    output["angle"] = command.angleDegrees;
    output["speed"] = command.speedPercent;
    output["easeIn"] = command.easeInPercent;
    output["easeOut"] = command.easeOutPercent;
    output["blocking"] = command.blocking != 0;
    if (command.type == CUSTOM_ACTION_DELAY_COMMAND) {
      output["milliseconds"] = command.delayMilliseconds;
    }
  }
}

bool readActionRoutine(JsonVariantConst source,
                       CustomActionRoutine* destination) {
  if (destination == nullptr) return false;
  *destination = {};
  // Realtime Database omits empty arrays.
  if (source.isNull()) return true;
  if (!source.is<JsonArrayConst>()) return false;
  JsonArrayConst commands = source.as<JsonArrayConst>();
  if (commands.size() > CUSTOM_ACTION_MAX_COMMANDS) {
    return false;
  }
  for (JsonObjectConst input : commands) {
    CustomActionCommand command = {};
    const char* type = input["type"] | "";
    long parsed = 0;
    if (strcmp(type, "joint") == 0) {
      command.type = CUSTOM_ACTION_JOINT_COMMAND;
      if (!copyFirebaseInteger(input["target"], LEFTFOOT, RIGHTLEG,
                               &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
      if (!copyFirebaseInteger(input["angle"], -90, 90, &parsed)) {
        return false;
      }
      command.angleDegrees = static_cast<int8_t>(parsed);
      if (!copyFirebaseInteger(input["speed"], 1, 100, &parsed)) {
        return false;
      }
      command.speedPercent = static_cast<uint8_t>(parsed);
      command.easeInPercent = 0;
      command.easeOutPercent = 0;
      if (!input["easeIn"].isNull()) {
        if (!copyFirebaseInteger(input["easeIn"], 0, 100, &parsed)) {
          return false;
        }
        command.easeInPercent = static_cast<uint8_t>(parsed);
      }
      if (!input["easeOut"].isNull()) {
        if (!copyFirebaseInteger(input["easeOut"], 0, 100, &parsed)) {
          return false;
        }
        command.easeOutPercent = static_cast<uint8_t>(parsed);
      }
      if (input["easeIn"].isNull() && input["easeOut"].isNull() &&
          !input["smoothness"].isNull()) {
        if (!copyFirebaseInteger(input["smoothness"], 0, 100, &parsed)) {
          return false;
        }
        command.easeInPercent = static_cast<uint8_t>(parsed);
        command.easeOutPercent = static_cast<uint8_t>(parsed);
      }
      if (!input["blocking"].is<bool>()) {
        return false;
      }
      command.blocking = input["blocking"].as<bool>() ? 1 : 0;
    } else if (strcmp(type, "eyes") == 0) {
      command.type = CUSTOM_ACTION_EYES_COMMAND;
      if (!copyFirebaseInteger(input["target"], LOOK_STRAIGHT,
                               CUSTOM_ACTION_EYE_BLINK, &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
    } else if (strcmp(type, "face") == 0) {
      command.type = CUSTOM_ACTION_PAINTED_FACE_COMMAND;
      if (!copyFirebaseInteger(input["target"], 0,
                               PAINTED_FACE_SLOTS - 1, &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
    } else if (strcmp(type, "delay") == 0) {
      command.type = CUSTOM_ACTION_DELAY_COMMAND;
      if (!copyFirebaseInteger(input["milliseconds"], 0, 3600000, &parsed)) {
        return false;
      }
      command.delayMilliseconds = static_cast<uint32_t>(parsed);
    } else {
      return false;
    }
    destination->commands[destination->commandCount++] = command;
  }
  return true;
}

bool readActSteps(JsonVariantConst source, CustomActDefinition* act) {
  if (!act || !source.is<JsonArrayConst>()) return false;
  JsonArrayConst steps = source.as<JsonArrayConst>();
  if (steps.size() == 0 || steps.size() > CUSTOM_ACT_MAX_STEPS) return false;
  act->stepCount = static_cast<uint8_t>(steps.size());
  uint8_t index = 0;
  for (JsonObjectConst input : steps) {
    CustomActStep& step = act->steps[index++];
    long count = 0;
    if (!copyFirebaseString(input["actionName"], step.actionName,
                            sizeof(step.actionName)) ||
        !copyFirebaseInteger(input["loopCount"], 0, CUSTOM_ACT_MAX_LOOP_COUNT,
                             &count) ||
        !input["runEnter"].is<bool>() || !input["runExit"].is<bool>()) {
      return false;
    }
    step.faceSlot = -1;
    if (!input["faceSlot"].isNull()) {
      long faceSlot = 0;
      if (!copyFirebaseInteger(input["faceSlot"], 0,
                               PAINTED_FACE_SLOTS - 1, &faceSlot)) {
        return false;
      }
      step.faceSlot = static_cast<int8_t>(faceSlot);
    }
    step.delayMilliseconds = 0;
    if (!input["delayMilliseconds"].isNull()) {
      long delayMilliseconds = 0;
      if (!copyFirebaseInteger(input["delayMilliseconds"], 0, 3600000,
                               &delayMilliseconds)) {
        return false;
      }
      step.delayMilliseconds = static_cast<uint32_t>(delayMilliseconds);
    }
    step.loopCount = static_cast<uint8_t>(count);
    step.runEnter = input["runEnter"].as<bool>() ? 1 : 0;
    step.runExit = input["runExit"].as<bool>() ? 1 : 0;
  }
  return true;
}

ChikoFirebaseConfigResult applyFirebaseConfig(JsonDocument& document,
                                               const char* section,
                                               const char** errorReason) {
  if (errorReason != nullptr) *errorReason = nullptr;
  const auto reject = [errorReason](const char* reason) {
    if (errorReason != nullptr) *errorReason = reason;
    return ChikoFirebaseConfigResult::Rejected;
  };
  const bool applyActions =
      section == nullptr || strcmp(section, "actions") == 0;
  const bool applyActs = section == nullptr || strcmp(section, "acts") == 0;
  const bool applyPlayground =
      section == nullptr || strcmp(section, "playground") == 0;
  const bool applySettings =
      section == nullptr || strcmp(section, "settings") == 0;
  if (section != nullptr && !applyActions && !applyActs &&
      !applyPlayground && !applySettings) {
    return reject("configuration section is invalid");
  }
  const bool rootActions = section != nullptr && applyActions;
  const bool rootActs = section != nullptr && applyActs;
  if ((applyActions &&
       !normalizeFirebaseCollection(document, "actions",
                                    CUSTOM_ACTION_MAX_ACTIONS, rootActions)) ||
      (applyActs &&
       !normalizeFirebaseCollection(document, "acts", CUSTOM_ACT_MAX_ACTS,
                                    rootActs))) {
    return reject("Actions or Acts collection has an invalid shape or size");
  }
  JsonVariantConst actionsValue;
  if (rootActions) {
    actionsValue = document.as<JsonVariantConst>();
  } else {
    actionsValue = document["actions"];
  }
  JsonVariantConst actsValue;
  if (rootActs) {
    actsValue = document.as<JsonVariantConst>();
  } else {
    actsValue = document["acts"];
  }
  if (((applyActions && actionsValue.is<JsonArrayConst>()) ||
       (applyActs && actsValue.is<JsonArrayConst>())) &&
      (getRunningCustomActionIndex() >= 0 ||
       getRunningCustomActIndex() >= 0)) {
    if (errorReason != nullptr) {
      *errorReason = "an Action or Act is currently running";
    }
    return ChikoFirebaseConfigResult::Deferred;
  }

  if (applyActions && actionsValue.is<JsonArrayConst>()) {
    CustomActionCollection actions = {};
    JsonArrayConst remoteActions = actionsValue.as<JsonArrayConst>();
    if (remoteActions.size() > CUSTOM_ACTION_MAX_ACTIONS) {
      return reject("Action collection exceeds firmware capacity");
    }
    actions.count = static_cast<uint8_t>(remoteActions.size());
    uint8_t index = 0;
    for (JsonObjectConst input : remoteActions) {
      CustomActionDefinition& action = actions.actions[index++];
      if (!copyFirebaseString(input["name"], action.name,
                              sizeof(action.name))) {
        return reject("an Action name is invalid");
      }
      long gesture = 0;
      if (!copyFirebaseInteger(input["gestureFace"], CUSTOM_ACTION_NO_GESTURE,
                               FRONT, &gesture) ||
          !readActionRoutine(input["enter"], &action.enterRoutine) ||
          !readActionRoutine(input["loop"], &action.loopRoutine) ||
          !readActionRoutine(input["exit"], &action.exitRoutine)) {
        return reject("an Action routine contains invalid data");
      }
      action.gestureFace = static_cast<int8_t>(gesture);
    }
    if (!isValidCustomActionCollection(actions)) {
      return reject("Action collection failed firmware validation");
    }
    if (!saveCustomActions(&actions)) {
      return reject("could not persist Action collection");
    }
  }
  if (applyActs && actsValue.is<JsonArrayConst>()) {
    CustomActCollection acts = {};
    JsonArrayConst remoteActs = actsValue.as<JsonArrayConst>();
    if (remoteActs.size() > CUSTOM_ACT_MAX_ACTS) {
      return reject("Act collection exceeds firmware capacity");
    }
    acts.count = static_cast<uint8_t>(remoteActs.size());
    uint8_t actIndex = 0;
    for (JsonObjectConst input : remoteActs) {
      CustomActDefinition& act = acts.acts[actIndex++];
      if (!copyFirebaseString(input["name"], act.name, sizeof(act.name)) ||
          !readActSteps(input["steps"], &act)) {
        return reject("an Act definition contains invalid data");
      }
    }
    if (!isValidCustomActCollection(acts)) {
      return reject("Act collection failed firmware validation");
    }
    if (!saveCustomActs(&acts)) {
      return reject("could not persist Act collection");
    }
  }

  JsonVariantConst playgroundValue;
  if (section != nullptr && applyPlayground) {
    playgroundValue = document.as<JsonVariantConst>();
  } else {
    playgroundValue = document["playground"];
  }
  if (applyPlayground && playgroundValue.is<JsonObjectConst>()) {
    String playgroundJson;
    serializeJson(playgroundValue, playgroundJson);
    if (!applyWifiPlaygroundConfig(playgroundJson.c_str())) {
      return reject("Playground bindings are invalid or reference missing content");
    }
  }
  bindCustomActionGestures();

  JsonVariantConst settingsValue;
  if (section != nullptr && applySettings) {
    settingsValue = document.as<JsonVariantConst>();
  } else {
    settingsValue = document["settings"];
  }
  if (applySettings && !settingsValue.isNull() &&
      !settingsValue.is<JsonObjectConst>()) {
    return reject("settings must be an object");
  }
  JsonObjectConst remoteSettings = settingsValue.as<JsonObjectConst>();
  if (applySettings && !remoteSettings.isNull()) {
    ChikoAlarm nextAlarms[CHIKO_ALARM_CAPACITY] = {};
    uint8_t nextAlarmCount = 0;
    const bool alarmSettingsProvided = !remoteSettings["alarms"].isNull() ||
        !remoteSettings["alarmEnabled"].isNull() ||
        !remoteSettings["alarmTime"].isNull() ||
        !remoteSettings["alarmType"].isNull() ||
        !remoteSettings["alarmTarget"].isNull() ||
        !remoteSettings["alarmRunCount"].isNull();
    if (alarmSettingsProvided &&
        !readFirebaseAlarms(remoteSettings, nextAlarms, &nextAlarmCount)) {
      return reject("alarm settings are invalid");
    }
    if (alarmSettingsProvided &&
        !alarmTargetsExist(nextAlarms, nextAlarmCount)) {
      return reject("an enabled alarm references a missing Action or Act");
    }
    ChikoSettings settings = {};
    if (!getChikoSettings(&settings)) {
      return reject("could not read current robot settings");
    }
    const ChikoSettings previousSettings = settings;
    long value = 0;
    const bool nameChanged = remoteSettings["robotName"].is<const char*>() &&
        strcmp(settings.robotName, remoteSettings["robotName"].as<const char*>()) != 0;
    if (!remoteSettings["robotName"].isNull() &&
        !copyFirebaseString(remoteSettings["robotName"], settings.robotName,
                            sizeof(settings.robotName))) {
      return reject("robot name is invalid");
    }
    if (!remoteSettings["servoIdleSeconds"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["servoIdleSeconds"], 1, 3600,
                               &value)) {
        return reject("servo idle timeout is invalid");
      }
      settings.servoIdleSeconds = static_cast<uint16_t>(value);
    }
    if (remoteSettings["timezoneOffsetMinutes"].is<long>()) {
      if (!copyFirebaseInteger(remoteSettings["timezoneOffsetMinutes"], -720,
                               840, &value)) {
        return reject("timezone offset is invalid");
      }
      settings.timezoneOffsetMinutes = static_cast<int16_t>(value);
    }
    if (remoteSettings["daylightOffsetMinutes"].is<long>()) {
      if (!copyFirebaseInteger(remoteSettings["daylightOffsetMinutes"], -120,
                               120, &value)) {
        return reject("daylight offset is invalid");
      }
      settings.daylightOffsetMinutes = static_cast<int16_t>(value);
    }
    if (!remoteSettings["maxJointSpeedDegreesPerSecond"].isNull()) {
      if (!copyFirebaseInteger(
              remoteSettings["maxJointSpeedDegreesPerSecond"],
              MIN_JOINT_SPEED_DEGREES_PER_SECOND,
              MAX_JOINT_SPEED_DEGREES_PER_SECOND, &value)) {
        return reject("maximum joint speed is invalid");
      }
      settings.maxJointSpeedDegreesPerSecond = static_cast<uint16_t>(value);
    }
    if (remoteSettings["batteryMinVoltage"].is<float>()) {
      const float voltage = remoteSettings["batteryMinVoltage"].as<float>();
      if (!isfinite(voltage) || voltage < 2.5f || voltage > 4.2f) {
        return reject("minimum battery voltage is invalid");
      }
      settings.batteryMinVoltage = voltage;
    }
    if (!remoteSettings["jointMaxAngles"].isNull()) {
      if (!remoteSettings["jointMaxAngles"].is<JsonArrayConst>()) {
        return reject("joint angle limits must be an array");
      }
      JsonArrayConst angles =
          remoteSettings["jointMaxAngles"].as<JsonArrayConst>();
      if (angles.size() != 4) {
        return reject("joint angle limits must contain four values");
      }
      uint8_t index = 0;
      for (JsonVariantConst angle : angles) {
        if (!copyFirebaseInteger(angle, 0, 90, &value)) {
          return reject("a joint angle limit is outside 0 to 90 degrees");
        }
        settings.jointMaxAngles[index++] = static_cast<uint8_t>(value);
      }
    }
    if (remoteSettings["powerButtonStopEnabled"].is<bool>()) {
      settings.powerButtonStopEnabled =
          remoteSettings["powerButtonStopEnabled"].as<bool>() ? 1 : 0;
    }
    if (remoteSettings["powerButtonSleepEnabled"].is<bool>()) {
      settings.powerButtonSleepEnabled =
          remoteSettings["powerButtonSleepEnabled"].as<bool>() ? 1 : 0;
    }
    if (!remoteSettings["powerButtonOffHoldSeconds"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["powerButtonOffHoldSeconds"], 1,
                               30, &value)) {
        return reject("power-off hold duration is invalid");
      }
      settings.powerButtonOffHoldSeconds = static_cast<uint8_t>(value);
    } else if (!remoteSettings["powerButtonHoldSeconds"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["powerButtonHoldSeconds"], 1,
                               30, &value)) {
        return reject("power-button hold duration is invalid");
      }
      settings.powerButtonOffHoldSeconds = static_cast<uint8_t>(value);
    }
    if (!remoteSettings["powerButtonOnHoldSeconds"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["powerButtonOnHoldSeconds"], 1,
                               30, &value)) {
        return reject("power-on hold duration is invalid");
      }
      settings.powerButtonOnHoldSeconds = static_cast<uint8_t>(value);
    }
    if (remoteSettings["statusLedEnabled"].is<bool>()) {
      settings.statusLedEnabled =
          remoteSettings["statusLedEnabled"].as<bool>() ? 1 : 0;
    }
    if (!remoteSettings["statusLedBrightnessPercent"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["statusLedBrightnessPercent"],
                               0, 100, &value)) {
        return reject("status LED brightness is invalid");
      }
      settings.statusLedBrightnessPercent = static_cast<uint8_t>(value);
    }
    if (remoteSettings["statusLedActivityEnabled"].is<bool>()) {
      settings.statusLedActivityEnabled =
          remoteSettings["statusLedActivityEnabled"].as<bool>() ? 1 : 0;
    }
    if (!remoteSettings["accelerometerRangeG"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["accelerometerRangeG"], 2, 16,
                               &value) ||
          (value != 2 && value != 4 && value != 8 && value != 16)) {
        return reject("accelerometer range is invalid");
      }
      settings.accelerometerRangeG = static_cast<uint8_t>(value);
    }
    if (!remoteSettings["accelerometerBandwidthCode"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["accelerometerBandwidthCode"], 8,
                               15, &value)) {
        return reject("accelerometer bandwidth is invalid");
      }
      settings.accelerometerBandwidthCode = static_cast<uint8_t>(value);
    }
    if (!remoteSettings["accelerometerTapThreshold"].isNull()) {
      if (!copyFirebaseInteger(remoteSettings["accelerometerTapThreshold"], 1,
                               31, &value)) {
        return reject("accelerometer tap threshold is invalid");
      }
      settings.accelerometerTapThreshold = static_cast<uint8_t>(value);
    }
    const bool accelerometerSettingsChanged =
        settings.accelerometerRangeG != previousSettings.accelerometerRangeG ||
        settings.accelerometerBandwidthCode !=
            previousSettings.accelerometerBandwidthCode ||
        settings.accelerometerTapThreshold !=
            previousSettings.accelerometerTapThreshold;
    if (accelerometerSettingsChanged &&
        !accelerometer.configure(settings.accelerometerRangeG,
                                settings.accelerometerBandwidthCode,
                                settings.accelerometerTapThreshold)) {
      if (!accelerometer.configure(previousSettings.accelerometerRangeG,
                                   previousSettings.accelerometerBandwidthCode,
                                   previousSettings.accelerometerTapThreshold)) {
        chikoLog("ACCEL", "Could not restore previous sensor configuration.");
      }
      return reject("accelerometer settings could not be applied");
    }
    if (!saveChikoSettings(&settings)) {
      if (accelerometerSettingsChanged &&
          !accelerometer.configure(previousSettings.accelerometerRangeG,
                                   previousSettings.accelerometerBandwidthCode,
                                   previousSettings.accelerometerTapThreshold)) {
        chikoLog("ACCEL", "Could not restore previous sensor configuration.");
      }
      return reject("could not persist robot settings");
    }
    if (alarmSettingsProvided) {
      applyChikoAlarms(nextAlarms, nextAlarmCount);
      chikoLog("ALARM", "Applied %u alarm settings from cloud configuration.",
               static_cast<unsigned>(nextAlarmCount));
    }
    applyJointMotionLimits(settings.maxJointSpeedDegreesPerSecond,
                           settings.jointMaxAngles);
    applySystemClockSettings();
    notifySystemClockSettingsChanged();
    if (nameChanged) requestWifiSettingsApply();
    notifyChikoFirebaseStateChanged();
  }
  return ChikoFirebaseConfigResult::Applied;
}

bool exportFirebaseConfig(String& output) {
  CustomActionCollection actions = {};
  CustomActCollection acts = {};
  ChikoSettings settings = {};
  if (!getCustomActions(&actions) || !getCustomActs(&acts) ||
      !getChikoSettings(&settings)) {
    return false;
  }
  JsonDocument document;
  JsonArray actionArray = document["actions"].to<JsonArray>();
  for (uint8_t index = 0; index < actions.count; ++index) {
    const CustomActionDefinition& action = actions.actions[index];
    JsonObject outputAction = actionArray.add<JsonObject>();
    outputAction["name"] = action.name;
    outputAction["gestureFace"] = action.gestureFace;
    exportActionRoutine(outputAction["enter"].to<JsonArray>(),
                        action.enterRoutine);
    exportActionRoutine(outputAction["loop"].to<JsonArray>(),
                        action.loopRoutine);
    exportActionRoutine(outputAction["exit"].to<JsonArray>(),
                        action.exitRoutine);
  }
  JsonArray actArray = document["acts"].to<JsonArray>();
  for (uint8_t index = 0; index < acts.count; ++index) {
    const CustomActDefinition& act = acts.acts[index];
    JsonObject outputAct = actArray.add<JsonObject>();
    outputAct["name"] = act.name;
    JsonArray steps = outputAct["steps"].to<JsonArray>();
    for (uint8_t stepIndex = 0; stepIndex < act.stepCount; ++stepIndex) {
      const CustomActStep& step = act.steps[stepIndex];
      JsonObject outputStep = steps.add<JsonObject>();
      outputStep["actionName"] = step.actionName;
      outputStep["loopCount"] = step.loopCount;
      outputStep["runEnter"] = step.runEnter != 0;
      outputStep["runExit"] = step.runExit != 0;
      if (step.faceSlot >= 0) outputStep["faceSlot"] = step.faceSlot;
      if (step.delayMilliseconds > 0) {
        outputStep["delayMilliseconds"] = step.delayMilliseconds;
      }
    }
  }
  JsonObject outputSettings = document["settings"].to<JsonObject>();
  outputSettings["robotName"] = settings.robotName;
  outputSettings["servoIdleSeconds"] = settings.servoIdleSeconds;
  outputSettings["timezoneOffsetMinutes"] = settings.timezoneOffsetMinutes;
  outputSettings["daylightOffsetMinutes"] = settings.daylightOffsetMinutes;
  outputSettings["batteryMinVoltage"] = settings.batteryMinVoltage;
  outputSettings["maxJointSpeedDegreesPerSecond"] =
      settings.maxJointSpeedDegreesPerSecond;
  JsonArray jointAngles = outputSettings["jointMaxAngles"].to<JsonArray>();
  for (uint8_t index = 0; index < 4; ++index) {
    jointAngles.add(settings.jointMaxAngles[index]);
  }
  outputSettings["powerButtonStopEnabled"] =
      settings.powerButtonStopEnabled != 0;
  outputSettings["powerButtonSleepEnabled"] =
      settings.powerButtonSleepEnabled != 0;
  outputSettings["powerButtonOffHoldSeconds"] =
      settings.powerButtonOffHoldSeconds;
  outputSettings["powerButtonOnHoldSeconds"] =
      settings.powerButtonOnHoldSeconds;
  outputSettings["statusLedEnabled"] = settings.statusLedEnabled != 0;
  outputSettings["statusLedBrightnessPercent"] =
      settings.statusLedBrightnessPercent;
  outputSettings["statusLedActivityEnabled"] =
      settings.statusLedActivityEnabled != 0;
  outputSettings["accelerometerRangeG"] = settings.accelerometerRangeG;
  outputSettings["accelerometerBandwidthCode"] =
      settings.accelerometerBandwidthCode;
  outputSettings["accelerometerTapThreshold"] =
      settings.accelerometerTapThreshold;
  ChikoAlarm alarms[CHIKO_ALARM_CAPACITY] = {};
  uint8_t alarmCount = 0;
  portENTER_CRITICAL(&alarmMux);
  alarmCount = chikoAlarmCount;
  memcpy(alarms, chikoAlarms, sizeof(chikoAlarms));
  portEXIT_CRITICAL(&alarmMux);
  exportChikoAlarms(outputSettings, alarms, alarmCount);
  char playgroundJson[2048] = {};
  JsonDocument playgroundDocument;
  if (!exportWifiPlaygroundConfig(playgroundJson,
                                  sizeof(playgroundJson)) ||
      deserializeJson(playgroundDocument, playgroundJson)) {
    return false;
  }
  document["playground"] = playgroundDocument;
  const size_t jsonSize = measureJson(document);
  if (document.overflowed() || jsonSize >= 24000 ||
      !output.reserve(jsonSize + 1)) {
    return false;
  }
  output = "";
  return serializeJson(document, output) == jsonSize;
}

bool processFirebaseCommand(const char* commandJson, char* resultJson,
                            size_t resultCapacity) {
  JsonDocument command;
  if (deserializeJson(command, commandJson)) {
    snprintf(resultJson, resultCapacity,
             "{\"ok\":false,\"error\":\"invalid command JSON\"}");
    return false;
  }
  const char* type = command["type"] | "";
  bool succeeded = false;
  if (strcmp(type, "remote") == 0) {
    const char* direction = command["direction"] | "";
    if (strcmp(direction, "stop") == 0) {
      if (getRunningCustomActIndex() >= 0) {
        succeeded = triggerCustomAct(
            static_cast<uint8_t>(getRunningCustomActIndex()));
      } else if (getRunningCustomActionIndex() >= 0) {
        succeeded = stopCustomAction();
      } else {
        succeeded = applyWifiRemoteCommand(direction);
      }
    } else {
      succeeded = applyWifiRemoteCommand(direction);
    }
  } else if (strcmp(type, "jointPower") == 0 &&
             command["enabled"].is<bool>()) {
    succeeded = setWifiJointPower(command["enabled"].as<bool>());
  } else if (strcmp(type, "runAction") == 0) {
    CustomActionCollection actions = {};
    if (getCustomActions(&actions) && command["name"].is<const char*>()) {
      const char* name = command["name"].as<const char*>();
      for (uint8_t index = 0; index < actions.count; ++index) {
        if (strcmp(actions.actions[index].name, name) == 0) {
          succeeded = triggerCustomAction(index);
          break;
        }
      }
    }
  } else if (strcmp(type, "runAct") == 0) {
    CustomActCollection acts = {};
    if (getCustomActs(&acts) && command["name"].is<const char*>()) {
      const char* name = command["name"].as<const char*>();
      for (uint8_t index = 0; index < acts.count; ++index) {
        if (strcmp(acts.acts[index].name, name) == 0) {
          succeeded = triggerCustomAct(index);
          break;
        }
      }
    }
  } else if (strcmp(type, "previewRoutine") == 0) {
    CustomActionRoutine routine = {};
    if (readActionRoutine(command["commands"], &routine) &&
        routine.commandCount > 0) {
      succeeded = previewCustomRoutine(routine);
    }
  } else if (strcmp(type, "previewAct") == 0) {
    CustomActDefinition act = {};
    if (readActSteps(command["steps"], &act)) {
      succeeded = previewCustomAct(act);
    }
  } else if (strcmp(type, "stopAction") == 0) {
    stopCustomAction();
    succeeded = true;
  } else if (strcmp(type, "resetPose") == 0) {
    succeeded = resetCustomPose();
    if (!succeeded) {
      snprintf(resultJson, resultCapacity,
               "{\"ok\":false,\"error\":\"Cannot reset: joints are disabled or another motion is active\"}");
    }
  } else if (strcmp(type, "eye") == 0) {
    long target = 0;
    if (copyFirebaseInteger(command["target"], LOOK_STRAIGHT,
                            CUSTOM_ACTION_EYE_BLINK, &target)) {
      succeeded = setWifiCustomEyes(static_cast<uint8_t>(target));
    }
  } else if (strcmp(type, "runFace") == 0) {
    long slot = 0;
    if (copyFirebaseInteger(command["slot"], 0, PAINTED_FACE_SLOTS - 1,
                            &slot) && command["revision"].is<const char*>()) {
      succeeded = playPaintedFace(static_cast<uint8_t>(slot),
                                  command["revision"].as<const char*>());
    }
    if (!succeeded) {
      snprintf(resultJson, resultCapacity,
               "{\"ok\":false,\"error\":\"Face unavailable or not yet synchronized to robot\"}");
      return false;
    }
  } else if (strcmp(type, "stopFace") == 0) {
    stopPaintedFace();
    succeeded = true;
  } else if (strcmp(type, "offset") == 0) {
    const char* jointName = command["joint"] | "";
    long step = 0;
    SelectedJoint joint = NONE_SELECTED;
    if (strcmp(jointName, "left-foot") == 0) {
      joint = LEFTFOOT;
    } else if (strcmp(jointName, "right-foot") == 0) {
      joint = RIGHTFOOT;
    } else if (strcmp(jointName, "left-leg") == 0) {
      joint = LEFTLEG;
    } else if (strcmp(jointName, "right-leg") == 0) {
      joint = RIGHTLEG;
    }
    if (joint != NONE_SELECTED &&
        copyFirebaseInteger(command["step"], -10, 10, &step) &&
        (step == -10 || step == -5 || step == -2 || step == -1 ||
         step == 1 || step == 2 || step == 5 || step == 10) &&
        beginCalibrationChange()) {
      const float value =
          fmaxf(-45.0f, fminf(45.0f, getJointOffset(joint) + step));
      succeeded = applyJointOffset(joint, value) &&
                  persistJointOffset(joint, value);
      endCalibrationChange();
    }
  } else if (strcmp(type, "syncTime") == 0) {
    const uint64_t epochMilliseconds =
        command["epochMilliseconds"].as<uint64_t>();
    succeeded = setSystemTimeFromClient(epochMilliseconds);
  } else if (strcmp(type, "updateFirmware") == 0) {
    const char* channel = command["channel"] | "";
    const char* version = command["version"] | "";
    portENTER_CRITICAL(&customActionMux);
    const bool motionActive =
        runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
        customActionStarting || remoteControlStarting ||
        remoteControlTaskHandle != nullptr || walkingActionStarting ||
        danceActionStarting || jointsPowerChanging || calibrationChanging ||
        chikoWalkAction.actionTaskHandle != nullptr ||
        chikoDanceAction.actionTaskHandle != nullptr;
    portEXIT_CRITICAL(&customActionMux);
    if (motionActive) {
      snprintf(resultJson, resultCapacity,
               "{\"ok\":false,\"error\":\"Stop robot motion before updating firmware.\"}");
      return false;
    }
    succeeded = prepareChikoFirmwareUpdate(channel, version);
    if (!succeeded) {
      snprintf(resultJson, resultCapacity,
               "{\"ok\":false,\"error\":\"Firmware update request is invalid or already active.\"}");
      return false;
    }
  } else if (strcmp(type, "resetSettings") == 0) {
    succeeded = resetChikoSettings();
  } else if (strcmp(type, "powerOff") == 0 ||
             strcmp(type, "reboot") == 0) {
    succeeded = true;
  }
  snprintf(resultJson, resultCapacity, succeeded
           ? "{\"ok\":true}"
           : "{\"ok\":false,\"error\":\"command rejected by robot\"}");
  return succeeded;
}

void completeFirebaseCommand(const char* type) {
  if (strcmp(type, "powerOff") == 0) {
    portENTER_CRITICAL(&deviceCommandMux);
    remotePowerOffRequested = true;
    portEXIT_CRITICAL(&deviceCommandMux);
  } else if (strcmp(type, "reboot") == 0) {
    ESP.restart();
  } else if (strcmp(type, "updateFirmware") == 0) {
    startChikoFirmwareUpdate();
  }
}

#if __has_include("chiko_build_version.h")
#include "chiko_build_version.h"
#else
#define CHIKO_BUILD_VERSION "unavailable"
#endif

bool exportFirebaseState(
    String& output,
    const ChikoFirebaseConfigRevisions* appliedRevisions,
    bool configSyncReady) {
  JsonDocument state;
  BMA250Diagnostics accelerometerDiagnostics = {};
  accelerometer.readDiagnostics(&accelerometerDiagnostics);
  state["online"] = true;
  state["firmwareVersion"] = CHIKO_BUILD_VERSION;
  state["hardware"]["chipModel"] = ESP.getChipModel();
  state["hardware"]["chipRevision"] = ESP.getChipRevision();
  state["hardware"]["chipCores"] = ESP.getChipCores();
  state["hardware"]["cpuMHz"] = ESP.getCpuFreqMHz();
  state["hardware"]["flashBytes"] = ESP.getFlashChipSize();
  state["hardware"]["sdkVersion"] = ESP.getSdkVersion();
  state["accelerometer"]["model"] =
      accelerometerModelForChipId(accelerometerDiagnostics.chipId);
  state["accelerometer"]["address"] = "0x18";
  state["accelerometer"]["chipId"] = accelerometerDiagnostics.chipId;
  state["accelerometer"]["working"] = accelerometerDiagnostics.working;
  state["accelerometer"]["xG"] = accelerometerDiagnostics.xG;
  state["accelerometer"]["yG"] = accelerometerDiagnostics.yG;
  state["accelerometer"]["zG"] = accelerometerDiagnostics.zG;
  state["accelerometer"]["magnitudeG"] = sqrtf(
      accelerometerDiagnostics.xG * accelerometerDiagnostics.xG +
      accelerometerDiagnostics.yG * accelerometerDiagnostics.yG +
      accelerometerDiagnostics.zG * accelerometerDiagnostics.zG);
  state["otaSupported"] = 1;
  state["otaCatalogSupported"] = 1;
  state["statusLedVersion"] = 1;
  state["accelerometerSettingsVersion"] = 1;
  state["alarmVersion"] = 2;
  ChikoFirmwareUpdateStatus firmwareUpdate = {};
  getChikoFirmwareUpdateStatus(&firmwareUpdate);
  state["firmwareUpdate"]["phase"] = firmwareUpdate.phase;
  state["firmwareUpdate"]["progress"] = firmwareUpdate.progress;
  state["firmwareUpdate"]["version"] = firmwareUpdate.version;
  state["firmwareUpdate"]["channel"] = firmwareUpdate.channel;
  state["firmwareUpdate"]["error"] = firmwareUpdate.error;
  state["firmwareUpdate"]["active"] = firmwareUpdate.active;
  state["collectionsVersion"] = 1;
  state["faceStorageVersion"] = 1;
  state["actFaceVersion"] = 1;
  state["doubleTapBindingsVersion"] = 2;
  state["configSyncVersion"] = 1;
  state["configSyncReady"] = configSyncReady;
  if (appliedRevisions != nullptr) {
    state["appliedConfigRevisions"]["settings"] = appliedRevisions->settings;
    state["appliedConfigRevisions"]["actions"] = appliedRevisions->actions;
    state["appliedConfigRevisions"]["acts"] = appliedRevisions->acts;
    state["appliedConfigRevisions"]["playground"] =
        appliedRevisions->playground;
  }
  timeval currentTime = {};
  const bool timeAvailable =
      gettimeofday(&currentTime, nullptr) == 0 && currentTime.tv_sec >= 1577836800;
  state["lastSeen"] = timeAvailable
                          ? static_cast<uint64_t>(currentTime.tv_sec) * 1000ULL +
                                static_cast<uint64_t>(currentTime.tv_usec) / 1000ULL
                          : 0;
  state["wifiConnected"] = WiFi.status() == WL_CONNECTED;
  state["ip"] = WiFi.localIP().toString();
  state["wifiMode"] = WiFi.getMode() == WIFI_AP ? "ap" : "station";
  state["rssi"] = WiFi.status() == WL_CONNECTED ? WiFi.RSSI() : -127;
  state["jointsEnabled"] = areJointsActive();
  state["servoIdleVersion"] = 1;
  state["runningIndex"] = getRunningCustomActionIndex();
  state["runningActIndex"] = getRunningCustomActIndex();
  state["runningActionIndex"] = getRunningCustomActionIndex();
  int runningFaceIndex = -1;
  int pendingFaceIndex = -1;
  if (paintedFaceMutex) {
    xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
    runningFaceIndex = paintedFaceActive;
    pendingFaceIndex = paintedFacePending;
    xSemaphoreGive(paintedFaceMutex);
  }
  state["runningFaceIndex"] = runningFaceIndex;
  state["pendingFaceIndex"] = pendingFaceIndex;
  for (uint8_t slot = 0; slot < PAINTED_FACE_SLOTS; ++slot) {
    PaintedFaceManifest manifest = {};
    if (getPaintedFaceManifest(slot, &manifest)) {
      char key[8];
      snprintf(key, sizeof(key), "slot%u", slot);
      state["faceRevisions"][key] = manifest.revision;
    }
  }
  state["offsets"]["left-foot"] = getJointOffset(LEFTFOOT);
  state["offsets"]["right-foot"] = getJointOffset(RIGHTFOOT);
  state["offsets"]["left-leg"] = getJointOffset(LEFTLEG);
  state["offsets"]["right-leg"] = getJointOffset(RIGHTLEG);
  BatteryStatus battery = {};
  if (getBatteryStatus(&battery)) {
    state["batteryAvailable"] = battery.available;
    state["batteryVoltage"] = battery.voltage;
    state["charging"] = battery.charging;
  }
  ChikoSettings settings = {};
  if (getChikoSettings(&settings)) {
    state["robotName"] = settings.robotName;
    state["accelerometer"]["rangeG"] = settings.accelerometerRangeG;
    state["accelerometer"]["bandwidthCode"] =
        settings.accelerometerBandwidthCode;
    state["accelerometer"]["tapThreshold"] =
        settings.accelerometerTapThreshold;
    state["settings"]["servoIdleSeconds"] = settings.servoIdleSeconds;
    state["settings"]["timezoneOffsetMinutes"] =
        settings.timezoneOffsetMinutes;
    state["settings"]["daylightOffsetMinutes"] =
        settings.daylightOffsetMinutes;
    state["settings"]["batteryMinVoltage"] = settings.batteryMinVoltage;
    state["settings"]["maxJointSpeedDegreesPerSecond"] =
        settings.maxJointSpeedDegreesPerSecond;
    JsonArray angles = state["settings"]["jointMaxAngles"].to<JsonArray>();
    for (uint8_t index = 0; index < 4; ++index) {
      angles.add(settings.jointMaxAngles[index]);
    }
    state["settings"]["powerButtonStopEnabled"] =
        settings.powerButtonStopEnabled != 0;
    state["settings"]["powerButtonSleepEnabled"] =
        settings.powerButtonSleepEnabled != 0;
    state["settings"]["powerButtonOffHoldSeconds"] =
        settings.powerButtonOffHoldSeconds;
    state["settings"]["powerButtonOnHoldSeconds"] =
        settings.powerButtonOnHoldSeconds;
    state["settings"]["statusLedEnabled"] = settings.statusLedEnabled != 0;
    state["settings"]["statusLedBrightnessPercent"] =
        settings.statusLedBrightnessPercent;
    state["settings"]["statusLedActivityEnabled"] =
        settings.statusLedActivityEnabled != 0;
    state["settings"]["accelerometerRangeG"] =
        settings.accelerometerRangeG;
    state["settings"]["accelerometerBandwidthCode"] =
        settings.accelerometerBandwidthCode;
    state["settings"]["accelerometerTapThreshold"] =
        settings.accelerometerTapThreshold;
    ChikoAlarm alarms[CHIKO_ALARM_CAPACITY] = {};
    uint8_t alarmCount = 0;
    portENTER_CRITICAL(&alarmMux);
    alarmCount = chikoAlarmCount;
    memcpy(alarms, chikoAlarms, sizeof(chikoAlarms));
    portEXIT_CRITICAL(&alarmMux);
    exportChikoAlarms(state["settings"].to<JsonObject>(), alarms, alarmCount);
  }
  if (state.overflowed()) {
    chikoLog("FIREBASE",
             "Robot state JSON document overflowed; heap %u, largest block %u.",
             static_cast<unsigned>(ESP.getFreeHeap()),
             static_cast<unsigned>(ESP.getMaxAllocHeap()));
    return false;
  }
  const size_t expectedLength = measureJson(state);
  output.clear();
  if (expectedLength == 0 ||
      expectedLength > static_cast<size_t>(UINT32_MAX)) {
    chikoLog("FIREBASE", "Robot state JSON has invalid measured length %u.",
             static_cast<unsigned>(expectedLength));
    return false;
  }
  if (!output.reserve(static_cast<unsigned int>(expectedLength))) {
    chikoLog("FIREBASE",
             "Robot state JSON buffer allocation failed at %u bytes; heap %u, largest block %u.",
             static_cast<unsigned>(expectedLength),
             static_cast<unsigned>(ESP.getFreeHeap()),
             static_cast<unsigned>(ESP.getMaxAllocHeap()));
    return false;
  }
  const size_t serializedLength = serializeJson(state, output);
  if (serializedLength != expectedLength ||
      output.length() != expectedLength) {
    chikoLog("FIREBASE",
             "Robot state JSON serialization length mismatch: measured %u, serialized %u, output %u.",
             static_cast<unsigned>(expectedLength),
             static_cast<unsigned>(serializedLength),
             static_cast<unsigned>(output.length()));
    output.clear();
    return false;
  }
  return true;
}

}  // namespace

void setChikoFaceSyncProgress(bool active, uint8_t percent) {
  portENTER_CRITICAL(&faceSyncDisplayMux);
  faceSyncDisplayPercent = percent > 100 ? 100 : percent;
  faceSyncDisplayActive = active;
  portEXIT_CRITICAL(&faceSyncDisplayMux);
}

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

void drawRobotIdPage(void) {
  char robotId[40] = {};
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr(4, 12, "ROBOT ID");
  if (getChikoFirebaseRobotId(robotId, sizeof(robotId))) {
    char firstLine[15] = {};
    char secondLine[15] = {};
    const size_t firstLineLength = strlen(robotId) < 14 ? strlen(robotId) : 14;
    memcpy(firstLine, robotId, firstLineLength);
    if (strlen(robotId) > firstLineLength) {
      strncpy(secondLine, robotId + firstLineLength, sizeof(secondLine) - 1);
    }
    u8g2.drawStr(4, 30, firstLine);
    u8g2.drawStr(4, 43, secondLine);
    u8g2.drawStr(4, 60, "Enter in cloud app");
  } else {
    u8g2.drawStr(4, 32, "ID not ready");
    if (!isChikoFirebaseConfigured()) {
      u8g2.drawStr(4, 48, "Firebase not set");
    } else if (WiFi.status() != WL_CONNECTED) {
      u8g2.drawStr(4, 48, "Connect to Wi-Fi");
    } else {
      u8g2.drawStr(4, 48, "Check cloud logs");
    }
  }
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

void drawPowerOffCountdown(uint8_t secondsRemaining, bool cancellable) {
  char countdown[2];
  snprintf(countdown, sizeof(countdown), "%u", secondsRemaining);
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr(25, 20, "Powering off in");
  u8g2.setFont(u8g2_font_courB18_tn);
  u8g2.drawStr(60, 47, countdown);
  u8g2.setFont(u8g2_font_5x8_tf);
  u8g2.drawStr(28, 62, cancellable ? "Release to cancel" : "Remote power off");
  u8g2.sendBuffer();
}

void drawFaceSyncProgress(uint8_t percent) {
  char percentage[5];
  snprintf(percentage, sizeof(percentage), "%u%%",
           static_cast<unsigned>(percent));
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr((128 - u8g2.getStrWidth("SYNCING FACES")) / 2, 13,
               "SYNCING FACES");
  u8g2.drawStr((128 - u8g2.getStrWidth(percentage)) / 2, 30, percentage);
  u8g2.drawFrame(12, 37, 104, 12);
  const uint8_t fillWidth = static_cast<uint8_t>(percent);
  if (fillWidth > 0) u8g2.drawBox(14, 39, fillWidth, 8);
  u8g2.setFont(u8g2_font_5x8_tf);
  u8g2.drawStr(39, 61, "PLEASE WAIT");
  u8g2.sendBuffer();
}

void drawFirmwareUpdateProgress(const ChikoFirmwareUpdateStatus& status) {
  char percentage[5];
  snprintf(percentage, sizeof(percentage), "%u%%",
           static_cast<unsigned>(status.progress));
  const char* phase = "Preparing update";
  if (strcmp(status.phase, "downloading") == 0) phase = "Downloading";
  else if (strcmp(status.phase, "installing") == 0) phase = "Installing";
  else if (strcmp(status.phase, "rebooting") == 0) phase = "Restarting";
  else if (strcmp(status.phase, "verifying") == 0) phase = "Verifying";
  u8g2.clearBuffer();
  u8g2.setFont(u8g2_font_6x10_tf);
  u8g2.drawStr((128 - u8g2.getStrWidth("FIRMWARE UPDATE")) / 2, 13,
               "FIRMWARE UPDATE");
  u8g2.drawStr((128 - u8g2.getStrWidth(phase)) / 2, 29, phase);
  u8g2.drawStr((128 - u8g2.getStrWidth(percentage)) / 2, 43, percentage);
  u8g2.drawFrame(12, 49, 104, 10);
  const uint8_t fillWidth = status.progress;
  if (fillWidth > 0) u8g2.drawBox(14, 51, fillWidth, 6);
  u8g2.sendBuffer();
}

bool playPaintedFace(uint8_t slot, const char* revision, bool allowFinishing,
                     uint8_t loopCount) {
  if (!paintedFaceMutex || slot >= PAINTED_FACE_SLOTS) return false;
  xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
  if (paintedFaceActive == slot || paintedFacePending == slot) {
    const PaintedFaceManifest& manifest = paintedFaceActive == slot
                                             ? paintedFaceManifest
                                             : paintedFacePendingManifest;
    const bool matches = (!revision || strcmp(revision, manifest.revision) == 0) &&
                         !(paintedFaceActive == slot &&
                           paintedFaceAnimation.isExiting() && !allowFinishing);
    if (matches && paintedFacePending == slot) {
      paintedFacePendingStop = false;
      paintedFacePendingEye = false;
    }
    xSemaphoreGive(paintedFaceMutex);
    return matches;
  }
  PaintedFaceManifest manifest = {};
  if (!pinPaintedFace(slot, &manifest)) {
    xSemaphoreGive(paintedFaceMutex);
    return false;
  }
  if (revision && strcmp(revision, manifest.revision) != 0) {
    unpinPaintedFace(slot);
    xSemaphoreGive(paintedFaceMutex);
    return false;
  }
  if (paintedFacePending >= 0)
    unpinPaintedFace(static_cast<uint8_t>(paintedFacePending));
  paintedFacePending = slot;
  paintedFacePendingManifest = manifest;
  paintedFacePendingEye = false;
  paintedFacePendingStop = false;
  paintedFacePendingLoopCount = loopCount;
  if (paintedFaceActive >= 0) paintedFaceAnimation.exit();
  xSemaphoreGive(paintedFaceMutex);
  return true;
}

void applyPaintedFaceEye(uint8_t eye, bool active, bool transient) {
  customEyeState = eye;
  customEyeStateActive = active;
  if (transient) eyeDirection = static_cast<EyeDirection>(eye);
}

void requestPaintedFaceEye(uint8_t eye, bool active, bool transient = false) {
  if (!paintedFaceMutex) {
    applyPaintedFaceEye(eye, active, transient);
    return;
  }
  xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
  if (paintedFaceActive >= 0) {
    if (paintedFacePending >= 0) {
      unpinPaintedFace(static_cast<uint8_t>(paintedFacePending));
      paintedFacePending = -1;
    }
    paintedFacePendingStop = false;
    paintedFacePendingEye = true;
    paintedFaceEye = eye;
    paintedFaceEyeActive = active;
    paintedFaceEyeTransient = transient;
    paintedFaceAnimation.exit();
  } else if (paintedFacePending >= 0) {
    paintedFacePendingStop = true;
    paintedFacePendingEye = true;
    paintedFaceEye = eye;
    paintedFaceEyeActive = active;
    paintedFaceEyeTransient = transient;
  } else {
    applyPaintedFaceEye(eye, active, transient);
  }
  xSemaphoreGive(paintedFaceMutex);
}

void stopPaintedFace() {
  requestPaintedFaceEye(LOOK_STRAIGHT, false);
}

bool updatePaintedFace() {
  if (!paintedFaceMutex) return false;
  bool stateChanged = false;
  xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
  if (paintedFaceActive < 0 && paintedFacePending >= 0) {
    paintedFaceActive = paintedFacePending;
    paintedFaceManifest = paintedFacePendingManifest;
    paintedFacePending = -1;
    stateChanged = true;
    paintedFaceAnimation.start(paintedFacePendingLoopCount);
    if (paintedFacePendingStop) {
      paintedFaceAnimation.exitAfterEntry();
      paintedFacePendingStop = false;
    }
  }
  if (paintedFaceActive >= 0) {
    const int frame = paintedFaceAnimation.advance(paintedFaceManifest, millis());
    if (frame == PaintedFaceAnimation::WAIT) {
      xSemaphoreGive(paintedFaceMutex);
      if (stateChanged) notifyChikoFirebaseStateChanged();
      return true;
    }
    if (frame == PaintedFaceAnimation::FINISHED) {
      unpinPaintedFace(static_cast<uint8_t>(paintedFaceActive));
      paintedFaceActive = -1;
      stateChanged = true;
      if (paintedFacePendingEye) {
        applyPaintedFaceEye(paintedFaceEye, paintedFaceEyeActive,
                            paintedFaceEyeTransient);
        paintedFacePendingEye = false;
      }
    } else {
      uint8_t bitmap[PAINTED_FACE_BITMAP_BYTES];
      if (!readPaintedFaceFrame(static_cast<uint8_t>(paintedFaceActive),
                                paintedFaceManifest.revision,
                                static_cast<uint8_t>(frame), bitmap)) {
        unpinPaintedFace(static_cast<uint8_t>(paintedFaceActive));
        paintedFaceActive = -1;
        stateChanged = true;
        chikoLog(LOG_TAG, "Face playback stopped after a frame read error.");
        if (paintedFacePendingEye) {
          applyPaintedFaceEye(paintedFaceEye, paintedFaceEyeActive,
                              paintedFaceEyeTransient);
          paintedFacePendingEye = false;
        }
      } else {
        u8g2.clearBuffer();
        u8g2.setDrawColor(1);
        u8g2.drawXBM(0, 0, 128, 64, bitmap);
        u8g2.sendBuffer();
      }
    }
  }
  const bool active = paintedFaceActive >= 0;
  xSemaphoreGive(paintedFaceMutex);
  if (stateChanged) notifyChikoFirebaseStateChanged();
  return active;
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
  bool paintedFaceWasVisible = false;
  bool faceSyncProgressWasVisible = false;
  bool firmwareUpdateProgressWasVisible = false;

  while (true) {
    if (displayPowerDownRequested) {
      eyes_sleep();
      u8g2.setPowerSave(true);
      displayTaskHandle = nullptr;
      vTaskDelete(nullptr);
    }
    if (displayPowerOffCountdownSeconds > 0) {
      drawPowerOffCountdown(displayPowerOffCountdownSeconds,
                            displayPowerOffCountdownCancellable);
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }

    ChikoFirmwareUpdateStatus firmwareUpdate;
    getChikoFirmwareUpdateStatus(&firmwareUpdate);
    if (firmwareUpdate.active) {
      firmwareUpdateProgressWasVisible = true;
      drawFirmwareUpdateProgress(firmwareUpdate);
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    if (firmwareUpdateProgressWasVisible) {
      firmwareUpdateProgressWasVisible = false;
      if (currentScreen == ScreenPage::Eyes) eyes_reset(true);
      lastBlink = millis();
    }

    bool faceSyncActive;
    uint8_t faceSyncPercent;
    portENTER_CRITICAL(&faceSyncDisplayMux);
    faceSyncActive = faceSyncDisplayActive;
    faceSyncPercent = faceSyncDisplayPercent;
    portEXIT_CRITICAL(&faceSyncDisplayMux);
    if (faceSyncActive) {
      faceSyncProgressWasVisible = true;
      if (currentScreen == ScreenPage::Eyes && updatePaintedFace()) {
        paintedFaceWasVisible = true;
      }
      drawFaceSyncProgress(faceSyncPercent);
      vTaskDelay(pdMS_TO_TICKS(100));
      continue;
    }
    if (faceSyncProgressWasVisible) {
      faceSyncProgressWasVisible = false;
      if (currentScreen == ScreenPage::Eyes) {
        bool activePaintedFace;
        if (paintedFaceMutex) {
          xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
          activePaintedFace = paintedFaceActive >= 0;
          if (activePaintedFace) paintedFaceAnimation.redraw();
          xSemaphoreGive(paintedFaceMutex);
        } else {
          activePaintedFace = false;
        }
        if (!activePaintedFace) eyes_reset(true);
        eyePoseVisible = false;
        customPoseVisible = false;
        lastBlink = millis();
      }
    }

    const ScreenPage screen = currentScreen;
    if (screen != lastScreen) {
      if (screen == ScreenPage::Eyes) {
        eyes_reset(true);
        if (paintedFaceMutex) {
          xSemaphoreTake(paintedFaceMutex, portMAX_DELAY);
          paintedFaceAnimation.redraw();
          xSemaphoreGive(paintedFaceMutex);
        }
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
    if (screen == ScreenPage::RobotId) {
      drawRobotIdPage();
      vTaskDelay(pdMS_TO_TICKS(500));
      continue;
    }

    if (updatePaintedFace()) {
      paintedFaceWasVisible = true;
      vTaskDelay(pdMS_TO_TICKS(20));
      continue;
    }
    if (paintedFaceWasVisible) {
      paintedFaceWasVisible = false;
      customPoseVisible = false;
      eyePoseVisible = false;
      eyes_reset(true);
      lastBlink = millis();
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
  requestPaintedFaceEye(state, true);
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
  stopPaintedFace();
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

bool customRoutineFacesAvailable(const CustomActionRoutine& routine) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    const CustomActionCommand& command = routine.commands[index];
    if (command.type == CUSTOM_ACTION_PAINTED_FACE_COMMAND) {
      PaintedFaceManifest manifest = {};
      if (!getPaintedFaceManifest(command.target, &manifest)) {
        chikoLog(LOG_TAG, "Custom action face %u is not available offline.",
                 command.target);
        return false;
      }
    }
  }
  return true;
}

bool customActFaceAvailable(int8_t faceSlot) {
  if (faceSlot < 0) return true;
  PaintedFaceManifest manifest = {};
  if (getPaintedFaceManifest(static_cast<uint8_t>(faceSlot), &manifest)) {
    return true;
  }
  chikoLog(LOG_TAG, "Act step face %d is not available offline.", faceSlot);
  return false;
}

bool routineMovesJoints(const CustomActionRoutine& routine) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    if (routine.commands[index].type == CUSTOM_ACTION_JOINT_COMMAND) return true;
  }
  return false;
}

bool actionMovesJoints(const CustomActionDefinition& action) {
  return routineMovesJoints(action.enterRoutine) ||
         routineMovesJoints(action.loopRoutine) ||
         routineMovesJoints(action.exitRoutine);
}

bool delayCustomAction(uint32_t milliseconds, bool checkStopRequest) {
  while (milliseconds > 0) {
    if (checkStopRequest && !customActionShouldContinue()) return false;
    const uint32_t delaySlice =
        milliseconds > JOINT_UPDATE_RATE ? JOINT_UPDATE_RATE : milliseconds;
    vTaskDelay(pdMS_TO_TICKS(delaySlice));
    milliseconds -= delaySlice;
  }
  return !checkStopRequest || customActionShouldContinue();
}

bool executeCustomActionRoutine(const CustomActionRoutine& routine,
                                bool checkStopRequest) {
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    if (checkStopRequest && !customActionShouldContinue()) {
      return false;
    }

    const CustomActionCommand& command = routine.commands[index];
    if (command.type == CUSTOM_ACTION_DELAY_COMMAND) {
      if (!delayCustomAction(command.delayMilliseconds, checkStopRequest))
        return false;
      continue;
    }
    if (command.type == CUSTOM_ACTION_EYES_COMMAND) {
      setCustomEyesState(command.target);
      continue;
    }
    if (command.type == CUSTOM_ACTION_PAINTED_FACE_COMMAND) {
      if (!playPaintedFace(command.target, nullptr, true)) {
        chikoLog(LOG_TAG, "Custom action face %u is unavailable or syncing.",
                 command.target);
        return false;
      }
      continue;
    }

    Joint* joint = getCustomActionJoint(command.target);
    if (joint == nullptr) {
      chikoLog(LOG_TAG, "Custom action contains an invalid joint.");
      continue;
    }
    joint->setAngle(command.angleDegrees, command.speedPercent, true,
                    command.easeInPercent, command.easeOutPercent);
    if (command.blocking != 0) {
      while (allJointsStatus()) {
        if (checkStopRequest && !customActionShouldContinue()) return false;
        vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
      }
    }
  }
  return true;
}

void executeCustomAct(const CustomActDefinition& act,
                      const CustomActionCollection& actions) {
  int8_t activeActFaceSlot = -1;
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
    if (activeActFaceSlot != step.faceSlot) {
      if (activeActFaceSlot >= 0) stopPaintedFace();
      activeActFaceSlot = -1;
    }
    if (step.faceSlot >= 0) {
      if (!playPaintedFace(static_cast<uint8_t>(step.faceSlot), nullptr, true)) {
        chikoLog(LOG_TAG, "Act step face %d is unavailable or syncing.",
                 step.faceSlot);
        break;
      }
      activeActFaceSlot = step.faceSlot;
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
    if (step.runExit != 0 || !customActionShouldContinue()) {
      executeCustomActionRoutine(action.exitRoutine, false);
    }
    if (interrupted || !customActionShouldContinue()) {
      break;
    }
    if (step.delayMilliseconds > 0) {
      if (!delayCustomAction(step.delayMilliseconds, true)) break;
    }
  }
}

void customActionTask(void*) {
  for (;;) {
    portENTER_CRITICAL(&customActionMux);
    const bool starting = customActionStarting;
    portEXIT_CRITICAL(&customActionMux);
    if (!starting) break;
    vTaskDelay(pdMS_TO_TICKS(1));
  }
  const bool isAct = activeCustomActMode;
  const bool isPreview = activeCustomPreviewMode;
  const uint8_t finiteLoopRuns = activeCustomActionLoopCount;
  if (isAct) {
    executeCustomAct(activeCustomAct, activeCustomActActions);
  } else if (isPreview) {
    executeCustomActionRoutine(activeCustomAction.enterRoutine, true);
  } else if (finiteLoopRuns > 0) {
    bool succeeded =
        executeCustomActionRoutine(activeCustomAction.enterRoutine, true);
    for (uint8_t run = 0; succeeded && run < finiteLoopRuns &&
                          customActionShouldContinue(); ++run) {
      succeeded =
          executeCustomActionRoutine(activeCustomAction.loopRoutine, true);
      if (succeeded) {
        vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
      }
    }
    executeCustomActionRoutine(activeCustomAction.exitRoutine, false);
  } else {
    bool routineSucceeded = executeCustomActionRoutine(activeCustomAction.enterRoutine, true);
    while (routineSucceeded && customActionShouldContinue()) {
      routineSucceeded = executeCustomActionRoutine(activeCustomAction.loopRoutine, true);
      vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
    }
    executeCustomActionRoutine(activeCustomAction.exitRoutine, false);
  }
  waitTillAllJointsAvailable();
  if (!isPreview || isAct || !customActionShouldContinue())
    clearCustomEyesState();

  for (;;) {
    portENTER_CRITICAL(&customActionMux);
    if (customActionResetRequested) {
      customActionResetRequested = false;
      portEXIT_CRITICAL(&customActionMux);
      setNeutralJointPose();
      continue;
    }
    runningCustomActionIndex = -1;
    runningCustomActIndex = -1;
    activeRoutineGestureFace = CUSTOM_ACTION_NO_GESTURE;
    customActionTaskHandle = nullptr;
    lastJointActivity = millis();
    customActionStopRequested = false;
    activeCustomActMode = false;
    activeCustomPreviewMode = false;
    activeCustomActionLoopCount = 0;
    portEXIT_CRITICAL(&customActionMux);
    break;
  }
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
    customActionResetRequested = false;
  }
  portEXIT_CRITICAL(&customActionMux);
  return stopping;
}

bool startCustomPreview(const CustomActionRoutine* routine,
                        const CustomActDefinition* act,
                        const CustomActionCollection* actions) {
  const bool isAct = act != nullptr;
  bool movesJoints = !isAct && routineMovesJoints(*routine);
  if (isAct) {
    for (uint8_t index = 0; index < act->stepCount; ++index) {
      CustomActionDefinition action = {};
      if (!findCustomActionByName(*actions, act->steps[index].actionName, &action))
        return false;
      const CustomActStep& step = act->steps[index];
      movesJoints = movesJoints ||
          (step.runEnter && routineMovesJoints(action.enterRoutine)) ||
          (step.loopCount && routineMovesJoints(action.loopRoutine)) ||
          routineMovesJoints(action.exitRoutine);
    }
  }
  if (movesJoints && !wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting || remoteControlStarting ||
      remoteControlTaskHandle != nullptr || walkingActionStarting ||
      danceActionStarting || chikoWalkAction.actionTaskHandle != nullptr ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      calibrationChanging ||
      (!areJointsActive() && (!jointsAutoDisabled || movesJoints))) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (isAct) {
    activeCustomAct = *act;
    activeCustomActActions = *actions;
    runningCustomActIndex = CUSTOM_ACT_MAX_ACTS;
  } else {
    activeCustomAction = {};
    activeCustomAction.enterRoutine = *routine;
    runningCustomActionIndex = CUSTOM_ACTION_MAX_ACTIONS;
  }
  activeCustomActMode = isAct;
  activeCustomPreviewMode = true;
  activeCustomActionLoopCount = 0;
  activeRoutineGestureFace = CUSTOM_ACTION_NO_GESTURE;
  customActionStarting = true;
  customActionStopRequested = false;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      customActionTask, "CustomPreview", 6144, nullptr, 1, &taskHandle, 0);
  portENTER_CRITICAL(&customActionMux);
  if (result == pdPASS) {
    customActionTaskHandle = taskHandle;
  } else {
    runningCustomActionIndex = -1;
    runningCustomActIndex = -1;
    activeCustomActMode = false;
    activeCustomPreviewMode = false;
    activeCustomActionLoopCount = 0;
    customActionStopRequested = false;
  }
  customActionStarting = false;
  portEXIT_CRITICAL(&customActionMux);
  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create preview task.");
    return false;
  }
  chikoLog(LOG_TAG, "Started custom preview.");
  return true;
}

bool previewCustomRoutine(const CustomActionRoutine& routine) {
  ChikoSettings settings = {};
  if (!getChikoSettings(&settings) || !customRoutineFacesAvailable(routine))
    return false;
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    const CustomActionCommand& command = routine.commands[index];
    if (command.type == CUSTOM_ACTION_JOINT_COMMAND &&
        abs(command.angleDegrees) > settings.jointMaxAngles[command.target])
      return false;
  }
  return startCustomPreview(&routine, nullptr, nullptr);
}

bool previewCustomAct(const CustomActDefinition& act) {
  CustomActionCollection actions = {};
  if (!getCustomActions(&actions)) return false;
  for (uint8_t index = 0; index < act.stepCount; ++index) {
    CustomActionDefinition action = {};
    const CustomActStep& step = act.steps[index];
    if (!findCustomActionByName(actions, step.actionName, &action) ||
        !customActFaceAvailable(step.faceSlot) ||
        (step.runEnter && !customRoutineFacesAvailable(action.enterRoutine)) ||
        (step.loopCount && !customRoutineFacesAvailable(action.loopRoutine)) ||
        (step.runExit && !customRoutineFacesAvailable(action.exitRoutine)))
      return false;
  }
  return startCustomPreview(nullptr, &act, &actions);
}

bool resetCustomPose(void) {
  if (!wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (!areJointsActive() || jointsPowerChanging) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0) {
    if (customActionStarting) {
      portEXIT_CRITICAL(&customActionMux);
      return false;
    }
    customActionStopRequested = true;
    customActionResetRequested = true;
    portEXIT_CRITICAL(&customActionMux);
    return true;
  }
  portEXIT_CRITICAL(&customActionMux);

  CustomActionRoutine routine = {};
  routine.commandCount = 4;
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    routine.commands[index].type = CUSTOM_ACTION_JOINT_COMMAND;
    routine.commands[index].target = index;
    routine.commands[index].speedPercent = 50;
  }
  return startCustomPreview(&routine, nullptr, nullptr);
}

bool triggerCustomAction(uint8_t index, int8_t gestureFace,
                         uint8_t loopCount) {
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
      customActionResetRequested = false;
    }
    portEXIT_CRITICAL(&customActionMux);
    return isSameAction && !customActionStarting;
  }
  portEXIT_CRITICAL(&customActionMux);

  CustomActionCollection actions;
  if (!getCustomActions(&actions) || index >= actions.count) {
    return false;
  }
  if (!customRoutineFacesAvailable(actions.actions[index].enterRoutine) ||
      !customRoutineFacesAvailable(actions.actions[index].loopRoutine) ||
      !customRoutineFacesAvailable(actions.actions[index].exitRoutine)) {
    return false;
  }

  const bool movesJoints = actionMovesJoints(actions.actions[index]);
  if (movesJoints && !wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoWalkAction.actionTaskHandle != nullptr ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      calibrationChanging ||
      (!areJointsActive() && (!jointsAutoDisabled || movesJoints))) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  activeCustomAction = actions.actions[index];
  activeCustomActMode = false;
  activeCustomPreviewMode = false;
  activeCustomActionLoopCount = loopCount;
  activeRoutineGestureFace = gestureFace;
  runningCustomActionIndex = static_cast<int8_t>(index);
  customActionStarting = true;
  customActionStopRequested = false;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      customActionTask, "CustomAction", 6144, nullptr, 1, &taskHandle, 0);

  portENTER_CRITICAL(&customActionMux);
  customActionStarting = false;
  if (result == pdPASS) {
    customActionTaskHandle = taskHandle;
  } else {
    runningCustomActionIndex = -1;
    activeRoutineGestureFace = CUSTOM_ACTION_NO_GESTURE;
    customActionStopRequested = false;
    activeCustomActionLoopCount = 0;
  }
  portEXIT_CRITICAL(&customActionMux);

  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create custom action task.");
    return false;
  }
  chikoLog(LOG_TAG, "Started custom action: %s; heap %u, block %u.",
           activeCustomAction.name, static_cast<unsigned>(ESP.getFreeHeap()),
           static_cast<unsigned>(ESP.getMaxAllocHeap()));
  return true;
}

bool triggerCustomAct(uint8_t index, int8_t gestureFace) {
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
      customActionResetRequested = false;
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
  bool movesJoints = false;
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
    const CustomActStep& step = acts.acts[index].steps[stepIndex];
    if (!customActFaceAvailable(step.faceSlot)) return false;
    movesJoints = movesJoints ||
        (step.runEnter && routineMovesJoints(action.enterRoutine)) ||
        (step.loopCount && routineMovesJoints(action.loopRoutine)) ||
        routineMovesJoints(action.exitRoutine);
    if ((step.runEnter && !customRoutineFacesAvailable(action.enterRoutine)) ||
        (step.loopCount && !customRoutineFacesAvailable(action.loopRoutine)) ||
        (step.runExit && !customRoutineFacesAvailable(action.exitRoutine))) {
      return false;
    }
  }

  if (movesJoints && !wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoWalkAction.actionTaskHandle != nullptr ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      calibrationChanging ||
      (!areJointsActive() && (!jointsAutoDisabled || movesJoints))) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  activeCustomAct = acts.acts[index];
  activeCustomActActions = actions;
  activeCustomActMode = true;
  activeCustomPreviewMode = false;
  activeRoutineGestureFace = gestureFace;
  runningCustomActIndex = static_cast<int8_t>(index);
  customActionStarting = true;
  customActionStopRequested = false;
  portEXIT_CRITICAL(&customActionMux);

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      customActionTask, "CustomAct", 6144, nullptr, 1, &taskHandle, 0);

  portENTER_CRITICAL(&customActionMux);
  customActionStarting = false;
  if (result == pdPASS) {
    customActionTaskHandle = taskHandle;
  } else {
    runningCustomActIndex = -1;
    activeCustomActMode = false;
    activeRoutineGestureFace = CUSTOM_ACTION_NO_GESTURE;
    customActionStopRequested = false;
  }
  portEXIT_CRITICAL(&customActionMux);

  if (result != pdPASS) {
    chikoLog(LOG_TAG, "Failed to create custom Act task.");
    return false;
  }
  chikoLog(LOG_TAG, "Started custom Act: %s; heap %u, block %u.",
           activeCustomAct.name, static_cast<unsigned>(ESP.getFreeHeap()),
           static_cast<unsigned>(ESP.getMaxAllocHeap()));
  return true;
}

bool consumeRoutineTap(TapFace face) {
  portENTER_CRITICAL(&customActionMux);
  const bool running = runningCustomActionIndex >= 0 ||
                       runningCustomActIndex >= 0 || customActionStarting;
  if (routineTapRequestsStop(running, customActionStarting,
                             activeRoutineGestureFace,
                             static_cast<int8_t>(face))) {
    customActionStopRequested = true;
    customActionResetRequested = false;
  }
  portEXIT_CRITICAL(&customActionMux);
  return running;
}

void runBuiltInDoubleTap(TapFace face) {
  switch (face) {
  case TOP:
    handleTopDoubleTap();
    break;
  case BOTTOM:
    handleBottomDoubleTap();
    break;
  case LEFT:
    handleLeftDoubleTap();
    break;
  case RIGHT:
    handleRightDoubleTap();
    break;
  case BACK:
    handleBackDoubleTap();
    break;
  case FRONT:
    handleFrontDoubleTap();
    break;
  default:
    chikoLog(LOG_TAG, "Ignoring invalid double-tap face.");
    break;
  }
}

bool consumeAlarmDoubleTap(void) {
  portENTER_CRITICAL(&alarmMux);
  const bool consumed = alarmPhase != AlarmPhase::Idle;
  if (alarmPhase == AlarmPhase::Waiting) alarmDismissRequested = true;
  portEXIT_CRITICAL(&alarmMux);
  return consumed;
}

void triggerDoubleTapBinding(TapFace face) {
  if (consumeAlarmDoubleTap()) return;
  WifiDoubleTapBinding binding = {};
  if (!getWifiDoubleTapBinding(static_cast<uint8_t>(face), &binding)) {
    chikoLog(LOG_TAG, "Could not read double-tap assignment; using default.");
    runBuiltInDoubleTap(face);
    return;
  }
  if (binding.type == WIFI_DOUBLE_TAP_DEFAULT) {
    runBuiltInDoubleTap(face);
    return;
  }
  if (consumeRoutineTap(face)) return;

  if (binding.type == WIFI_DOUBLE_TAP_ACTION) {
    CustomActionCollection actions = {};
    if (!getCustomActions(&actions)) return;
    for (uint8_t index = 0; index < actions.count; ++index) {
      if (strcmp(actions.actions[index].name, binding.target) == 0) {
        if (!triggerCustomAction(index, static_cast<int8_t>(face),
                                 binding.loopCount)) {
          chikoLog(LOG_TAG, "Could not start double-tap Action: %s",
                   binding.target);
        }
        return;
      }
    }
    chikoLog(LOG_TAG, "Double-tap Action is unavailable: %s", binding.target);
    return;
  }
  if (binding.type == WIFI_DOUBLE_TAP_ACT) {
    CustomActCollection acts = {};
    if (!getCustomActs(&acts)) return;
    for (uint8_t index = 0; index < acts.count; ++index) {
      if (strcmp(acts.acts[index].name, binding.target) == 0) {
        if (!triggerCustomAct(index, static_cast<int8_t>(face))) {
          chikoLog(LOG_TAG, "Could not start double-tap Act: %s",
                   binding.target);
        }
        return;
      }
    }
    chikoLog(LOG_TAG, "Double-tap Act is unavailable: %s", binding.target);
    return;
  }
  if (binding.type == WIFI_DOUBLE_TAP_FACE) {
    if (!playPaintedFace(static_cast<uint8_t>(binding.faceSlot), nullptr,
                         true, binding.loopCount)) {
      chikoLog(LOG_TAG, "Double-tap Face %d is unavailable.",
               binding.faceSlot);
      return;
    }
    currentScreen = ScreenPage::Eyes;
    return;
  }
  chikoLog(LOG_TAG, "Ignoring invalid double-tap assignment.");
}

void customTapTop(void) { triggerDoubleTapBinding(TOP); }
void customTapBottom(void) { triggerDoubleTapBinding(BOTTOM); }
void customTapLeft(void) { triggerDoubleTapBinding(LEFT); }
void customTapRight(void) { triggerDoubleTapBinding(RIGHT); }
void customTapBack(void) { triggerDoubleTapBinding(BACK); }
void customTapFront(void) { triggerDoubleTapBinding(FRONT); }

void bindCustomActionGestures(void) {
  accelerometer.attachDoubleTapToAction(
      TOP, customTapTop);
  accelerometer.attachDoubleTapToAction(
      BOTTOM, customTapBottom);
  accelerometer.attachDoubleTapToAction(
      LEFT, customTapLeft);
  accelerometer.attachDoubleTapToAction(
      RIGHT, customTapRight);
  accelerometer.attachDoubleTapToAction(BACK, customTapBack);
  accelerometer.attachDoubleTapToAction(
      FRONT, customTapFront);
}

void pollChikoAlarm(void) {
  ChikoAlarm alarms[CHIKO_ALARM_CAPACITY] = {};
  uint8_t alarmCount = 0;
  AlarmPhase phase;
  int8_t selectedIndex;
  bool dismissRequested;
  bool cancelRequested;
  portENTER_CRITICAL(&alarmMux);
  alarmCount = chikoAlarmCount;
  memcpy(alarms, chikoAlarms, sizeof(chikoAlarms));
  phase = alarmPhase;
  selectedIndex = activeAlarmIndex;
  dismissRequested = alarmDismissRequested;
  cancelRequested = alarmCancelRequested;
  alarmCancelRequested = false;
  portEXIT_CRITICAL(&alarmMux);

  if (cancelRequested) {
    stopCustomAction();
    portENTER_CRITICAL(&alarmMux);
    alarmPhase = AlarmPhase::Idle;
    activeAlarmIndex = -1;
    alarmDismissRequested = false;
    alarmRunInProgress = false;
    alarmCompletedRuns = 0;
    phase = AlarmPhase::Idle;
    selectedIndex = -1;
    portEXIT_CRITICAL(&alarmMux);
  }
  if (phase != AlarmPhase::Idle &&
      (selectedIndex < 0 ||
       selectedIndex >= static_cast<int8_t>(alarmCount))) {
    portENTER_CRITICAL(&alarmMux);
    alarmPhase = AlarmPhase::Idle;
    activeAlarmIndex = -1;
    alarmDismissRequested = false;
    alarmRunInProgress = false;
    alarmCompletedRuns = 0;
    portEXIT_CRITICAL(&alarmMux);
    phase = AlarmPhase::Idle;
  }
  ChikoAlarm alarm = {};
  if (phase != AlarmPhase::Idle) {
    alarm = alarms[selectedIndex];
    if (!alarm.enabled) {
      if (phase == AlarmPhase::Executing) stopCustomAction();
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Idle;
      activeAlarmIndex = -1;
      alarmDismissRequested = false;
      alarmRunInProgress = false;
      alarmCompletedRuns = 0;
      portEXIT_CRITICAL(&alarmMux);
      return;
    }
  }

  const auto startAlarmRun = [&alarm]() {
    bool started = false;
    if (alarm.type == WIFI_DOUBLE_TAP_ACTION) {
      CustomActionCollection actions = {};
      if (getCustomActions(&actions)) {
        for (uint8_t index = 0; index < actions.count; ++index) {
          if (strcmp(actions.actions[index].name, alarm.target) == 0) {
            started = triggerCustomAction(index, -1, alarm.runCount);
            break;
          }
        }
      }
    } else if (alarm.type == WIFI_DOUBLE_TAP_ACT) {
      CustomActCollection acts = {};
      if (getCustomActs(&acts)) {
        for (uint8_t index = 0; index < acts.count; ++index) {
          if (strcmp(acts.acts[index].name, alarm.target) == 0) {
            started = triggerCustomAct(index, -1);
            break;
          }
        }
      }
    }
    if (!started) {
      const unsigned long now = millis();
      if (alarmLastFailureLog == 0 || now - alarmLastFailureLog >= 5000UL) {
        chikoLog(LOG_TAG, "Alarm could not start its configured Action or Act.");
        alarmLastFailureLog = now;
      }
    }
    return started;
  };

  if (phase == AlarmPhase::Executing) {
    if (getRunningCustomActionIndex() >= 0 ||
        getRunningCustomActIndex() >= 0) return;
    portENTER_CRITICAL(&alarmMux);
    const bool runInProgress = alarmRunInProgress;
    if (runInProgress) {
      alarmRunInProgress = false;
      ++alarmCompletedRuns;
    }
    const uint8_t completedRuns = alarmCompletedRuns;
    portEXIT_CRITICAL(&alarmMux);
    if (runInProgress && completedRuns >= 1) {
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Waiting;
      alarmWaitStarted = millis();
      alarmDismissRequested = false;
      portEXIT_CRITICAL(&alarmMux);
      return;
    }
    if (startAlarmRun()) {
      portENTER_CRITICAL(&alarmMux);
      alarmRunInProgress = true;
      portEXIT_CRITICAL(&alarmMux);
    } else {
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Idle;
      activeAlarmIndex = -1;
      alarmDismissRequested = false;
      alarmRunInProgress = false;
      alarmCompletedRuns = 0;
      portEXIT_CRITICAL(&alarmMux);
    }
    return;
  }

  if (phase == AlarmPhase::Waiting) {
    if (dismissRequested) {
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Idle;
      activeAlarmIndex = -1;
      alarmDismissRequested = false;
      alarmRunInProgress = false;
      alarmCompletedRuns = 0;
      portEXIT_CRITICAL(&alarmMux);
      chikoLog(LOG_TAG, "Alarm dismissed by double tap.");
      return;
    }
    portENTER_CRITICAL(&alarmMux);
    const bool waitExpired = millis() - alarmWaitStarted >= 15000UL;
    if (waitExpired) {
      alarmPhase = AlarmPhase::Executing;
      alarmCompletedRuns = 0;
      alarmRunInProgress = false;
    }
    portEXIT_CRITICAL(&alarmMux);
    if (waitExpired && startAlarmRun()) {
      portENTER_CRITICAL(&alarmMux);
      alarmRunInProgress = true;
      portEXIT_CRITICAL(&alarmMux);
    } else if (waitExpired) {
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Idle;
      activeAlarmIndex = -1;
      alarmDismissRequested = false;
      portEXIT_CRITICAL(&alarmMux);
    }
    return;
  }

  struct tm localTime = {};
  if (!getLocalTime(&localTime, 10)) return;
  const uint8_t dayBit = static_cast<uint8_t>(1U << localTime.tm_wday);
  const int32_t dayKey =
      static_cast<int32_t>(localTime.tm_year) * 366 + localTime.tm_yday;
  for (uint8_t index = 0; index < alarmCount; ++index) {
    if (!alarms[index].enabled || (alarms[index].dayMask & dayBit) == 0 ||
        localTime.tm_hour != alarms[index].hour ||
        localTime.tm_min != alarms[index].minute) continue;
    portENTER_CRITICAL(&alarmMux);
    const bool alreadyTriggered = alarmLastTriggeredDay[index] == dayKey;
    if (!alreadyTriggered) {
      alarmPhase = AlarmPhase::Executing;
      activeAlarmIndex = static_cast<int8_t>(index);
      alarmDismissRequested = false;
      alarmRunInProgress = false;
      alarmCompletedRuns = 0;
    }
    portEXIT_CRITICAL(&alarmMux);
    if (alreadyTriggered) continue;
    alarm = alarms[index];
    if (startAlarmRun()) {
      portENTER_CRITICAL(&alarmMux);
      alarmLastTriggeredDay[index] = dayKey;
      alarmRunInProgress = true;
      portEXIT_CRITICAL(&alarmMux);
      chikoLog(LOG_TAG, "Scheduled alarm started.");
    } else {
      portENTER_CRITICAL(&alarmMux);
      alarmPhase = AlarmPhase::Idle;
      activeAlarmIndex = -1;
      portEXIT_CRITICAL(&alarmMux);
    }
    return;
  }
}

void handleTopDoubleTap(void) {
  if (consumeRoutineTap(TOP)) return;
  currentScreen = ScreenPage::Eyes;
  requestPaintedFaceEye(LOOK_UP, false, true);
}

void handleBottomDoubleTap(void) {
  if (consumeRoutineTap(BOTTOM)) return;
  currentScreen = ScreenPage::Eyes;
  requestPaintedFaceEye(LOOK_DOWN, false, true);
}

void handleLeftDoubleTap(void) {
  if (consumeRoutineTap(LEFT)) return;
  currentScreen = ScreenPage::Clock;
}

void handleRightDoubleTap(void) {
  if (consumeRoutineTap(RIGHT)) return;
  currentScreen = ScreenPage::Wifi;
}

void handleBackDoubleTap(void) {
  if (consumeRoutineTap(BACK)) return;
  currentScreen = ScreenPage::RobotId;
}

void handleFrontDoubleTap(void) {
  if (consumeRoutineTap(FRONT)) return;
  startDanceAction();
}

void startDanceAction(void) {
  if (!wakeIdleJoints()) return;
  portENTER_CRITICAL(&customActionMux);
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting ||
      chikoDanceAction.actionTaskHandle != nullptr || jointsPowerChanging ||
      calibrationChanging ||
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
    pollJointIdle();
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

bool motionBusyLocked(void) {
  return runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting || remoteControlStarting ||
      remoteControlTaskHandle != nullptr || walkingActionStarting ||
      chikoWalkAction.actionTaskHandle != nullptr || danceActionStarting ||
      chikoDanceAction.actionTaskHandle != nullptr || calibrationChanging;
}

bool isChikoActionActive(void) {
  portENTER_CRITICAL(&customActionMux);
  const bool active = motionBusyLocked();
  portEXIT_CRITICAL(&customActionMux);
  return active;
}

bool wakeIdleJoints(void) {
  portENTER_CRITICAL(&customActionMux);
  if (jointsPowerChanging) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (areJointsActive()) {
    lastJointActivity = millis();
    portEXIT_CRITICAL(&customActionMux);
    return true;
  }
  if (!idleJointsMayWake(jointsAutoDisabled, motionBusyLocked())) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  jointsPowerChanging = true;
  portEXIT_CRITICAL(&customActionMux);
  enable_joints();
  portENTER_CRITICAL(&customActionMux);
  jointsAutoDisabled = false;
  lastJointActivity = millis();
  jointsPowerChanging = false;
  portEXIT_CRITICAL(&customActionMux);
  chikoLog(LOG_TAG, "Joint servos re-enabled for motion.");
  return true;
}

void pollJointIdle(void) {
  ChikoSettings settings = {};
  if (!getChikoSettings(&settings)) return;
  const unsigned long now = millis();
  portENTER_CRITICAL(&customActionMux);
  if (jointsPowerChanging || motionBusyLocked() || allJointsStatus()) {
    lastJointActivity = now;
    portEXIT_CRITICAL(&customActionMux);
    return;
  }
  if (!areJointsActive() ||
      !jointIdleExpired(now, lastJointActivity, settings.servoIdleSeconds)) {
    portEXIT_CRITICAL(&customActionMux);
    return;
  }
  jointsPowerChanging = true;
  portEXIT_CRITICAL(&customActionMux);
  disable_joints();
  portENTER_CRITICAL(&customActionMux);
  jointsAutoDisabled = true;
  jointsPowerChanging = false;
  portEXIT_CRITICAL(&customActionMux);
  chikoLog(LOG_TAG, "Joint servos disabled after idle timeout.");
}

bool beginCalibrationChange(void) {
  if (!wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (jointsPowerChanging || motionBusyLocked() || !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  calibrationChanging = true;
  portEXIT_CRITICAL(&customActionMux);
  return true;
}

void endCalibrationChange(void) {
  portENTER_CRITICAL(&customActionMux);
  lastJointActivity = millis();
  calibrationChanging = false;
  portEXIT_CRITICAL(&customActionMux);
}

bool setWifiJointPower(bool enabled) {
  portENTER_CRITICAL(&customActionMux);
  if (jointsPowerChanging) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  if (areJointsActive() == enabled) {
    if (!enabled) jointsAutoDisabled = false;
    portEXIT_CRITICAL(&customActionMux);
    return true;
  }
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || chikoWalkAction.actionTaskHandle != nullptr ||
      danceActionStarting || chikoDanceAction.actionTaskHandle != nullptr ||
      calibrationChanging) {
    portEXIT_CRITICAL(&customActionMux);
    return false;
  }
  jointsPowerChanging = true;
  portEXIT_CRITICAL(&customActionMux);

  if (allJointsStatus()) {
    portENTER_CRITICAL(&customActionMux);
    jointsAutoDisabled = false;
    lastJointActivity = millis();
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

  if (command != RemoteCommand::Stop && !wakeIdleJoints()) return false;
  portENTER_CRITICAL(&customActionMux);
  if (command == RemoteCommand::Stop && jointsAutoDisabled &&
      !jointsPowerChanging && !areJointsActive()) {
    portEXIT_CRITICAL(&customActionMux);
    return true;
  }
  if (runningCustomActionIndex >= 0 || runningCustomActIndex >= 0 ||
      customActionStarting ||
      remoteControlStarting || remoteControlTaskHandle != nullptr ||
      walkingActionStarting || danceActionStarting || jointsPowerChanging ||
      calibrationChanging ||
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
                     !jointsPowerChanging && !calibrationChanging &&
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

void powerDownAfterCountdown(bool cancelOnButtonRelease) {
  stopCustomAction();
  stopChikoActionsAndWait();
  while (getRunningCustomActionIndex() >= 0 ||
         getRunningCustomActIndex() >= 0) {
    delay(10);
  }
  displayPowerOffCountdownCancellable = cancelOnButtonRelease;
  for (uint8_t secondsRemaining = 3; secondsRemaining > 0;
       --secondsRemaining) {
    displayPowerOffCountdownSeconds = secondsRemaining;
    const unsigned long countdownStart = millis();
    while (millis() - countdownStart < 1000UL) {
      if (cancelOnButtonRelease &&
          digitalRead(POWER_BUTTON_PIN) != HIGH) {
        displayPowerOffCountdownSeconds = 0;
        chikoLog(LOG_TAG, "Power-off countdown cancelled.");
        return;
      }
      pollJointIdle();
      delay(10);
    }
  }
  displayPowerOffCountdownSeconds = 0;
  displayPowerDownRequested = true;
  while (displayTaskHandle != nullptr) {
    delay(10);
  }
  goToDeepSleep();
}

void handlePowerButtonPress() {
  const unsigned long buttonPressStart = millis();
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    chikoLog(LOG_TAG, "Could not read power-button settings.");
    return;
  }
  if (settings.powerButtonStopEnabled) {
    if (stopCustomAction()) chikoLog(LOG_TAG, "Power button requested a routine stop.");
    stopChikoActionsAndWait();
  }
  if (!settings.powerButtonSleepEnabled) {
    return;
  }

  const unsigned long holdTimeMs =
      static_cast<unsigned long>(settings.powerButtonOffHoldSeconds) * 1000UL;
  while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
    if (millis() - buttonPressStart >= holdTimeMs) {
      chikoLog(LOG_TAG, "Power-off countdown started.");
      powerDownAfterCountdown(true);
      return;
    }
    pollJointIdle();
    delay(10);
  }
}

void pollChikoPowerButton(void) {
  pollJointIdle();
  portENTER_CRITICAL(&deviceCommandMux);
  const bool remotePowerOff = remotePowerOffRequested;
  remotePowerOffRequested = false;
  portEXIT_CRITICAL(&deviceCommandMux);
  if (remotePowerOff) {
    powerDownAfterCountdown(false);
    return;
  }
  if (digitalRead(POWER_BUTTON_PIN) == HIGH) {
    handlePowerButtonPress();
    while (digitalRead(POWER_BUTTON_PIN) == HIGH) {
      pollJointIdle();
      delay(20);
    }
  }
  delay(20);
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
  Serial.println("Hardware diagnostics:");
  Serial.printf("  Chip: %s, revision %u, cores %u\n", ESP.getChipModel(),
                static_cast<unsigned>(ESP.getChipRevision()),
                static_cast<unsigned>(ESP.getChipCores()));
  Serial.printf("  CPU: %u MHz, flash: %u bytes, SDK: %s\n",
                static_cast<unsigned>(ESP.getCpuFreqMHz()),
                static_cast<unsigned>(ESP.getFlashChipSize()),
                ESP.getSdkVersion());
  initializeChikoSettings();
  pinMode(POWER_BUTTON_PIN, INPUT_PULLDOWN);
  ChikoSettings powerButtonSettings;
  const bool wokeFromPowerButton =
      esp_sleep_get_wakeup_cause() == ESP_SLEEP_WAKEUP_EXT0;
  if (wokeFromPowerButton) {
    chikoLog(LOG_TAG,"Hello Again!");
    if (getChikoSettings(&powerButtonSettings)) {
      const unsigned long wakeHoldTimeMs =
          static_cast<unsigned long>(
              powerButtonSettings.powerButtonOnHoldSeconds) *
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
  paintedFaceMutex = xSemaphoreCreateMutex();
  if (!paintedFaceMutex) chikoLog(LOG_TAG, "Could not create face playback mutex.");
  if (!initializePaintedFaces()) chikoLog(LOG_TAG, "Offline face storage unavailable.");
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

  ChikoSettings accelerometerSettings = {};
  if (!getChikoSettings(&accelerometerSettings)) {
    chikoLog("ACCEL", "Could not load sensor settings; using defaults.");
    accelerometerSettings.accelerometerRangeG = 2;
    accelerometerSettings.accelerometerBandwidthCode = 12;
    accelerometerSettings.accelerometerTapThreshold = 2;
    accelerometer.initialize(2, 12, 2, &accelerometerStartupDiagnostics);
  } else {
    accelerometer.initialize(
        accelerometerSettings.accelerometerRangeG,
        accelerometerSettings.accelerometerBandwidthCode,
        accelerometerSettings.accelerometerTapThreshold,
        &accelerometerStartupDiagnostics);
  }
  const float accelerationMagnitude = sqrtf(
      accelerometerStartupDiagnostics.xG *
          accelerometerStartupDiagnostics.xG +
      accelerometerStartupDiagnostics.yG *
          accelerometerStartupDiagnostics.yG +
      accelerometerStartupDiagnostics.zG *
          accelerometerStartupDiagnostics.zG);
  const char* accelerometerModel =
      accelerometerModelForChipId(accelerometerStartupDiagnostics.chipId);
  Serial.printf(
      "Accelerometer: %s at 0x18, chip ID 0x%02X, status %s; "
      "X %.2f g, Y %.2f g, Z %.2f g (magnitude %.2f g)\n",
      accelerometerModel,
      accelerometerStartupDiagnostics.chipId,
      accelerometerStartupDiagnostics.working ? "working" : "not responding",
      accelerometerStartupDiagnostics.xG,
      accelerometerStartupDiagnostics.yG,
      accelerometerStartupDiagnostics.zG, accelerationMagnitude);
  Serial.printf(
      "Accelerometer tuning: range ±%u g, bandwidth code %u, "
      "double-tap threshold %u\n",
      accelerometerSettings.accelerometerRangeG,
      accelerometerSettings.accelerometerBandwidthCode,
      accelerometerSettings.accelerometerTapThreshold);
  accelerometer.attachDoubleTapToAction(TOP, handleTopDoubleTap);
  accelerometer.attachDoubleTapToAction(BOTTOM, handleBottomDoubleTap);
  accelerometer.attachDoubleTapToAction(LEFT, handleLeftDoubleTap);
  accelerometer.attachDoubleTapToAction(RIGHT, handleRightDoubleTap);
  accelerometer.attachDoubleTapToAction(BACK, handleBackDoubleTap);
  accelerometer.attachDoubleTapToAction(FRONT, handleFrontDoubleTap);
  bindCustomActionGestures();

    initialize_Wifi();
    chikoLog(LOG_TAG,"WiFi Initialized.");

    delay(1000);
    initialize_SystemClock();
    initializeChikoFirebase(processFirebaseCommand, applyFirebaseConfig,
                            exportFirebaseState, exportFirebaseConfig,
                            completeFirebaseCommand);

    portENTER_CRITICAL(&customActionMux);
    lastJointActivity = millis();
    portEXIT_CRITICAL(&customActionMux);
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



