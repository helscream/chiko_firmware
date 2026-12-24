#include "chiko_joint.h"

#include "chiko_settings.h"
#include "chiko_logs.h"
#include "joint_motion_policy.h"

#include <math.h>

Joint *LFJ, *LLJ, *RFJ, *RLJ;
Preferences jointOffsets;
static portMUX_TYPE jointOffsetMux = portMUX_INITIALIZER_UNLOCKED;
static SemaphoreHandle_t servoOutputMutex = nullptr;
static bool servoOutputsEnabled = false;


void loadJointsOffsets(void) {
  jointOffsets.begin("offsets", true);  //opening the Joint offset seetings as readonly mode
  LFJ->JointOffset = jointOffsets.getFloat("LF_OFFSET", 0);
  LLJ->JointOffset = jointOffsets.getFloat("LL_OFFSET", 0);
  RFJ->JointOffset = jointOffsets.getFloat("RF_OFFSET", 0);
  RLJ->JointOffset = jointOffsets.getFloat("RL_OFFSET", 0);
  jointOffsets.end();
}

static bool saveSingleJointOffset(SelectedJoint joint, float offset) {
  const char* key = nullptr;
  switch (joint) {
  case LEFTFOOT:
    key = "LF_OFFSET";
    break;
  case LEFTLEG:
    key = "LL_OFFSET";
    break;
  case RIGHTFOOT:
    key = "RF_OFFSET";
    break;
  case RIGHTLEG:
    key = "RL_OFFSET";
    break;
  default:
    return false;
  }

  if (!jointOffsets.begin("offsets", false)) return false;
  const bool saved = jointOffsets.putFloat(key, offset) == sizeof(float);
  jointOffsets.end();
  return saved;
}

float getJointOffset(SelectedJoint JN){
  Joint *joint = nullptr;
  switch (JN)
  {
  case LEFTFOOT:
    joint = LFJ;
    break;
  case LEFTLEG:
    joint = LLJ;
    break;
  case RIGHTFOOT:
    joint = RFJ;
    break;
  case RIGHTLEG:
    joint = RLJ;
    break;
  default:
    return 0;
  }
  if (joint == nullptr) return 0;

  portENTER_CRITICAL(&jointOffsetMux);
  const float offset = joint->JointOffset;
  portEXIT_CRITICAL(&jointOffsetMux);
  return offset;
}

bool applyJointOffset(SelectedJoint JN, float offset) {
  Joint *joint = nullptr;
  switch (JN)
  {
  case LEFTFOOT:
    joint = LFJ;
    break;
  case LEFTLEG:
    joint = LLJ;
    break;
  case RIGHTFOOT:
    joint = RFJ;
    break;
  case RIGHTLEG:
    joint = RLJ;
    break;
  default:
    return false;
  }
  if (joint == nullptr) return false;

  // Avoid a second LEDC writer; the joint task applies this on its next 20 ms tick.
  portENTER_CRITICAL(&jointOffsetMux);
  joint->JointOffset = offset;
  portEXIT_CRITICAL(&jointOffsetMux);
  return true;
}

bool persistJointOffset(SelectedJoint JN, float offset) {
  return saveSingleJointOffset(JN, offset);
}

bool setJointOffset(SelectedJoint JN,float offset){
  if (!applyJointOffset(JN, offset)) return false;
  return persistJointOffset(JN, offset);
}

