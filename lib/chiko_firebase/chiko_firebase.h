#ifndef CHIKO_FIREBASE_H
#define CHIKO_FIREBASE_H

#include <stddef.h>
#include <stdint.h>
#include <ArduinoJson.h>
#include <WiFiClientSecure.h>

class String;

class ChikoSecureClient : public WiFiClientSecure {
 public:
  ChikoSecureClient();
  void stop() override;

 private:
  bool certificateFailureLogged_ = false;
};

using ChikoFirebaseCommandHandler =
    bool (*)(const char* commandJson, char* resultJson, size_t resultCapacity);
enum class ChikoFirebaseConfigResult : uint8_t {
  Applied,
  Deferred,
  Rejected
};
struct ChikoFirebaseConfigRevisions {
  char settings[33] = {};
  char actions[33] = {};
  char acts[33] = {};
  char playground[33] = {};
};
using ChikoFirebaseConfigHandler =
    ChikoFirebaseConfigResult (*)(JsonDocument& config, const char* section,
                                  const char** errorReason);
using ChikoFirebaseConfigExportHandler = bool (*)(String& configJson);
using ChikoFirebaseStateHandler =
    bool (*)(String& stateJson,
             const ChikoFirebaseConfigRevisions* appliedRevisions,
             bool configSyncReady);
using ChikoFirebaseCommandCompletionHandler = void (*)(const char* commandType);

void initializeChikoFirebase(ChikoFirebaseCommandHandler commandHandler,
                             ChikoFirebaseConfigHandler configHandler,
                             ChikoFirebaseStateHandler stateHandler,
                             ChikoFirebaseConfigExportHandler exportConfigHandler,
                             ChikoFirebaseCommandCompletionHandler completionHandler);

bool getChikoFirebaseRobotId(char* output, size_t outputCapacity);
bool isChikoFirebaseConfigured();
bool isChikoFirebaseTlsTimeValid();
void notifyChikoFirebaseStateChanged();

#endif
