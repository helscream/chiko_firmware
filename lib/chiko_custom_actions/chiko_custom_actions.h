#ifndef CHIKO_CUSTOM_ACTIONS_H
#define CHIKO_CUSTOM_ACTIONS_H

#include <stddef.h>
#include <stdint.h>

#include "chiko_definations.h"

constexpr uint8_t CUSTOM_ACTION_MAX_ACTIONS = 6;
constexpr uint8_t CUSTOM_ACTION_MAX_COMMANDS = 12;
constexpr size_t CUSTOM_ACTION_NAME_CAPACITY = 25;
constexpr int8_t CUSTOM_ACTION_NO_GESTURE = -1;

enum CustomActionCommandType : uint8_t {
  CUSTOM_ACTION_JOINT_COMMAND,
  CUSTOM_ACTION_EYES_COMMAND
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
  uint8_t blocking;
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

bool initializeCustomActions(void);
bool getCustomActions(CustomActionCollection* actions);
bool saveCustomActions(const CustomActionCollection* actions);
bool isValidCustomActionCollection(const CustomActionCollection& actions);

#endif