void initialize_joints(Joint *LeftFootJoint, Joint *LeftLegJoint, Joint *RightFootJoint, Joint *RightLegJoint) {

  if (LeftFootJoint == nullptr || LeftLegJoint == nullptr ||
      RightFootJoint == nullptr || RightLegJoint == nullptr) {
    chikoLog("JOINT", "Joint initialization requires four valid joint objects.");
    abort();
  }
  servoOutputMutex = xSemaphoreCreateMutex();
  if (servoOutputMutex == nullptr) {
    chikoLog("JOINT", "Could not create servo output mutex.");
    abort();
  }
  servoOutputsEnabled = true;
  Serial.begin(115200);
  Serial.println("Initializing Joints");
  pinMode(SERVO_ENABLE_PIN, OUTPUT);
  digitalWrite(SERVO_ENABLE_PIN, LOW);
  // Initilizing Joints
  Serial.println("Enabeling Joints");
  delay(100);
  digitalWrite(SERVO_ENABLE_PIN, HIGH);
  delay(100);
  Serial.println("Enabeling Joints Done");
  LLJ = LeftLegJoint;
  LFJ = LeftFootJoint;
  RLJ = RightLegJoint;
  RFJ = RightFootJoint;
  
  Serial.println("Loading Joints Offsets");
  loadJointsOffsets();
  Serial.println("Loading Joints Offsets Done");

  Serial.println("Resetting Joints to Zero");
  Serial.printf("Left foot init_joint: begin (GPIO %d)\n", LEFTFOOT_PIN);
  LFJ->init_joint(LEFTFOOT_PIN, 100, LFJ->JointOffset, false);
  Serial.println("Left foot init_joint: returned");
  delay(100);
  Serial.println("Left foot delay: returned");
  Serial.printf("Left leg init_joint: begin (GPIO %d)\n", LEFTLEG_PIN);
  LLJ->init_joint(LEFTLEG_PIN, 100, LLJ->JointOffset, false);
  Serial.println("Left leg init_joint: returned");
  delay(100);
  Serial.println("Left leg delay: returned");
  Serial.printf("Right foot init_joint: begin (GPIO %d)\n", RIGHTFOOT_PIN);
  RFJ->init_joint(RIGHTFOOT_PIN, 100, RFJ->JointOffset, false);
  Serial.println("Right foot init_joint: returned");
  delay(100);
  Serial.println("Right foot delay: returned");
  Serial.printf("Right leg init_joint: begin (GPIO %d)\n", RIGHTLEG_PIN);
  RLJ->init_joint(RIGHTLEG_PIN, 100, RLJ->JointOffset, false);
  Serial.println("Right leg init_joint: returned");
  LFJ->startMovementTask(LEFTFOOT_PIN);
  LLJ->startMovementTask(LEFTLEG_PIN);
  RFJ->startMovementTask(RIGHTFOOT_PIN);
  RLJ->startMovementTask(RIGHTLEG_PIN);
  Serial.println("Done ... Resetting Joints to Zero");

  ChikoSettings settings;
  if (getChikoSettings(&settings)) {
    applyJointMotionLimits(settings.maxJointSpeedDegreesPerSecond,
                           settings.jointMaxAngles);
  }
  
}

void applyJointMotionLimits(uint16_t maxSpeedDegreesPerSecond,
                            const uint8_t jointMaxAngles[4]) {
  if (jointMaxAngles == nullptr) {
    return;
  }
  if (LFJ != nullptr) {
    LFJ->setMotionLimits(jointMaxAngles[LEFTFOOT],
                         maxSpeedDegreesPerSecond);
  }
  if (RFJ != nullptr) {
    RFJ->setMotionLimits(jointMaxAngles[RIGHTFOOT],
                         maxSpeedDegreesPerSecond);
  }
  if (LLJ != nullptr) {
    LLJ->setMotionLimits(jointMaxAngles[LEFTLEG],
                         maxSpeedDegreesPerSecond);
  }
  if (RLJ != nullptr) {
    RLJ->setMotionLimits(jointMaxAngles[RIGHTLEG],
                         maxSpeedDegreesPerSecond);
  }
}

void waitTillAllJointsAvailable(void){
  while (allJointsStatus()) {
    delay(JOINT_UPDATE_RATE);
  }
}

bool getJointStatus(const Joint *joint) {
  return joint != nullptr && joint->isBusy();
}

bool allJointsStatus(void) {
  return getJointStatus(LLJ) || getJointStatus(LFJ) ||
         getJointStatus(RLJ) || getJointStatus(RFJ);
}

bool leftJointsStatus(void) {
  return getJointStatus(LLJ) || getJointStatus(LFJ);
}

bool rightJointsStatus(void) {
  return getJointStatus(RLJ) || getJointStatus(RFJ);
}

void enable_joints(void) {
  if (servoOutputMutex == nullptr || LFJ == nullptr || LLJ == nullptr ||
      RFJ == nullptr || RLJ == nullptr) {
    chikoLog("JOINT", "Cannot enable joints before initialization.");
    return;
  }
  xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  LFJ->enable_joint();
  delay(100);
  LLJ->enable_joint();
  delay(100);
  RFJ->enable_joint();
  delay(100);
  RLJ->enable_joint();
  servoOutputsEnabled = true;
  xSemaphoreGive(servoOutputMutex);
}

