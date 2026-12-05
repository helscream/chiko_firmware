#ifndef __CHIKO_WIFI_SERVER_H__
#define __CHIKO_WIFI_SERVER_H__

#include <stdint.h>

typedef bool (*WifiRemoteControlHandler)(const char* direction);
typedef bool (*WifiCalibrationReadyHandler)();
typedef bool (*WifiJointPowerHandler)(bool enabled);
typedef bool (*WifiCustomActionRunHandler)(uint8_t index);
typedef bool (*WifiCustomActRunHandler)(uint8_t index);
typedef bool (*WifiCustomActionStopHandler)();
typedef bool (*WifiCustomEyeHandler)(uint8_t target);
typedef int8_t (*WifiCustomActionStatusHandler)();
typedef int8_t (*WifiCustomActStatusHandler)();
typedef void (*WifiCustomActionConfigChangedHandler)();

bool startWifiLandingPageServer();
void setWifiRobotControlHandlers(WifiRemoteControlHandler remoteHandler,
                                 WifiCalibrationReadyHandler calibrationHandler);
void setWifiJointPowerHandler(WifiJointPowerHandler powerHandler);
void setWifiCustomActionHandlers(
    WifiCustomActionRunHandler runHandler,
    WifiCustomActionStopHandler stopHandler,
    WifiCustomActionStatusHandler statusHandler,
    WifiCustomActionConfigChangedHandler configChangedHandler);
void setWifiCustomActHandlers(WifiCustomActRunHandler runHandler,
                              WifiCustomActStatusHandler statusHandler);
void setWifiCustomEyeHandler(WifiCustomEyeHandler eyeHandler);

#endif
