#ifndef CHIKO_OTA_H
#define CHIKO_OTA_H

#include <stdint.h>

struct ChikoFirmwareUpdateStatus {
  char phase[16];
  uint8_t progress;
  char version[20];
  char channel[8];
  char error[96];
  bool active;
};

bool prepareChikoFirmwareUpdate(const char* channel, const char* version);
void startChikoFirmwareUpdate();
bool runChikoFirmwareUpdateIfPending();
bool isChikoFirmwareUpdateActive();
void getChikoFirmwareUpdateStatus(ChikoFirmwareUpdateStatus* output);

#endif