void disable_joints(void) {
  if (servoOutputMutex == nullptr || LFJ == nullptr || LLJ == nullptr ||
      RFJ == nullptr || RLJ == nullptr) {
    chikoLog("JOINT", "Cannot disable joints before initialization.");
    return;
  }
  xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  servoOutputsEnabled = false;
  LFJ->disable_joint();
  LLJ->disable_joint();
  RFJ->disable_joint();
  RLJ->disable_joint();
  xSemaphoreGive(servoOutputMutex);
  // digitalWrite(SERVO_ENABLE_PIN, LOW);
}

bool areJointsActive(void){
  return digitalRead(SERVO_ENABLE_PIN);
}


void setAllJointsSpeed(float speed) {
  if (LLJ != nullptr) LLJ->setSpeed(speed);
  if (LFJ != nullptr) LFJ->setSpeed(speed);
  if (RLJ != nullptr) RLJ->setSpeed(speed);
  if (RFJ != nullptr) RFJ->setSpeed(speed);
}

void setAllJointsBaseSpeed(float BaseSpeed) {
  if (LLJ != nullptr) LLJ->setBaseSpeed(BaseSpeed);
  if (LFJ != nullptr) LFJ->setBaseSpeed(BaseSpeed);
  if (RLJ != nullptr) RLJ->setBaseSpeed(BaseSpeed);
  if (RFJ != nullptr) RFJ->setBaseSpeed(BaseSpeed);
}

void JointSweepTask(void *param) {
  Joint *obj = static_cast<Joint *>(param);
  while (obj->isSweepEnabled()) {
    obj->setAngleAtSpeed(-90, obj->getSpeed());
    while (obj->isSweepEnabled() && obj->isBusy()) {
      vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
    }
    if (!obj->isSweepEnabled()) break;
    obj->setAngleAtSpeed(90, obj->getSpeed());
    while (obj->isSweepEnabled() && obj->isBusy()) {
      vTaskDelay(pdMS_TO_TICKS(JOINT_UPDATE_RATE));
    }
  }
  vTaskDelete(nullptr);
}

void Joint::movementTask(void *param) {
  Joint *obj = static_cast<Joint *>(param);
  TickType_t period = pdMS_TO_TICKS(JOINT_UPDATE_RATE);
  if (period == 0) period = 1;
  TickType_t lastWake = xTaskGetTickCount();
  TickType_t previousUpdate = lastWake;

  while (true) {
    vTaskDelayUntil(&lastWake, period);
    const TickType_t now = xTaskGetTickCount();
    float elapsedSeconds =
        static_cast<float>(now - previousUpdate) * portTICK_PERIOD_MS / 1000.0f;
    previousUpdate = now;
    if (elapsedSeconds <= 0) {
      elapsedSeconds = JOINT_UPDATE_RATE / 1000.0f;
    } else if (elapsedSeconds > 0.1f) {
      elapsedSeconds = 0.1f;
    }
    obj->advanceMovement(elapsedSeconds);
  }
}

void Joint::advanceMovement(float elapsedSeconds) {
  float position;
  float velocity;
  float target;
  float speed;
  float easeIn;
  float easeOut;
  bool immediateWrite;
  uint32_t commandSequence;
  portENTER_CRITICAL(&jointOffsetMux);
  position = JointAngle;
  velocity = JointCurrentVelocity;
  target = JointAngleSetPoint;
  speed = JointSpeed;
  easeIn = JointEaseInPercent;
  easeOut = JointEaseOutPercent;
  immediateWrite = JointImmediateWritePending;
  commandSequence = JointCommandSequence;
  portEXIT_CRITICAL(&jointOffsetMux);

  joint_motion::MotionStep step;
  if (immediateWrite) {
    step = {target, 0, true};
  } else {
    const float baseAcceleration = fmaxf(40.0f, speed * 4.0f);
    step = joint_motion::advance(position, velocity, target, speed,
                                 elapsedSeconds, baseAcceleration, easeIn,
                                 easeOut);
  }

  portENTER_CRITICAL(&jointOffsetMux);
  JointAngle = step.position;
  JointCurrentVelocity = step.velocity;
  JointMovementElapsed += elapsedSeconds;
  if (commandSequence == JointCommandSequence) {
    JointImmediateWritePending = false;
  }
  isJointBusy = fabsf(JointAngleSetPoint - JointAngle) > 0.01f ||
                fabsf(JointCurrentVelocity) > 0.1f;
  portEXIT_CRITICAL(&jointOffsetMux);

  writeServoOutput(step.position);
}

