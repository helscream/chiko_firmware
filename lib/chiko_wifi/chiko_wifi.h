#ifndef __CHIKO_WIFI_H__
#define __CHIKO_WIFI_H__


#include <WiFi.h>
#include <time.h>
#include "chiko_definations.h"
#include "chiko_logs.h"

void initialize_Wifi(void);
void toggleWifiMode(void);
void requestWifiSettingsApply(void);
// void broadcastData(const char* data, uint16_t port = 4210);
bool getTimeFromNTP(struct tm* timeinfo, long gmtOffset_sec = 0, int daylightOffset_sec = 0);

#endif // __CHIKO_WIFI_H__



