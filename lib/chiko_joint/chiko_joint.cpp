#include "chiko_joint.h"

#include "chiko_settings.h"
#include "chiko_logs.h"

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

bool getJointStatus(Joint *joint) {
  return joint->isJointBusy;
}

bool allJointsStatus(void) {
  return (getJointStatus(LLJ) | getJointStatus(LFJ) | getJointStatus(RLJ) | getJointStatus(RFJ));
}

bool leftJointsStatus(void) {
  return (getJointStatus(LLJ) | getJointStatus(LFJ));
}

bool rightJointsStatus(void) {
  return (getJointStatus(RLJ) | getJointStatus(RFJ));
}

void enable_joints(void) {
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


void setAllJointsSpeed(float speed){
  LLJ->setSpeed(speed);
  LFJ->setSpeed(speed);
  RLJ->setSpeed(speed);
  RFJ->setSpeed(speed);
}

void setAllJointsBaseSpeed(float BaseSpeed){
  LLJ->setBaseSpeed(BaseSpeed);
  LFJ->setBaseSpeed(BaseSpeed);
  RLJ->setBaseSpeed(BaseSpeed);
  RFJ->setBaseSpeed(BaseSpeed);
}



void static processJointMovement(void *param) {
  while (1) {
    Joint *obj;
    obj = (Joint *)param;
    float JA = obj->JointAngle;
    float JASP = obj->JointAngleSetPoint;
    if (JA != JASP) {
      obj->isJointBusy = true;
    } else {
      obj->isJointBusy = false;
    }

    if (obj->JointMovementDuration <= 0) {
      JA = JASP;
    } else {
      obj->JointMovementElapsed += JOINT_UPDATE_RATE / 1000.0f;
      float progress =
          obj->JointMovementElapsed / obj->JointMovementDuration;
      if (progress >= 1.0f) {
        progress = 1.0f;
        JA = JASP;
      } else {
        const float easeIn =
            obj->JointEaseInPercent / 100.0f;
        const float easeOut =
            obj->JointEaseOutPercent / 100.0f;
        const float startControl = (1.0f - easeIn) / 3.0f;
        const float endControl = 1.0f - (1.0f - easeOut) / 3.0f;
        const float inverse = 1.0f - progress;
        const float easedProgress =
            3.0f * inverse * inverse * progress * startControl +
            3.0f * inverse * progress * progress * endControl +
            progress * progress * progress;
        JA = obj->JointMovementStartAngle +
             obj->JointMovementDistance * easedProgress;
      }
    }
    // Serial.printf("SP: %.2f,\t CA: %.2f\n",JASP,JA);
    obj->ServoWrite(JA);
    delay(JOINT_UPDATE_RATE);
  }
}


void JointSweepTask(void *param) {
  Joint *obj;
  obj = (Joint *)param;
  while (1) {
    obj->setAngle(-90, obj->JointSpeed);
    delay(15 + round(1000 * 180 / (obj->JointSpeed)));  // waits 15ms for the servo to reach the position
    obj->setAngle(90, obj->JointSpeed);
    delay(15 + round(1000 * 180 / (obj->JointSpeed)));  // waits 15ms for the servo to reach the position
  }
}


void Joint::ServoWrite(float angle) {
  if (angle > maxAngleDegrees) {
    angle = maxAngleDegrees;
  } else if (angle < -maxAngleDegrees) {
    angle = -maxAngleDegrees;
  }
  JointAngle = angle;
  portENTER_CRITICAL(&jointOffsetMux);
  const float offset = JointOffset;
  portEXIT_CRITICAL(&jointOffsetMux);
  // processJointMovement is the normal runtime owner of this servo's PWM channel.
  xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  if (servoOutputsEnabled) {
    JointServo.write(JointAngle + 90 + offset);  // Servo Mid point
  }
  xSemaphoreGive(servoOutputMutex);
}
/*
    Set the Joint to zero position
    */
void Joint::setToZero(void) {
  JointAngle = 0;
  Serial.println("setToZero: ServoWrite begin");
  ServoWrite(JointAngle);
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
  JointOffset = offset;
  JointAngle = 0;
  JointAngleSetPoint = 0;
  isJointBusy = false;

  Serial.printf("init_joint GPIO %d: setting PWM frequency\n", JointPort);
  Serial.printf("init_joint GPIO %d: attaching servo\n", JointPort);
  xSemaphoreTake(servoOutputMutex, portMAX_DELAY);
  JointServo.setFrequency(50);            // standard 50 hz servo
  JointServo.setResolution(10);           // 10 bit resolution
  JointServo.attach(JointPort, 0); // attaches the servo on pin to the servo object
  xSemaphoreGive(servoOutputMutex);
  Serial.printf("init_joint GPIO %d: servo attach returned\n", JointPort);
  ServoWrite(JointAngle);
  if (startTask) startMovementTask(JointPort);
}

void Joint::startMovementTask(int JointPort) {
  // For unique task names
  char taskName[24];
  sprintf(taskName,"Joint Movement Task:%d",JointPort);
  // Creating indipendent tasks
  Serial.printf("init_joint GPIO %d: creating movement task\n", JointPort);
  const BaseType_t taskResult =
      xTaskCreate(processJointMovement, taskName, 5000, this, JOINT_TASK_PRIORITY, NULL);
  Serial.printf("init_joint GPIO %d: task creation %s (result %d)\n", JointPort,
                taskResult == pdPASS ? "succeeded" : "failed", static_cast<int>(taskResult));
}

/*
        Make a fastest moment of the joint by making a step change in the joint angle
    */
void Joint::stepAngle(DIRECTION direction) {
  float nextAngle;
  if (direction == POSITIVE) {  // Positive Direction
    nextAngle = JointAngle + STEP_ANGLE;
  } else {  // Negative Direction
    nextAngle = JointAngle - STEP_ANGLE;
  }
  if (nextAngle > maxAngleDegrees) {
    nextAngle = maxAngleDegrees;
  } else if (nextAngle < -maxAngleDegrees) {
    nextAngle = -maxAngleDegrees;
  }
  ServoWrite(nextAngle);
}

/*
        Read the current joint angle
    */
int Joint::getAngle() {
  return JointAngle;
}

/*
      Toggle ON/OFF the joint sweep from 90 <-> -90 degrees
      */
void Joint::toggleJointSweep(void) {
  enableSweep = !enableSweep;
  if (enableSweep) {
    // Serial.println("Starting Task");
    xTaskCreate(JointSweepTask, "Joint Sweep", 4096, this, JOINT_TASK_PRIORITY, &JointSweepTaskHandle);
  } else {
    vTaskDelete(JointSweepTaskHandle);
  }
}

/*
      Start joint sweep 90 <-> -90 degrees
      */
void Joint::startJointSweep(bool bindKey) {
  if (bindKey != enableSweep) {
    toggleJointSweep();
  }
}

/*
    Move joint to the given angle at a given speed
    */
void Joint::setAngle(float angle, int percentageSpeed, bool enable,
                     uint8_t easeInPercent, uint8_t easeOutPercent) {
  if (enable) {
    if (angle > maxAngleDegrees) {
      angle = maxAngleDegrees;
    } else if (angle < -maxAngleDegrees) {
      angle = -maxAngleDegrees;
    }
    if (percentageSpeed < 1) {
      percentageSpeed = 1;
    } else if (percentageSpeed > 100) {
      percentageSpeed = 100;
    }
    JointAngleSetPoint = angle;
    const float baseSpeed = getBaseSpeed();
    const float maximumSpeed =
        baseSpeed < maxSpeedDegreesPerSecond
            ? baseSpeed
            : static_cast<float>(maxSpeedDegreesPerSecond);
    JointSpeed = static_cast<float>(percentageSpeed) * maximumSpeed / 100.0f;
    JointMovementStartAngle = JointAngle;
    JointMovementDistance = angle - JointAngle;
    JointMovementElapsed = 0;
    JointMovementDuration =
        JointSpeed > 0 ? abs(JointMovementDistance) / JointSpeed : 0;
    JointEaseInPercent = easeInPercent > 100 ? 100 : easeInPercent;
    JointEaseOutPercent = easeOutPercent > 100 ? 100 : easeOutPercent;
    isJointBusy = true ;
  }
}

void Joint::setMotionLimits(uint8_t maxAngle,
                            uint16_t speedLimitDegreesPerSecond) {
  maxAngleDegrees = maxAngle > 90 ? 90 : maxAngle;
  if (speedLimitDegreesPerSecond <
      MIN_JOINT_SPEED_DEGREES_PER_SECOND) {
    speedLimitDegreesPerSecond =
        MIN_JOINT_SPEED_DEGREES_PER_SECOND;
  } else if (speedLimitDegreesPerSecond >
             MAX_JOINT_SPEED_DEGREES_PER_SECOND) {
    speedLimitDegreesPerSecond = MAX_JOINT_SPEED_DEGREES_PER_SECOND;
  }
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
  setSpeed(JointSpeed);
}

/*
    Set joint speed
    */
void Joint::setSpeed(float speed) {
  const float baseSpeed = getBaseSpeed();
  const float maximumSpeed =
      baseSpeed < maxSpeedDegreesPerSecond
          ? baseSpeed
          : static_cast<float>(maxSpeedDegreesPerSecond);
  if (speed < 0) {
    speed = 0;
  } else if (speed > maximumSpeed) {
    speed = maximumSpeed;
  }
  JointSpeed = speed;
}

float Joint::getSpeed(void){
  return JointSpeed;
}

void Joint::setBaseSpeed(float BaseSpeed){
  JointBaseSpeed = BaseSpeed;
  setSpeed(JointSpeed);
}

float Joint::getBaseSpeed(void){
  return JointBaseSpeed;
}

void Joint::attachInput(float JoyStickInput) {
  setAngle(JoyStickInput * 90, JointSpeed, true);
}

void Joint::attachInput(bool ButtonInput) {
  setAngle(ButtonInput * 90, JointSpeed, true);
}