void Joint::ServoWrite(float angle) {
  float maxAngle;
  portENTER_CRITICAL(&jointOffsetMux);
  maxAngle = maxAngleDegrees;
  portEXIT_CRITICAL(&jointOffsetMux);
  angle = joint_motion::clamp(angle, -maxAngle, maxAngle);
  bool taskRunning;
  portENTER_CRITICAL(&jointOffsetMux);
  JointAngleSetPoint = angle;
  JointCurrentVelocity = 0;
  JointMovementStartAngle = JointAngle;
  JointMovementDistance = angle - JointAngle;
  JointMovementElapsed = 0;
  JointMovementDuration = 0;
  isJointBusy = false;
  JointImmediateWritePending = true;
  ++JointCommandSequence;
  taskRunning = JointMovementTaskHandle != nullptr;
  if (!taskRunning) {
    JointAngle = angle;
    JointImmediateWritePending = false;
  }
  portEXIT_CRITICAL(&jointOffsetMux);
  if (!taskRunning) writeServoOutput(angle);
}

void Joint::writeServoOutput(float angle) {
  float offset;
  portENTER_CRITICAL(&jointOffsetMux);
  offset = JointOffset;
  portEXIT_CRITICAL(&jointOffsetMux);

  const float servoAngle = joint_motion::clamp(angle + 90.0f + offset, 0, 180);
  const uint16_t pulseWidth = static_cast<uint16_t>(
      lroundf(500.0f + servoAngle * (2000.0f / 180.0f)));
  if (servoOutputMutex != nullptr) {
    xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  }
  if (servoOutputsEnabled) {
    JointServo.writeMicroseconds(pulseWidth);
  }
  if (servoOutputMutex != nullptr) {
    xSemaphoreGive(servoOutputMutex);
  }
}
/*
    Set the Joint to zero position
    */
void Joint::setToZero(void) {
  Serial.println("setToZero: ServoWrite begin");
  ServoWrite(0);
  Serial.println("setToZero: ServoWrite returned");
}


void Joint::disable_joint(void){
  digitalWrite(SERVO_ENABLE_PIN, LOW);
  JointServo.detach();

}

void Joint::enable_joint(void){
  digitalWrite(SERVO_ENABLE_PIN, HIGH);
  delay(100);
  JointServo.reAttach();
}
/*
    Initilize the Joint
    */
void Joint::init_joint(int JointPort, float speed, float offset, bool startTask) {
  setSpeed(speed);
  portENTER_CRITICAL(&jointOffsetMux);
  JointOffset = offset;
  JointAngle = 0;
  JointAngleSetPoint = 0;
  JointCurrentVelocity = 0;
  JointImmediateWritePending = false;
  isJointBusy = false;
  portEXIT_CRITICAL(&jointOffsetMux);

  Serial.printf("init_joint GPIO %d: setting PWM frequency\n", JointPort);
  Serial.printf("init_joint GPIO %d: attaching servo\n", JointPort);
  xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  JointServo.setFrequency(50);            // standard 50 hz servo
  JointServo.setResolution(16);           // retain fractional servo positions
  JointServo.attach(JointPort, 0); // attaches the servo on pin to the servo object
  xSemaphoreGive(servoOutputMutex);
  Serial.printf("init_joint GPIO %d: servo attach returned\n", JointPort);
  ServoWrite(JointAngle);
  if (startTask) startMovementTask(JointPort);
}

void Joint::startMovementTask(int JointPort) {
  char taskName[24];
  snprintf(taskName, sizeof(taskName), "Joint Movement Task:%d", JointPort);
  portENTER_CRITICAL(&jointOffsetMux);
  const bool taskAlreadyRunning = JointMovementTaskHandle != nullptr;
  portEXIT_CRITICAL(&jointOffsetMux);
  if (taskAlreadyRunning) return;

  Serial.printf("init_joint GPIO %d: creating movement task\n", JointPort);
  const BaseType_t taskResult =
      xTaskCreatePinnedToCore(movementTask, taskName, 5000, this,
                              JOINT_TASK_PRIORITY,
                              &JointMovementTaskHandle, JOINT_TASK_CORE);
  Serial.printf("init_joint GPIO %d: task creation %s (result %d)\n", JointPort,
                taskResult == pdPASS ? "succeeded" : "failed", static_cast<int>(taskResult));
  if (taskResult != pdPASS) {
    JointMovementTaskHandle = nullptr;
    chikoLog("JOINT", "Could not create joint movement task.");
  }
}

/*
        Make a fastest moment of the joint by making a step change in the joint angle
    */
