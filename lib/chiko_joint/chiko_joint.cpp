#include "chiko_joint.h"


Joint *LFJ, *LLJ, *RFJ, *RLJ;
Preferences jointOffsets;
static portMUX_TYPE jointOffsetMux = portMUX_INITIALIZER_UNLOCKED;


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
  LFJ->init_joint(LEFTFOOT_PIN, 100, LFJ->JointOffset);
  Serial.println("Left foot init_joint: returned");
  delay(100);
  Serial.println("Left foot delay: returned");
  Serial.printf("Left leg init_joint: begin (GPIO %d)\n", LEFTLEG_PIN);
  LLJ->init_joint(LEFTLEG_PIN, 100, LLJ->JointOffset);
  Serial.println("Left leg init_joint: returned");
  delay(100);
  Serial.println("Left leg delay: returned");
  Serial.printf("Right foot init_joint: begin (GPIO %d)\n", RIGHTFOOT_PIN);
  RFJ->init_joint(RIGHTFOOT_PIN, 100, RFJ->JointOffset);
  Serial.println("Right foot init_joint: returned");
  delay(100);
  Serial.println("Right foot delay: returned");
  Serial.printf("Right leg init_joint: begin (GPIO %d)\n", RIGHTLEG_PIN);
  RLJ->init_joint(RIGHTLEG_PIN, 100, RLJ->JointOffset);
  Serial.println("Right leg init_joint: returned");
  Serial.println("Done ... Resetting Joints to Zero");
  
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
  LFJ->enable_joint();
  delay(100);
  LLJ->enable_joint();
  delay(100);
  RFJ->enable_joint();
  delay(100);
  RLJ->enable_joint();
}

void disable_joints(void) {
  LFJ->disable_joint();
  LLJ->disable_joint();
  RFJ->disable_joint();
  RLJ->disable_joint();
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
    float JASPEED = obj->JointSpeed;

    if (JA != JASP) {
      obj->isJointBusy = true;
    } else {
      obj->isJointBusy = false;
    }

    if (JASP > JA) {
      JA = JA + JASPEED * JOINT_UPDATE_RATE / (float)1000;
      if (JA > JASP) {
        JA = JASP;
      }
    } else {
      JA = JA - JASPEED * JOINT_UPDATE_RATE / (float)1000;
      if (JA < JASP) {
        JA = JASP;
      }
    }
    // Serial.printf("SP: %.2f,\t CA: %.2f,\t S: %.2f\n",JASP,JA,JASPEED);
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
  JointAngle = angle;
  portENTER_CRITICAL(&jointOffsetMux);
  const float offset = JointOffset;
  portEXIT_CRITICAL(&jointOffsetMux);
  // processJointMovement is the normal runtime owner of this servo's PWM channel.
  JointServo.write(JointAngle + 90 + offset);  // Servo Mid point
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
void Joint::init_joint(int JointPort, float speed, float offset) {
  JointSpeed = speed;
  JointOffset = offset;
  JointAngle = 0;
  JointAngleSetPoint = 0;
  isJointBusy = false;

  Serial.printf("init_joint GPIO %d: setting PWM frequency\n", JointPort);
  JointServo.setFrequency(50);            // standard 50 hz servo
  JointServo.setResolution(10);           // 10 bit resolution
  Serial.printf("init_joint GPIO %d: attaching servo\n", JointPort);
  JointServo.attach(JointPort, 0); // attaches the servo on pin to the servo object
  Serial.printf("init_joint GPIO %d: servo attach returned\n", JointPort);
  ServoWrite(JointAngle);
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
  if (direction == POSITIVE) {  // Positive Direction
    if (JointAngle + STEP_ANGLE > 90) {
      JointAngle = 90;
    } else {
      JointAngle = JointAngle + STEP_ANGLE;
    }
  } else {  // Negative Direction
    if (JointAngle - STEP_ANGLE < -90) {
      JointAngle = -90;
    } else {
      JointAngle = JointAngle - STEP_ANGLE;
    }
  }
  ServoWrite(JointAngle);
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
void Joint::setAngle(float angle, int percentageSpeed, bool enable) {
  if (enable) {
    JointAngleSetPoint = angle;
    JointSpeed = ((float)percentageSpeed) * getBaseSpeed() / 100;
    isJointBusy = true ;
  }
}


/*
    Set joint speed
    */
void Joint::setSpeed(float speed) {
  JointSpeed = speed;
}

float Joint::getSpeed(void){
  return JointSpeed;
}

void Joint::setBaseSpeed(float BaseSpeed){
  JointBaseSpeed = BaseSpeed;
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
