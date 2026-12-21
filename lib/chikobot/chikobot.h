#ifndef _CHIKOBOT_H_
#define _CHIKOBOT_H_

#include <stdint.h>

void initilize_chikobot(void);
void pollChikoPowerButton(void);
void pollChikoAlarm(void);
void setChikoFaceSyncProgress(bool active, uint8_t percent);
bool isChikoActionActive(void);


#endif // _CHIKOBOT_H_