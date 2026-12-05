#include "chiko_custom_actions.h"

#include <Arduino.h>
#include <Preferences.h>
#include <string.h>

#include "chiko_BMA250.h"
#include "chiko_logs.h"

namespace {

const char LOG_TAG[] = "CUSTOM_ACTIONS";
const uint8_t CUSTOM_ACTIONS_VERSION = 1;
const char CUSTOM_ACTIONS_NAMESPACE[] = "chiko_actions";
const char CUSTOM_ACTIONS_KEY[] = "actions";
portMUX_TYPE actionsMux = portMUX_INITIALIZER_UNLOCKED;
CustomActionCollection currentActions = {};
bool actionsInitialized = false;

struct StoredCustomActions {
  uint8_t version;
  CustomActionCollection actions;
};

size_t boundedLength(const char* value, size_t capacity) {
  size_t length = 0;
  while (length < capacity && value[length] != '\0') {
    ++length;
  }
  return length;
}

bool isValidName(const char* name) {
  const size_t length = boundedLength(name, CUSTOM_ACTION_NAME_CAPACITY);
  if (length == 0 || length >= CUSTOM_ACTION_NAME_CAPACITY) {
    return false;
  }
  for (size_t index = 0; index < length; ++index) {
    const char character = name[index];
    if (!((character >= 'A' && character <= 'Z') ||
          (character >= 'a' && character <= 'z') ||
          (character >= '0' && character <= '9') || character == ' ' ||
          character == '-' || character == '_')) {
      return false;
    }
  }
  return true;
}

bool isValidRoutine(const CustomActionRoutine& routine) {
  if (routine.commandCount > CUSTOM_ACTION_MAX_COMMANDS) {
    return false;
  }
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    const CustomActionCommand& command = routine.commands[index];
    if (command.type == CUSTOM_ACTION_JOINT_COMMAND) {
      if (command.target > RIGHTLEG || command.angleDegrees < -90 ||
          command.angleDegrees > 90 || command.speedPercent == 0 ||
          command.speedPercent > 100 || command.blocking > 1) {
        return false;
      }
    } else if (command.type == CUSTOM_ACTION_EYES_COMMAND) {
      if (command.target > CUSTOM_ACTION_EYE_BLINK || command.blocking != 0) {
        return false;
      }
    } else {
      return false;
    }
  }
  return true;
}

}  // namespace

bool isValidCustomActionCollection(const CustomActionCollection& actions) {
  if (actions.count > CUSTOM_ACTION_MAX_ACTIONS) {
    return false;
  }
  for (uint8_t index = 0; index < actions.count; ++index) {
    const CustomActionDefinition& action = actions.actions[index];
    if (!isValidName(action.name) ||
        action.gestureFace < CUSTOM_ACTION_NO_GESTURE ||
        action.gestureFace > FRONT ||
        !isValidRoutine(action.enterRoutine) ||
        !isValidRoutine(action.loopRoutine) ||
        !isValidRoutine(action.exitRoutine)) {
      return false;
    }
    for (uint8_t other = index + 1; other < actions.count; ++other) {
      if (strcmp(action.name, actions.actions[other].name) == 0 ||
          (action.gestureFace != CUSTOM_ACTION_NO_GESTURE &&
           action.gestureFace == actions.actions[other].gestureFace)) {
        return false;
      }
    }
  }
  return true;
}

bool initializeCustomActions(void) {
  CustomActionCollection loaded = {};
  Preferences preferences;
  if (!preferences.begin(CUSTOM_ACTIONS_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open custom actions; using an empty list.");
    portENTER_CRITICAL(&actionsMux);
    currentActions = loaded;
    actionsInitialized = true;
    portEXIT_CRITICAL(&actionsMux);
    return false;
  }

  const size_t storedSize = preferences.getBytesLength(CUSTOM_ACTIONS_KEY);
  if (storedSize == sizeof(StoredCustomActions)) {
    StoredCustomActions stored = {};
    if (preferences.getBytes(CUSTOM_ACTIONS_KEY, &stored, sizeof(stored)) ==
            sizeof(stored) &&
        stored.version == CUSTOM_ACTIONS_VERSION &&
        isValidCustomActionCollection(stored.actions)) {
      loaded = stored.actions;
    } else {
      chikoLog(LOG_TAG, "Stored custom actions are invalid; using an empty list.");
    }
  } else if (storedSize != 0) {
    chikoLog(LOG_TAG, "Stored custom actions have an unsupported size.");
  }
  preferences.end();

  portENTER_CRITICAL(&actionsMux);
  currentActions = loaded;
  actionsInitialized = true;
  portEXIT_CRITICAL(&actionsMux);
  return true;
}

bool getCustomActions(CustomActionCollection* actions) {
  if (actions == nullptr) {
    return false;
  }
  portENTER_CRITICAL(&actionsMux);
  const bool needsInitialization = !actionsInitialized;
  portEXIT_CRITICAL(&actionsMux);
  if (needsInitialization) {
    initializeCustomActions();
  }

  portENTER_CRITICAL(&actionsMux);
  *actions = currentActions;
  portEXIT_CRITICAL(&actionsMux);
  return true;
}

bool saveCustomActions(const CustomActionCollection* actions) {
  if (actions == nullptr || !isValidCustomActionCollection(*actions)) {
    return false;
  }

  StoredCustomActions stored = {};
  stored.version = CUSTOM_ACTIONS_VERSION;
  stored.actions = *actions;

  Preferences preferences;
  if (!preferences.begin(CUSTOM_ACTIONS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open custom actions for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(CUSTOM_ACTIONS_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write custom actions to NVS.");
    return false;
  }

  portENTER_CRITICAL(&actionsMux);
  currentActions = stored.actions;
  actionsInitialized = true;
  portEXIT_CRITICAL(&actionsMux);
  return true;
}
