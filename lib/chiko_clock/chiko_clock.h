#ifndef __CHIKO_CLOCK__
#define __CHIKO_CLOCK__

#include "chiko_wifi.h"

void initialize_SystemClock(void);
void applySystemClockSettings(void);
void notifySystemClockSettingsChanged(void);
bool setSystemTimeFromClient(uint64_t epochMilliseconds);

#endif