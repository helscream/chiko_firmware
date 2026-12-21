#ifndef CHIKO_CUSTOM_ACTIONS_H
#define CHIKO_CUSTOM_ACTIONS_H

#include <stddef.h>
#include <stdint.h>

#include "chiko_definations.h"

constexpr uint8_t CUSTOM_ACTION_MAX_ACTIONS = 6;
constexpr uint8_t CUSTOM_ACTION_MAX_COMMANDS = 12;
constexpr size_t CUSTOM_ACTION_NAME_CAPACITY = 25;
constexpr int8_t CUSTOM_ACTION_NO_GESTURE = -1;
constexpr uint8_t CUSTOM_ACT_MAX_ACTS = 6;
constexpr uint8_t CUSTOM_ACT_MAX_STEPS = 12;
constexpr uint8_t CUSTOM_ACT_MAX_LOOP_COUNT = 100;
constexpr size_t CUSTOM_ACT_NAME_CAPACITY = 25;

enum CustomActionCommandType : uint8_t {
  CUSTOM_ACTION_JOINT_COMMAND,
  CUSTOM_ACTION_EYES_COMMAND,
  CUSTOM_ACTION_PAINTED_FACE_COMMAND,
  CUSTOM_ACTION_DELAY_COMMAND
};

enum CustomActionEyeTarget : uint8_t {
  CUSTOM_ACTION_EYE_HAPPY = LOOK_DOWN + 1,
  CUSTOM_ACTION_EYE_SLEEPY,
  CUSTOM_ACTION_EYE_BLINK
};

struct CustomActionCommand {
  uint8_t type;
  uint8_t target;
  int8_t angleDegrees;
  uint8_t speedPercent;
  uint8_t easeInPercent;
  uint8_t easeOutPercent;
  uint8_t blocking;
  uint32_t delayMilliseconds;
};

struct CustomActionRoutine {
  uint8_t commandCount;
  CustomActionCommand commands[CUSTOM_ACTION_MAX_COMMANDS];
};

struct CustomActionDefinition {
  char name[CUSTOM_ACTION_NAME_CAPACITY];
  int8_t gestureFace;
  CustomActionRoutine enterRoutine;
  CustomActionRoutine loopRoutine;
  CustomActionRoutine exitRoutine;
};

struct CustomActionCollection {
  uint8_t count;
  CustomActionDefinition actions[CUSTOM_ACTION_MAX_ACTIONS];
};

struct CustomActStep {
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t loopCount;
  uint8_t runEnter;
  uint8_t runExit;
  int8_t faceSlot;
  uint32_t delayMilliseconds;
};

struct CustomActDefinition {
  char name[CUSTOM_ACT_NAME_CAPACITY];
  uint8_t stepCount;
  CustomActStep steps[CUSTOM_ACT_MAX_STEPS];
};

struct CustomActCollection {
  uint8_t count;
  CustomActDefinition acts[CUSTOM_ACT_MAX_ACTS];
};

bool initializeCustomActions(void);
bool getCustomActions(CustomActionCollection* actions);
bool saveCustomActions(const CustomActionCollection* actions);
bool isValidCustomActionCollection(const CustomActionCollection& actions);
bool initializeCustomActs(void);
bool getCustomActs(CustomActCollection* acts);
bool saveCustomActs(const CustomActCollection* acts);
bool isValidCustomActCollection(const CustomActCollection& acts);

#endif
