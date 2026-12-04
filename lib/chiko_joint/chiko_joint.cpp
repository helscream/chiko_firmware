#include "chiko_joint.h"
#include "chiko_keyboard.h"


SelectedJoint SJ = NONE_SELECTED;
Joint *LFJ, *LLJ, *RFJ, *RLJ;
Preferences jointOffsets;


void loadJointsOffsets(void) {
  jointOffsets.begin("offsets", true);  //opening the Joint offset seetings as readonly mode
  LFJ->JointOffset = jointOffsets.getFloat("LF_OFFSET", 0);
  LLJ->JointOffset = jointOffsets.getFloat("LL_OFFSET", 0);
  RFJ->JointOffset = jointOffsets.getFloat("RF_OFFSET", 0);
  RLJ->JointOffset = jointOffsets.getFloat("RL_OFFSET", 0);
  jointOffsets.end();
}

void saveJointOffsets(void) {
  jointOffsets.begin("offsets", false);  //opening the Joint offset seetings as read write mode
  jointOffsets.putFloat("LF_OFFSET", LFJ->JointOffset);
  jointOffsets.putFloat("LL_OFFSET", LLJ->JointOffset);
  jointOffsets.putFloat("RF_OFFSET", RFJ->JointOffset);
  jointOffsets.putFloat("RL_OFFSET", RLJ->JointOffset);
  jointOffsets.end();
}

float getJointOffset(SelectedJoint JN){
  switch (JN)
  {
  case LEFTFOOT:
    return LFJ->JointOffset;
  case LEFTLEG:
    return LLJ->JointOffset;
  case RIGHTFOOT:
    return RFJ->JointOffset;
  case RIGHTLEG:
    return RLJ->JointOffset;
  default:
    return 0;
  }
}

void setJointOffset(SelectedJoint JN,float offset){
  switch (JN)
  {
  case LEFTFOOT:
    LFJ->JointOffset = offset;
    break;
  case LEFTLEG:
    LLJ->JointOffset = offset;
    break;
  case RIGHTFOOT:
    RFJ->JointOffset = offset;
    break;
  case RIGHTLEG:
    RLJ->JointOffset = offset;
    break;
  default:
    break;
  }
  saveJointOffsets();
}

void jointCalibrationsRoutine(void) {
  Serial.println("Joint Offset calibration!");
  Serial.println("1. Left Foot");
  Serial.println("2. Left Leg");
  Serial.println("3. Right Foot");
  Serial.println("4. Right Leg");
  Serial.print("Select joint (1-4) to calibrate or press BACKSPACE to save and exit: ");
  bool bContinuebLoop = 1;
  while (bContinuebLoop) {
    Joint *ActiveJoint;
    switch (SJ) {
      case LEFTFOOT:
        ActiveJoint = LFJ;
        break;

      case RIGHTFOOT:
        ActiveJoint = RFJ;
        break;

      case LEFTLEG:
        ActiveJoint = LLJ;
        break;

      case RIGHTLEG:
        ActiveJoint = RLJ;
        break;

      default:
        break;
    }

    if (SJ == NONE_SELECTED) {
      switch (getKeyPressed()) {
        case ONE:
          Serial.println("Left Foot selected!");
          Serial.println("BACKSPACE: Return to joint selection.");
          Serial.println("+ to increase the offset & - to decrese the offset.");
          SJ = LEFTFOOT;
          break;
        case TWO:
          Serial.println("Left Leg selected!");
          Serial.println("BACKSPACE: Return to joint selection.");
          Serial.println("+ to increase the offset & - to decrese the offset.");
          SJ = LEFTLEG;
          break;
        case THREE:
          Serial.println("Right Foot selected!");
          Serial.println("BACKSPACE: Return to joint selection.");
          Serial.println("+ to increase the offset & - to decrese the offset.");
          SJ = RIGHTFOOT;
          break;
        case FOUR:
          Serial.println("Right Leg selected!");
          Serial.println("BACKSPACE: Return to joint selection.");
          Serial.println("+ to increase the offset & - to decrese the offset.");
          SJ = RIGHTLEG;
          break;
        case BACKSPACE:
          Serial.println("Exitting joint Offset calibration!");
          saveJointOffsets();
          bContinuebLoop = 0;
          break;
        default:
          SJ = NONE_SELECTED;
          break;
      }
    } else {
      switch (getKeyPressed()) {
        case BACKSPACE:
          Serial.println("Joint Offset calibration!");
          Serial.println("1. Left Foot");
          Serial.println("2. Left Leg");
          Serial.println("3. Right Foot");
          Serial.println("4. Right Leg");
          Serial.print("Select joint (1-4) to calibrate or press BACKSPACE to save and exit: ");
          SJ = NONE_SELECTED;
          break;
        case PLUS:
          //ActiveJoint->setAngle(ActiveJoint->getAngle() + 1);
          ActiveJoint->JointOffset = ActiveJoint->JointOffset + 1;
          Serial.print("Offset: ");
          // Serial.print(ActiveJoint->getAngle());
          Serial.print(ActiveJoint->JointOffset);
          Serial.println(" Degree");
          break;

        case MINUS:
          //ActiveJoint->setAngle(ActiveJoint->getAngle() - 1);
          ActiveJoint->JointOffset = ActiveJoint->JointOffset - 1;
          Serial.print("Offset: ");
          //Serial.print(ActiveJoint->getAngle());
          Serial.print(ActiveJoint->JointOffset);
          Serial.println(" Degree");
          break;

        default:
          break;
      }
    }
  }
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
  JointServo.write(JointAngle + 90 + JointOffset);  // Servo Mid point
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