void Joint::stepAngle(DIRECTION direction) {
  float currentAngle;
  portENTER_CRITICAL(&jointOffsetMux);
  currentAngle = JointAngle;
  portEXIT_CRITICAL(&jointOffsetMux);
  float nextAngle;
  if (direction == POSITIVE) {  // Positive Direction
    nextAngle = currentAngle + STEP_ANGLE;
  } else {  // Negative Direction
    nextAngle = currentAngle - STEP_ANGLE;
  }
  ServoWrite(nextAngle);
}

/*
        Read the current joint angle
    */
int Joint::getAngle() {
  portENTER_CRITICAL(&jointOffsetMux);
  const int angle = static_cast<int>(JointAngle);
  portEXIT_CRITICAL(&jointOffsetMux);
  return angle;
}

bool Joint::isBusy(void) const {
  portENTER_CRITICAL(&jointOffsetMux);
  const bool busy = isJointBusy;
  portEXIT_CRITICAL(&jointOffsetMux);
  return busy;
}

bool Joint::isSweepEnabled(void) const {
  portENTER_CRITICAL(&jointOffsetMux);
  const bool enabled = enableSweep;
  portEXIT_CRITICAL(&jointOffsetMux);
  return enabled;
}

/*
      Toggle ON/OFF the joint sweep from 90 <-> -90 degrees
      */
void Joint::toggleJointSweep(void) {
  bool startSweep;
  TaskHandle_t taskToDelete = nullptr;
  portENTER_CRITICAL(&jointOffsetMux);
  startSweep = !enableSweep;
  enableSweep = startSweep;
  if (!startSweep) {
    taskToDelete = JointSweepTaskHandle;
    JointSweepTaskHandle = nullptr;
  }
  portEXIT_CRITICAL(&jointOffsetMux);

  if (startSweep) {
    const BaseType_t result =
        xTaskCreate(JointSweepTask, "Joint Sweep", 4096, this,
                    JOINT_TASK_PRIORITY, &JointSweepTaskHandle);
    if (result != pdPASS) {
      portENTER_CRITICAL(&jointOffsetMux);
      enableSweep = false;
      portEXIT_CRITICAL(&jointOffsetMux);
      chikoLog("JOINT", "Could not create joint sweep task.");
    }
  } else if (taskToDelete != nullptr) {
    vTaskDelete(taskToDelete);
  }
}

/*
      Start joint sweep 90 <-> -90 degrees
      */
void Joint::startJointSweep(bool bindKey) {
  portENTER_CRITICAL(&jointOffsetMux);
  const bool sweepEnabled = enableSweep;
  portEXIT_CRITICAL(&jointOffsetMux);
  if (bindKey != sweepEnabled) {
    toggleJointSweep();
  }
}

/*
    Move joint to the given angle at a given speed
    */
void Joint::setAngle(float angle, int percentageSpeed, bool enable,
                     uint8_t easeInPercent, uint8_t easeOutPercent) {
  if (!enable) return;
  percentageSpeed = percentageSpeed < 1 ? 1 :
      (percentageSpeed > 100 ? 100 : percentageSpeed);
  const float speed =
      static_cast<float>(percentageSpeed) *
      maximumSpeedDegreesPerSecond() / 100.0f;
  setAngleAtSpeed(angle, speed, easeInPercent, easeOutPercent);
}

float Joint::maximumSpeedDegreesPerSecond(void) {
  portENTER_CRITICAL(&jointOffsetMux);
  const float baseSpeed = JointBaseSpeed;
  const float speedLimit = maxSpeedDegreesPerSecond;
  portEXIT_CRITICAL(&jointOffsetMux);
  return fmaxf(0, fminf(baseSpeed, speedLimit));
}

