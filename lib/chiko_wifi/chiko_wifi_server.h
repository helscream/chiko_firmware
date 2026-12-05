#ifndef __CHIKO_WIFI_SERVER_H__
#define __CHIKO_WIFI_SERVER_H__

typedef bool (*WifiRemoteControlHandler)(const char* direction);
typedef bool (*WifiCalibrationReadyHandler)();

bool startWifiLandingPageServer();
void setWifiRobotControlHandlers(WifiRemoteControlHandler remoteHandler,
                                 WifiCalibrationReadyHandler calibrationHandler);

#endif
