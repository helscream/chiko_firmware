#ifndef __CHIKO_WIFI_SERVER_H__
#define __CHIKO_WIFI_SERVER_H__

#include <stddef.h>
bool startWifiLandingPageServer();
bool exportWifiPlaygroundConfig(char* output, size_t outputCapacity);
bool applyWifiPlaygroundConfig(const char* configJson);

#endif
