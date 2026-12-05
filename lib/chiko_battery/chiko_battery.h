#ifndef __CHIKO_BATTERY__
#define __CHIKO_BATTERY__

#include "Arduino.h"
#include "chiko_definations.h"
#include "chiko_logs.h"

struct BatteryStatus {
  float voltage;
  bool charging;
  bool available;
};

float readBatteryVoltage(void);
bool getBatteryStatus(BatteryStatus* status);
void initilize_batteryMonitor(void);


#endif