void Joint::setAngleAtSpeed(float angle, float speedDegreesPerSecond,
                            uint8_t easeInPercent,
                            uint8_t easeOutPercent) {
  portENTER_CRITICAL(&jointOffsetMux);
  angle = joint_motion::clamp(angle, -maxAngleDegrees, maxAngleDegrees);
  const float maxSpeed = fminf(JointBaseSpeed, maxSpeedDegreesPerSecond);
  if (speedDegreesPerSecond <= 0 || maxSpeed <= 0) {
    angle = JointAngle;
    speedDegreesPerSecond = 0;
  } else {
    speedDegreesPerSecond =
        joint_motion::clamp(speedDegreesPerSecond, 0.0f, maxSpeed);
    if (speedDegreesPerSecond <= 0) angle = JointAngle;
  }
  const bool targetChanged = fabsf(angle - JointAngleSetPoint) > 0.001f;
  if (targetChanged) {
    JointMovementStartAngle = JointAngle;
    JointMovementDistance = angle - JointAngle;
    JointMovementElapsed = 0;
  }
  JointAngleSetPoint = angle;
  JointSpeed = speedDegreesPerSecond;
  JointMovementDuration = JointSpeed > 0
      ? fabsf(JointAngleSetPoint - JointAngle) / JointSpeed
      : 0;
  JointEaseInPercent = easeInPercent > 100 ? 100 : easeInPercent;
  JointEaseOutPercent = easeOutPercent > 100 ? 100 : easeOutPercent;
  JointImmediateWritePending = false;
  ++JointCommandSequence;
  isJointBusy = fabsf(JointAngleSetPoint - JointAngle) > 0.01f ||
                fabsf(JointCurrentVelocity) > 0.1f;
  portEXIT_CRITICAL(&jointOffsetMux);
}

void Joint::setMotionLimits(uint8_t maxAngle,
                            uint16_t speedLimitDegreesPerSecond) {
  const uint8_t boundedMaxAngle = maxAngle > 90 ? 90 : maxAngle;
  if (speedLimitDegreesPerSecond <
      MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
    speedLimitDegreesPerSecond =
        MIN_JOINT_SPEED_DEGREES_PER_SECOND;
  } else if (speedLimitDegreesPerSecond >
             MAX_JOINT_SPEED_DEGREES_PER_SECOND) {
    speedLimitDegreesPerSecond = MAX_JOINT_SPEED_DEGREES_PER_SECOND;
  }
  float currentSpeed;
  portENTER_CRITICAL(&jointOffsetMux);
  maxAngleDegrees = boundedMaxAngle;
  maxSpeedDegreesPerSecond = speedLimitDegreesPerSecond;
  if (JointAngle > maxAngleDegrees) {
    JointAngle = maxAngleDegrees;
  } else if (JointAngle < -maxAngleDegrees) {
    JointAngle = -maxAngleDegrees;
  }
  if (JointAngleSetPoint > maxAngleDegrees) {
    JointAngleSetPoint = maxAngleDegrees;
  } else if (JointAngleSetPoint < -maxAngleDegrees) {
    JointAngleSetPoint = -maxAngleDegrees;
  }
  currentSpeed = JointSpeed;
  portEXIT_CRITICAL(&jointOffsetMux);
  setSpeed(currentSpeed);
}

/*
    Set joint speed
    */
void Joint::setSpeed(float speed) {
  const float maximumSpeed = maximumSpeedDegreesPerSecond();
  speed = joint_motion::clamp(speed, 0, maximumSpeed);
  portENTER_CRITICAL(&jointOffsetMux);
  JointSpeed = speed;
  if (speed == 0) {
    JointAngleSetPoint = JointAngle;
    JointCurrentVelocity = 0;
    JointMovementStartAngle = JointAngle;
    JointMovementDistance = 0;
    JointMovementElapsed = 0;
    JointMovementDuration = 0;
    JointImmediateWritePending = false;
    isJointBusy = false;
    ++JointCommandSequence;
  }
  portEXIT_CRITICAL(&jointOffsetMux);
}

float Joint::getSpeed(void) {
  portENTER_CRITICAL(&jointOffsetMux);
  const float speed = JointSpeed;
  portEXIT_CRITICAL(&jointOffsetMux);
  return speed;
}

void Joint::setBaseSpeed(float BaseSpeed) {
  BaseSpeed = joint_motion::clamp(
      BaseSpeed, 0, MAX_JOINT_SPEED_DEGREES_PER_SECOND);
  portENTER_CRITICAL(&jointOffsetMux);
  JointBaseSpeed = BaseSpeed;
  const float currentSpeed = JointSpeed;
  portEXIT_CRITICAL(&jointOffsetMux);
  setSpeed(currentSpeed);
}

float Joint::getBaseSpeed(void) {
  portENTER_CRITICAL(&jointOffsetMux);
  const float baseSpeed = JointBaseSpeed;
  portEXIT_CRITICAL(&jointOffsetMux);
  return baseSpeed;
}

void Joint::attachInput(float JoyStickInput) {
  setAngleAtSpeed(JoyStickInput * 90, getSpeed());
}

void Joint::attachInput(bool ButtonInput) {
  setAngleAtSpeed(ButtonInput * 90, getSpeed());
}
