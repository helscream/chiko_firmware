#include "chiko_custom_actions.h"

#include <Arduino.h>
#include <Preferences.h>
#include <stdlib.h>
#include <string.h>

#include "chiko_BMA250.h"
#include "chiko_logs.h"
#include "chiko_painted_faces.h"

namespace {

const char LOG_TAG[] = "CUSTOM_ACTIONS";
const uint8_t CUSTOM_ACTIONS_VERSION = 1;
const char CUSTOM_ACTIONS_NAMESPACE[] = "chiko_actions";
const char CUSTOM_ACTIONS_KEY[] = "actions";
const uint8_t CUSTOM_ACTS_VERSION = 2;
const uint8_t LEGACY_CUSTOM_ACTS_VERSION = 1;
const char CUSTOM_ACTS_NAMESPACE[] = "chiko_acts";
const char CUSTOM_ACTS_KEY[] = "acts";
portMUX_TYPE actionsMux = portMUX_INITIALIZER_UNLOCKED;
CustomActionCollection currentActions = {};
bool actionsInitialized = false;
portMUX_TYPE actsMux = portMUX_INITIALIZER_UNLOCKED;
CustomActCollection currentActs = {};
bool actsInitialized = false;

struct StoredCustomActions {
  uint8_t version;
  CustomActionCollection actions;
};

struct StoredCustomActs {
  uint8_t version;
  CustomActCollection acts;
};

struct LegacyCustomActStep {
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t loopCount;
  uint8_t runEnter;
  uint8_t runExit;
};

struct LegacyCustomActDefinition {
  char name[CUSTOM_ACT_NAME_CAPACITY];
  uint8_t stepCount;
  LegacyCustomActStep steps[CUSTOM_ACT_MAX_STEPS];
};

struct LegacyCustomActCollection {
  uint8_t count;
  LegacyCustomActDefinition acts[CUSTOM_ACT_MAX_ACTS];
};

struct LegacyStoredCustomActs {
  uint8_t version;
  LegacyCustomActCollection acts;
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
    } else if (command.type == CUSTOM_ACTION_PAINTED_FACE_COMMAND) {
      if (command.target >= PAINTED_FACE_SLOTS || command.blocking != 0) {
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
  Preferences preferences;
  if (!preferences.begin(CUSTOM_ACTIONS_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open custom actions; using an empty list.");
    portENTER_CRITICAL(&actionsMux);
    memset(&currentActions, 0, sizeof(currentActions));
    actionsInitialized = true;
    portEXIT_CRITICAL(&actionsMux);
    return false;
  }

  bool loaded = false;
  StoredCustomActions* stored = nullptr;
  const size_t storedSize = preferences.getBytesLength(CUSTOM_ACTIONS_KEY);
  if (storedSize == sizeof(StoredCustomActions)) {
    stored = static_cast<StoredCustomActions*>(
        malloc(sizeof(StoredCustomActions)));
    if (stored == nullptr) {
      chikoLog(LOG_TAG, "Not enough memory to load custom actions.");
      preferences.end();
      return false;
    }
    memset(stored, 0, sizeof(*stored));
    if (preferences.getBytes(CUSTOM_ACTIONS_KEY, stored, sizeof(*stored)) ==
            sizeof(*stored) &&
        stored->version == CUSTOM_ACTIONS_VERSION &&
        isValidCustomActionCollection(stored->actions)) {
      loaded = true;
    } else {
      chikoLog(LOG_TAG, "Stored custom actions are invalid; using an empty list.");
    }
  } else if (storedSize != 0) {
    chikoLog(LOG_TAG, "Stored custom actions have an unsupported size.");
  }
  preferences.end();

  portENTER_CRITICAL(&actionsMux);
  if (loaded) {
    currentActions = stored->actions;
  } else {
    memset(&currentActions, 0, sizeof(currentActions));
  }
  actionsInitialized = true;
  portEXIT_CRITICAL(&actionsMux);
  free(stored);
  return true;
}

bool getCustomActions(CustomActionCollection* actions) {
  if (actions == nullptr) {
    return false;
  }
  portENTER_CRITICAL(&actionsMux);
  const bool needsInitialization = !actionsInitialized;
  portEXIT_CRITICAL(&actionsMux);
  if (needsInitialization && !initializeCustomActions()) {
    return false;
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

bool isValidCustomActCollection(const CustomActCollection& acts) {
  if (acts.count > CUSTOM_ACT_MAX_ACTS) {
    return false;
  }
  for (uint8_t index = 0; index < acts.count; ++index) {
    const CustomActDefinition& act = acts.acts[index];
    if (!isValidName(act.name) || act.stepCount == 0 ||
        act.stepCount > CUSTOM_ACT_MAX_STEPS) {
      return false;
    }
    for (uint8_t stepIndex = 0; stepIndex < act.stepCount; ++stepIndex) {
      const CustomActStep& step = act.steps[stepIndex];
      if (!isValidName(step.actionName) ||
          step.loopCount > CUSTOM_ACT_MAX_LOOP_COUNT || step.runEnter > 1 ||
          step.runExit > 1 || step.faceSlot < -1 ||
          step.faceSlot >= PAINTED_FACE_SLOTS) {
        return false;
      }
    }
    for (uint8_t other = index + 1; other < acts.count; ++other) {
      if (strcmp(act.name, acts.acts[other].name) == 0) {
        return false;
      }
    }
  }
  return true;
}

bool initializeCustomActs(void) {
  Preferences preferences;
  if (!preferences.begin(CUSTOM_ACTS_NAMESPACE, true)) {
    chikoLog(LOG_TAG, "Could not open custom Acts; using an empty list.");
    portENTER_CRITICAL(&actsMux);
    memset(&currentActs, 0, sizeof(currentActs));
    actsInitialized = true;
    portEXIT_CRITICAL(&actsMux);
    return false;
  }

  bool loaded = false;
  bool migrated = false;
  CustomActCollection loadedActs = {};
  StoredCustomActs* stored = nullptr;
  const size_t storedSize = preferences.getBytesLength(CUSTOM_ACTS_KEY);
  if (storedSize == sizeof(StoredCustomActs)) {
    stored = static_cast<StoredCustomActs*>(malloc(sizeof(StoredCustomActs)));
    if (stored == nullptr) {
      chikoLog(LOG_TAG, "Not enough memory to load custom Acts.");
      preferences.end();
      return false;
    }
    memset(stored, 0, sizeof(*stored));
    if (preferences.getBytes(CUSTOM_ACTS_KEY, stored, sizeof(*stored)) ==
            sizeof(*stored) &&
        stored->version == CUSTOM_ACTS_VERSION &&
        isValidCustomActCollection(stored->acts)) {
      loaded = true;
      loadedActs = stored->acts;
    } else {
      chikoLog(LOG_TAG, "Stored custom Acts are invalid; using an empty list.");
    }
  } else if (storedSize == sizeof(LegacyStoredCustomActs)) {
    LegacyStoredCustomActs* legacy =
        static_cast<LegacyStoredCustomActs*>(
            malloc(sizeof(LegacyStoredCustomActs)));
    if (legacy == nullptr) {
      chikoLog(LOG_TAG, "Not enough memory to migrate custom Acts.");
      preferences.end();
      return false;
    }
    memset(legacy, 0, sizeof(*legacy));
    if (preferences.getBytes(CUSTOM_ACTS_KEY, legacy, sizeof(*legacy)) ==
            sizeof(*legacy) &&
        legacy->version == LEGACY_CUSTOM_ACTS_VERSION &&
        legacy->acts.count <= CUSTOM_ACT_MAX_ACTS) {
      bool validLegacy = true;
      loadedActs.count = legacy->acts.count;
      for (uint8_t actIndex = 0; actIndex < legacy->acts.count; ++actIndex) {
        const LegacyCustomActDefinition& oldAct = legacy->acts.acts[actIndex];
        CustomActDefinition& act = loadedActs.acts[actIndex];
        memcpy(act.name, oldAct.name, sizeof(act.name));
        if (oldAct.stepCount > CUSTOM_ACT_MAX_STEPS) {
          validLegacy = false;
          break;
        }
        act.stepCount = oldAct.stepCount;
        for (uint8_t stepIndex = 0; stepIndex < oldAct.stepCount; ++stepIndex) {
          const LegacyCustomActStep& oldStep = oldAct.steps[stepIndex];
          CustomActStep& step = act.steps[stepIndex];
          memcpy(step.actionName, oldStep.actionName, sizeof(step.actionName));
          step.loopCount = oldStep.loopCount;
          step.runEnter = oldStep.runEnter;
          step.runExit = oldStep.runExit;
          step.faceSlot = -1;
        }
      }
      if (validLegacy && isValidCustomActCollection(loadedActs)) {
        loaded = true;
        migrated = true;
      }
    }
    free(legacy);
    if (!loaded) {
      chikoLog(LOG_TAG, "Legacy custom Acts are invalid; using an empty list.");
    }
  } else if (storedSize != 0) {
    chikoLog(LOG_TAG, "Stored custom Acts have an unsupported size.");
  }
  preferences.end();

  portENTER_CRITICAL(&actsMux);
  if (loaded) {
    currentActs = loadedActs;
  } else {
    memset(&currentActs, 0, sizeof(currentActs));
  }
  actsInitialized = true;
  portEXIT_CRITICAL(&actsMux);
  free(stored);
  if (migrated && !saveCustomActs(&loadedActs)) {
    chikoLog(LOG_TAG, "Could not persist migrated custom Acts; will retry next boot.");
  }
  return true;
}

bool getCustomActs(CustomActCollection* acts) {
  if (acts == nullptr) {
    return false;
  }
  portENTER_CRITICAL(&actsMux);
  const bool needsInitialization = !actsInitialized;
  portEXIT_CRITICAL(&actsMux);
  if (needsInitialization && !initializeCustomActs()) {
    return false;
  }

  portENTER_CRITICAL(&actsMux);
  *acts = currentActs;
  portEXIT_CRITICAL(&actsMux);
  return true;
}

bool saveCustomActs(const CustomActCollection* acts) {
  if (acts == nullptr || !isValidCustomActCollection(*acts)) {
    return false;
  }

  StoredCustomActs* stored =
      static_cast<StoredCustomActs*>(malloc(sizeof(StoredCustomActs)));
  if (stored == nullptr) {
    chikoLog(LOG_TAG, "Not enough memory to save custom Acts.");
    return false;
  }
  memset(stored, 0, sizeof(*stored));
  stored->version = CUSTOM_ACTS_VERSION;
  stored->acts = *acts;

  Preferences preferences;
  if (!preferences.begin(CUSTOM_ACTS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open custom Acts for writing.");
    free(stored);
    return false;
  }
  const bool saved =
      preferences.putBytes(CUSTOM_ACTS_KEY, stored, sizeof(*stored)) ==
      sizeof(*stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write custom Acts.");
    free(stored);
    return false;
  }

  portENTER_CRITICAL(&actsMux);
  currentActs = stored->acts;
  actsInitialized = true;
  portEXIT_CRITICAL(&actsMux);
  free(stored);
  return true;
}
