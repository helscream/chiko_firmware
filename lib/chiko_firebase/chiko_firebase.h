#ifndef CHIKO_FIREBASE_H
#define CHIKO_FIREBASE_H

#include <stddef.h>

class String;

using ChikoFirebaseCommandHandler =
    bool (*)(const char* commandJson, char* resultJson, size_t resultCapacity);
using ChikoFirebaseConfigHandler = bool (*)(const char* configJson);
using ChikoFirebaseConfigExportHandler = bool (*)(String& configJson);
using ChikoFirebaseStateHandler =
    bool (*)(char* stateJson, size_t stateCapacity);
using ChikoFirebaseCommandCompletionHandler = void (*)(const char* commandType);

void initializeChikoFirebase(ChikoFirebaseCommandHandler commandHandler,
                             ChikoFirebaseConfigHandler configHandler,
                             ChikoFirebaseStateHandler stateHandler,
                             ChikoFirebaseConfigExportHandler exportConfigHandler,
                             ChikoFirebaseCommandCompletionHandler completionHandler);

bool getChikoFirebaseRobotId(char* output, size_t outputCapacity);
bool isChikoFirebaseConfigured();
const char* getChikoFirebaseRootCa();
void notifyChikoFirebaseStateChanged();

#endif
