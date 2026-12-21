#include "chiko_wifi_server.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <stdio.h>
#include <string.h>

#include <ArduinoJson.h>
#include <chiko_custom_actions.h>
#include <chiko_logs.h>
#include <chiko_settings.h>
#include <chiko_wifi.h>

namespace {
WebServer wifiServer(80);
DNSServer captiveDnsServer;
TaskHandle_t wifiServerTaskHandle = nullptr;
portMUX_TYPE wifiServerTaskMux = portMUX_INITIALIZER_UNLOCKED;
bool wifiServerTaskStarting = false;
bool wifiServerConfigured = false;
bool captiveDnsStarted = false;
unsigned long lastCaptiveDnsStartAttempt = 0;
const char LOG_TAG[] = "WIFI_SERVER";
constexpr unsigned long CAPTIVE_DNS_RETRY_INTERVAL_MS = 5000;
constexpr uint32_t WIFI_SERVER_TASK_STACK_SIZE = 10000;
constexpr uint8_t PLAYGROUND_BUTTON_COUNT = 3;
constexpr uint8_t PLAYGROUND_BUTTONS_VERSION = 1;
constexpr size_t PLAYGROUND_BUTTON_LABEL_CAPACITY = 25;
constexpr uint8_t PLAYGROUND_BUTTON_DISABLED = 0;
constexpr uint8_t PLAYGROUND_BUTTON_ACTION = 1;
constexpr uint8_t PLAYGROUND_BUTTON_EYES = 2;
constexpr uint8_t PLAYGROUND_BUTTON_ACT = 3;
constexpr uint8_t DIRECTION_PAD_BINDING_COUNT = 4;
constexpr uint8_t DIRECTION_PAD_BINDINGS_VERSION = 1;
constexpr uint8_t DOUBLE_TAP_BINDING_COUNT = 6;
constexpr uint8_t DOUBLE_TAP_BINDINGS_VERSION = 2;
constexpr uint8_t DOUBLE_TAP_MAX_LOOP_COUNT = 5;
constexpr uint8_t DIRECTION_PAD_UNASSIGNED = 0;
constexpr uint8_t DIRECTION_PAD_ACTION = 1;
constexpr uint8_t DIRECTION_PAD_LEGACY_DISABLED = 2;
constexpr uint8_t DIRECTION_PAD_ACT = 3;
constexpr uint8_t DOUBLE_TAP_BINDINGS_ACTION = 1;
constexpr uint8_t DOUBLE_TAP_BINDINGS_ACT = 2;
constexpr uint8_t DOUBLE_TAP_BINDINGS_FACE = 3;
const char PLAYGROUND_BUTTONS_NAMESPACE[] = "chiko_play";
const char PLAYGROUND_BUTTONS_KEY[] = "buttons";
const char DIRECTION_PAD_NAMESPACE[] = "chiko_dpad";
const char DIRECTION_PAD_KEY[] = "bindings";
const char DOUBLE_TAP_NAMESPACE[] = "chiko_tap";
const char DOUBLE_TAP_KEY[] = "bindings";

struct PlaygroundButton {
  char label[PLAYGROUND_BUTTON_LABEL_CAPACITY];
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t type;
  uint8_t eyeTarget;
};

struct StoredPlaygroundButtons {
  uint8_t version;
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT];
};

struct DirectionPadBinding {
  char actionName[CUSTOM_ACTION_NAME_CAPACITY];
  uint8_t type;
};

struct StoredDirectionPadBindings {
  uint8_t version;
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT];
};

struct StoredDoubleTapBindings {
  uint8_t version;
  WifiDoubleTapBinding bindings[DOUBLE_TAP_BINDING_COUNT];
};

struct LegacyWifiDoubleTapBinding {
  uint8_t type;
  char target[WIFI_DOUBLE_TAP_TARGET_CAPACITY];
  int8_t faceSlot;
};

struct LegacyStoredDoubleTapBindings {
  uint8_t version;
  LegacyWifiDoubleTapBinding bindings[DOUBLE_TAP_BINDING_COUNT];
};

bool saveDoubleTapBindings(const WifiDoubleTapBinding* bindings);

size_t boundedStringLength(const char* value, size_t capacity) {
  size_t length = 0;
  while (length < capacity && value[length] != '\0') {
    ++length;
  }
  return length;
}

bool isValidPlaygroundLabel(const char* label) {
  const size_t length =
      boundedStringLength(label, PLAYGROUND_BUTTON_LABEL_CAPACITY);
  if (length == 0 || length >= PLAYGROUND_BUTTON_LABEL_CAPACITY) {
    return false;
  }
  bool hasNonSpace = false;
  for (size_t index = 0; index < length; ++index) {
    const unsigned char character = static_cast<unsigned char>(label[index]);
    if (character < 0x20 || character > 0x7e) {
      return false;
    }
    hasNonSpace = hasNonSpace || character != ' ';
  }
  return hasNonSpace;
}

void makeDefaultPlaygroundButtons(PlaygroundButton* buttons) {
  memset(buttons, 0, sizeof(PlaygroundButton) * PLAYGROUND_BUTTON_COUNT);
  snprintf(buttons[0].label, sizeof(buttons[0].label), "%s", "Happy");
  snprintf(buttons[1].label, sizeof(buttons[1].label), "%s", "Sleepy");
  snprintf(buttons[2].label, sizeof(buttons[2].label), "%s", "Blink");
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    buttons[index].type = PLAYGROUND_BUTTON_EYES;
  }
  buttons[0].eyeTarget = CUSTOM_ACTION_EYE_HAPPY;
  buttons[1].eyeTarget = CUSTOM_ACTION_EYE_SLEEPY;
  buttons[2].eyeTarget = CUSTOM_ACTION_EYE_BLINK;
}

bool isValidPlaygroundButtons(const PlaygroundButton* buttons) {
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    const PlaygroundButton& button = buttons[index];
    if (!isValidPlaygroundLabel(button.label) ||
        button.type > PLAYGROUND_BUTTON_ACT) {
      return false;
    }
    if (button.type == PLAYGROUND_BUTTON_ACTION ||
        button.type == PLAYGROUND_BUTTON_ACT) {
      const size_t actionNameLength =
          boundedStringLength(button.actionName, sizeof(button.actionName));
      if (actionNameLength == 0 ||
          actionNameLength >= sizeof(button.actionName)) {
        return false;
      }
    }
    if (button.type == PLAYGROUND_BUTTON_EYES &&
        button.eyeTarget > CUSTOM_ACTION_EYE_BLINK) {
      return false;
    }
  }
  return true;
}

bool loadPlaygroundButtons(PlaygroundButton* buttons) {
  Preferences preferences;
  if (!preferences.begin(PLAYGROUND_BUTTONS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Playground button settings.");
    return false;
  }
  const size_t storedSize = preferences.getBytesLength(PLAYGROUND_BUTTONS_KEY);
  if (storedSize == 0) {
    makeDefaultPlaygroundButtons(buttons);
    preferences.end();
    return true;
  }

  StoredPlaygroundButtons stored = {};
  const bool loaded =
      storedSize == sizeof(stored) &&
      preferences.getBytes(PLAYGROUND_BUTTONS_KEY, &stored, sizeof(stored)) ==
          sizeof(stored) &&
      stored.version == PLAYGROUND_BUTTONS_VERSION &&
      isValidPlaygroundButtons(stored.buttons);
  preferences.end();
  if (!loaded) {
    chikoLog(LOG_TAG, "Stored Playground button settings are invalid.");
    return false;
  }
  memcpy(buttons, stored.buttons, sizeof(stored.buttons));
  return true;
}

bool savePlaygroundButtons(const PlaygroundButton* buttons) {
  if (!isValidPlaygroundButtons(buttons)) {
    return false;
  }
  StoredPlaygroundButtons stored = {};
  stored.version = PLAYGROUND_BUTTONS_VERSION;
  memcpy(stored.buttons, buttons, sizeof(stored.buttons));

  Preferences preferences;
  if (!preferences.begin(PLAYGROUND_BUTTONS_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open Playground button settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(PLAYGROUND_BUTTONS_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write Playground button settings.");
  }
  return saved;
}

bool isValidDirectionPadBindings(const DirectionPadBinding* bindings) {
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    const DirectionPadBinding& binding = bindings[index];
    if (binding.type > DIRECTION_PAD_ACT) {
      return false;
    }
    if (binding.type == DIRECTION_PAD_ACTION ||
        binding.type == DIRECTION_PAD_ACT) {
      const size_t actionNameLength =
          boundedStringLength(binding.actionName, sizeof(binding.actionName));
      if (actionNameLength == 0 ||
          actionNameLength >= sizeof(binding.actionName)) {
        return false;
      }
    }
  }
  return true;
}

void makeDefaultDirectionPadBindings(DirectionPadBinding* bindings) {
  memset(bindings, 0, sizeof(DirectionPadBinding) *
                          DIRECTION_PAD_BINDING_COUNT);
}

bool loadDirectionPadBindings(DirectionPadBinding* bindings) {
  Preferences preferences;
  if (!preferences.begin(DIRECTION_PAD_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open direction pad settings.");
    return false;
  }
  const size_t storedSize = preferences.getBytesLength(DIRECTION_PAD_KEY);
  if (storedSize == 0) {
    makeDefaultDirectionPadBindings(bindings);
    preferences.end();
    return true;
  }

  StoredDirectionPadBindings stored = {};
  const bool loaded =
      storedSize == sizeof(stored) &&
      preferences.getBytes(DIRECTION_PAD_KEY, &stored, sizeof(stored)) ==
          sizeof(stored) &&
      stored.version == DIRECTION_PAD_BINDINGS_VERSION &&
      isValidDirectionPadBindings(stored.bindings);
  preferences.end();
  if (!loaded) {
    chikoLog(LOG_TAG, "Stored direction pad settings are invalid.");
    return false;
  }
  memcpy(bindings, stored.bindings, sizeof(stored.bindings));
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    if (bindings[index].type != DIRECTION_PAD_ACTION &&
        bindings[index].type != DIRECTION_PAD_ACT) {
      bindings[index].type = DIRECTION_PAD_UNASSIGNED;
      bindings[index].actionName[0] = '\0';
    }
  }
  return true;
}

bool saveDirectionPadBindings(const DirectionPadBinding* bindings) {
  if (!isValidDirectionPadBindings(bindings)) {
    return false;
  }
  StoredDirectionPadBindings stored = {};
  stored.version = DIRECTION_PAD_BINDINGS_VERSION;
  memcpy(stored.bindings, bindings, sizeof(stored.bindings));

  Preferences preferences;
  if (!preferences.begin(DIRECTION_PAD_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open direction pad settings for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(DIRECTION_PAD_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write direction pad settings.");
  }
  return saved;
}

void makeDefaultDoubleTapBindings(WifiDoubleTapBinding* bindings) {
  memset(bindings, 0,
         sizeof(WifiDoubleTapBinding) * DOUBLE_TAP_BINDING_COUNT);
  for (uint8_t index = 0; index < DOUBLE_TAP_BINDING_COUNT; ++index) {
    bindings[index].type = WIFI_DOUBLE_TAP_DEFAULT;
    bindings[index].faceSlot = -1;
    bindings[index].loopCount = 1;
  }
}

bool isValidDoubleTapBindings(const WifiDoubleTapBinding* bindings) {
  for (uint8_t index = 0; index < DOUBLE_TAP_BINDING_COUNT; ++index) {
    const WifiDoubleTapBinding& binding = bindings[index];
    if (binding.type > DOUBLE_TAP_BINDINGS_FACE) return false;
    if (binding.type == DOUBLE_TAP_BINDINGS_ACTION ||
        binding.type == DOUBLE_TAP_BINDINGS_ACT) {
      const size_t targetLength =
          boundedStringLength(binding.target, sizeof(binding.target));
      if (targetLength == 0 || targetLength >= sizeof(binding.target)) {
        return false;
      }
    } else if (binding.type == DOUBLE_TAP_BINDINGS_FACE &&
               (binding.faceSlot < 0 || binding.faceSlot >= 6)) {
      return false;
    }
    if (binding.loopCount == 0 ||
        binding.loopCount > DOUBLE_TAP_MAX_LOOP_COUNT ||
        (binding.type == DOUBLE_TAP_BINDINGS_ACT && binding.loopCount != 1)) {
      return false;
    }
  }
  return true;
}

bool loadDoubleTapBindings(WifiDoubleTapBinding* bindings) {
  Preferences preferences;
  if (!preferences.begin(DOUBLE_TAP_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open double-tap assignments.");
    return false;
  }
  const size_t storedSize = preferences.getBytesLength(DOUBLE_TAP_KEY);
  if (storedSize == 0) {
    makeDefaultDoubleTapBindings(bindings);
    preferences.end();
    CustomActionCollection actions = {};
    if (getCustomActions(&actions)) {
      for (uint8_t index = 0; index < actions.count; ++index) {
        const CustomActionDefinition& action = actions.actions[index];
        const int8_t face = action.gestureFace;
        if (face < 0 || face >= DOUBLE_TAP_BINDING_COUNT) continue;
        WifiDoubleTapBinding& binding = bindings[face];
        binding.type = DOUBLE_TAP_BINDINGS_ACTION;
        snprintf(binding.target, sizeof(binding.target), "%s", action.name);
      }
    }
    return true;
  }

  if (storedSize == sizeof(LegacyStoredDoubleTapBindings)) {
    LegacyStoredDoubleTapBindings legacy = {};
    const bool loaded =
        preferences.getBytes(DOUBLE_TAP_KEY, &legacy, sizeof(legacy)) ==
            sizeof(legacy) &&
        legacy.version == 1;
    preferences.end();
    if (!loaded) {
      chikoLog(LOG_TAG, "Stored double-tap assignments are invalid.");
      return false;
    }
    makeDefaultDoubleTapBindings(bindings);
    for (uint8_t index = 0; index < DOUBLE_TAP_BINDING_COUNT; ++index) {
      bindings[index].type = legacy.bindings[index].type;
      memcpy(bindings[index].target, legacy.bindings[index].target,
             sizeof(bindings[index].target));
      bindings[index].faceSlot = legacy.bindings[index].faceSlot;
    }
    if (!isValidDoubleTapBindings(bindings) ||
        !saveDoubleTapBindings(bindings)) {
      return false;
    }
    return true;
  }
  StoredDoubleTapBindings stored = {};
  const bool loaded =
      storedSize == sizeof(stored) &&
      preferences.getBytes(DOUBLE_TAP_KEY, &stored, sizeof(stored)) ==
          sizeof(stored) &&
      stored.version == DOUBLE_TAP_BINDINGS_VERSION &&
      isValidDoubleTapBindings(stored.bindings);
  preferences.end();
  if (!loaded) {
    chikoLog(LOG_TAG, "Stored double-tap assignments are invalid.");
    return false;
  }
  memcpy(bindings, stored.bindings, sizeof(stored.bindings));
  return true;
}

bool saveDoubleTapBindings(const WifiDoubleTapBinding* bindings) {
  if (!isValidDoubleTapBindings(bindings)) return false;
  StoredDoubleTapBindings stored = {};
  stored.version = DOUBLE_TAP_BINDINGS_VERSION;
  memcpy(stored.bindings, bindings, sizeof(stored.bindings));

  Preferences preferences;
  if (!preferences.begin(DOUBLE_TAP_NAMESPACE, false)) {
    chikoLog(LOG_TAG, "Could not open double-tap assignments for writing.");
    return false;
  }
  const bool saved =
      preferences.putBytes(DOUBLE_TAP_KEY, &stored, sizeof(stored)) ==
      sizeof(stored);
  preferences.end();
  if (!saved) {
    chikoLog(LOG_TAG, "Failed to write double-tap assignments.");
  }
  return saved;
}

String makeWifiSetupPage(const String& message = "") {
  ChikoSettings settings = {};
  getChikoSettings(&settings);
  String page;
  page.reserve(1800);
  page += F("<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">");
  page += F("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
  page += F("<title>ChikoBot Wi-Fi setup</title><style>");
  page += F("body{margin:0;padding:24px;background:#0b1524;color:#edf4ff;font:16px system-ui}");
  page += F("main{max-width:440px;margin:6vh auto;padding:24px;border:1px solid #38516d;");
  page += F("border-radius:18px;background:#12243a}p{color:#aabbd0;line-height:1.5}");
  page += F("label{display:block;margin:16px 0 6px}input{box-sizing:border-box;width:100%;");
  page += F("padding:12px;border:1px solid #38516d;border-radius:10px;");
  page += F("background:#0b1524;color:#edf4ff;font:inherit}");
  page += F("button{width:100%;margin-top:20px;padding:13px;border:0;border-radius:10px;");
  page += F("background:#51c6f2;color:#071827;font-weight:700;font:inherit}");
  page += F(".message{color:#62e6a8}</style><main><h1>Wi-Fi setup</h1>");
  page += F("<p>This local page is only for connecting ChikoBot to Wi-Fi.");
  page += F(" Use the Firebase-hosted dashboard for robot controls and settings.</p>");
  if (message.length() > 0) {
    page += F("<p class=\"message\">");
    for (size_t index = 0; index < message.length(); ++index) {
      const char character = message.charAt(index);
      if (character == '<') page += F("&lt;");
      else if (character == '>') page += F("&gt;");
      else if (character == '&') page += F("&amp;");
      else page += character;
    }
    page += F("</p>");
  }
  page += F("<form method=\"post\" action=\"/wifi\"><label for=\"ssid\">Network name (SSID)</label>");
  page += F("<input id=\"ssid\" name=\"ssid\" maxlength=\"32\" required autocomplete=\"off\" value=\"");
  for (size_t index = 0; settings.stationSsid[index] != '\0'; ++index) {
    const char character = settings.stationSsid[index];
    if (character == '"') page += F("&quot;");
    else if (character == '&') page += F("&amp;");
    else if (character == '<') page += F("&lt;");
    else if (character == '>') page += F("&gt;");
    else page += character;
  }
  page += F("\"><label for=\"password\">Network password</label>");
  page += F("<input id=\"password\" name=\"password\" type=\"password\" maxlength=\"63\" autocomplete=\"new-password\">");
  page += F("<p>Leave the password empty for an open Wi-Fi network.</p>");
  page += F("<button type=\"submit\">Save and connect</button></form></main></html>");
  return page;
}

void handleWifiSetupPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "text/html; charset=utf-8", makeWifiSetupPage());
}

void handleSaveWifiCredentials() {
  const String ssid = wifiServer.arg("ssid");
  const String password = wifiServer.arg("password");
  if (ssid.length() == 0 || ssid.length() > 32 ||
      password.length() > 63 ||
      (password.length() > 0 && password.length() < 8)) {
    wifiServer.send(400, "text/html; charset=utf-8",
                    makeWifiSetupPage("SSID or password is invalid."));
    return;
  }
  for (size_t index = 0; index < ssid.length(); ++index) {
    const unsigned char character =
        static_cast<unsigned char>(ssid.charAt(index));
    if (character < 0x20 || character > 0x7e) {
      wifiServer.send(400, "text/html; charset=utf-8",
                      makeWifiSetupPage("SSID contains unsupported characters."));
      return;
    }
  }

  ChikoSettings settings = {};
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "text/plain", "Wi-Fi settings are unavailable.");
    return;
  }
  memset(settings.stationSsid, 0, sizeof(settings.stationSsid));
  memset(settings.stationPassword, 0, sizeof(settings.stationPassword));
  memcpy(settings.stationSsid, ssid.c_str(), ssid.length());
  memcpy(settings.stationPassword, password.c_str(), password.length());
  settings.wifiBootMode = CHIKO_WIFI_BOOT_STATION;
  if (!saveChikoSettings(&settings)) {
    wifiServer.send(500, "text/html; charset=utf-8",
                    makeWifiSetupPage("Could not save Wi-Fi settings."));
    return;
  }
  wifiServer.send(200, "text/html; charset=utf-8",
                  makeWifiSetupPage(
                      "Saved. The robot is connecting; the access point will close."));
  requestWifiSettingsApply();
}

bool copySettingString(const String& source, char* destination,
                       size_t destinationSize, bool allowEmpty) {
  const size_t length = source.length();
  if (length >= destinationSize || (!allowEmpty && length == 0)) {
    return false;
  }
  for (size_t index = 0; index < length; ++index) {
    if (source.charAt(index) == '\0') {
      return false;
    }
  }
  memcpy(destination, source.c_str(), length);
  destination[length] = '\0';
  return true;
}

bool parseJsonInteger(JsonVariantConst source, long minimum, long maximum,
                      long* value) {
  if (!source.is<long>()) {
    return false;
  }
  const long parsed = source.as<long>();
  if (parsed < minimum || parsed > maximum) {
    return false;
  }
  *value = parsed;
  return true;
}

bool customActionExists(const CustomActionCollection& actions,
                        const char* name, uint8_t* index) {
  for (uint8_t actionIndex = 0; actionIndex < actions.count; ++actionIndex) {
    if (strcmp(actions.actions[actionIndex].name, name) == 0) {
      *index = actionIndex;
      return true;
    }
  }
  return false;
}

bool customActExists(const CustomActCollection& acts,
                     const char* name, uint8_t* index) {
  for (uint8_t actIndex = 0; actIndex < acts.count; ++actIndex) {
    if (strcmp(acts.acts[actIndex].name, name) == 0) {
      *index = actIndex;
      return true;
    }
  }
  return false;
}

// API misses return JSON errors; browser page misses go back to the home page.
void handleUnknownPage() {
  if (wifiServer.uri().startsWith("/api/")) {
    wifiServer.send(404, "application/json", "{\"error\":\"not found\"}");
    return;
  }
  if (WiFi.getMode() == WIFI_AP) {
    ChikoSettings settings;
    if (!getChikoSettings(&settings) || !settings.captivePortalEnabled) {
      wifiServer.send(404, "text/plain", "not found");
      return;
    }
  }
  wifiServer.sendHeader("Location", "/", true);
  wifiServer.send(302, "text/plain", "");
}

void serviceCaptivePortalDns() {
  ChikoSettings settings;
  const bool captivePortalEnabled =
      WiFi.getMode() == WIFI_AP && getChikoSettings(&settings) &&
      settings.captivePortalEnabled != 0;
  if (!captivePortalEnabled) {
    if (captiveDnsStarted) {
      captiveDnsServer.stop();
      captiveDnsStarted = false;
    }
    lastCaptiveDnsStartAttempt = 0;
    return;
  }

  if (!captiveDnsStarted &&
      (lastCaptiveDnsStartAttempt == 0 ||
       millis() - lastCaptiveDnsStartAttempt >=
           CAPTIVE_DNS_RETRY_INTERVAL_MS)) {
    lastCaptiveDnsStartAttempt = millis();
    const IPAddress apAddress = WiFi.softAPIP();
    if (apAddress[0] != 0) {
      captiveDnsStarted =
          captiveDnsServer.start(53, "*", apAddress);
      if (!captiveDnsStarted) {
        chikoLog(LOG_TAG, "Failed to start captive portal DNS.");
      }
    }
  }

  if (captiveDnsStarted) {
    captiveDnsServer.processNextRequest();
  }
}

void WifiLandingPageServerTask(void*) {
  while (true) {
    portENTER_CRITICAL(&wifiServerTaskMux);
    const bool starting = wifiServerTaskStarting;
    portEXIT_CRITICAL(&wifiServerTaskMux);
    if (!starting) break;
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  bool serverStarted = false;
  while (WiFi.getMode() == WIFI_AP) {
    if (!serverStarted) {
      wifiServer.begin();
      serverStarted = true;
    }
    wifiServer.handleClient();
    serviceCaptivePortalDns();
    vTaskDelay(pdMS_TO_TICKS(10));
  }
  if (serverStarted) wifiServer.stop();
  if (captiveDnsStarted) {
    captiveDnsServer.stop();
    captiveDnsStarted = false;
  }
  lastCaptiveDnsStartAttempt = 0;
  portENTER_CRITICAL(&wifiServerTaskMux);
  wifiServerTaskHandle = nullptr;
  portEXIT_CRITICAL(&wifiServerTaskMux);
  chikoLog(LOG_TAG, "Stopped WiFi setup server outside access point mode.");
  vTaskDelete(nullptr);
}

}  // namespace

  bool exportWifiPlaygroundConfig(char* output, size_t outputCapacity) {
    PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
    DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
    WifiDoubleTapBinding doubleTapBindings[DOUBLE_TAP_BINDING_COUNT] = {};
    if (!loadPlaygroundButtons(buttons) ||
        !loadDirectionPadBindings(bindings) ||
        !loadDoubleTapBindings(doubleTapBindings)) {
      return false;
    }
    JsonDocument document;
    JsonArray buttonArray = document["buttons"].to<JsonArray>();
    for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
      const PlaygroundButton& button = buttons[index];
      JsonObject item = buttonArray.add<JsonObject>();
      item["label"] = button.label;
      item["type"] = button.type;
      item["actionName"] =
          button.type == PLAYGROUND_BUTTON_ACTION ? button.actionName : "";
      item["actName"] =
          button.type == PLAYGROUND_BUTTON_ACT ? button.actionName : "";
      item["eyeTarget"] = button.eyeTarget;
    }
    JsonArray bindingArray = document["dpadBindings"].to<JsonArray>();
    for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
      JsonObject item = bindingArray.add<JsonObject>();
      item["type"] = bindings[index].type;
      item["actionName"] = bindings[index].actionName;
    }
    JsonArray doubleTapArray = document["doubleTapBindings"].to<JsonArray>();
    for (uint8_t index = 0; index < DOUBLE_TAP_BINDING_COUNT; ++index) {
      JsonObject item = doubleTapArray.add<JsonObject>();
      const WifiDoubleTapBinding& binding = doubleTapBindings[index];
      item["type"] = binding.type;
      if (binding.type == DOUBLE_TAP_BINDINGS_ACTION ||
          binding.type == DOUBLE_TAP_BINDINGS_ACT) {
        item["target"] = binding.target;
      } else if (binding.type == DOUBLE_TAP_BINDINGS_FACE) {
        item["target"] = binding.faceSlot;
      }
      item["loopCount"] = binding.loopCount;
    }
    if (measureJson(document) + 1 > outputCapacity) {
      return false;
    }
    serializeJson(document, output, outputCapacity);
    return true;
  }

  bool applyWifiPlaygroundConfig(const char* configJson) {
    JsonDocument document;
    if (deserializeJson(document, configJson) ||
        !document["buttons"].is<JsonArrayConst>() ||
        !document["dpadBindings"].is<JsonArrayConst>()) {
      return false;
    }
    JsonArrayConst remoteButtons = document["buttons"].as<JsonArrayConst>();
    JsonArrayConst remoteBindings =
        document["dpadBindings"].as<JsonArrayConst>();
    if (remoteButtons.size() != PLAYGROUND_BUTTON_COUNT ||
        remoteBindings.size() != DIRECTION_PAD_BINDING_COUNT) {
      return false;
    }
    JsonArrayConst remoteDoubleTapBindings =
        document["doubleTapBindings"].as<JsonArrayConst>();
    if (!document["doubleTapBindings"].isNull() &&
        (!remoteDoubleTapBindings ||
         remoteDoubleTapBindings.size() != DOUBLE_TAP_BINDING_COUNT)) {
      return false;
    }

    PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
    DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
    WifiDoubleTapBinding doubleTapBindings[DOUBLE_TAP_BINDING_COUNT] = {};
    CustomActionCollection actions = {};
    CustomActCollection acts = {};
    bool actionsLoaded = false;
    bool actsLoaded = false;
    uint8_t index = 0;
    for (JsonObjectConst item : remoteButtons) {
      PlaygroundButton& button = buttons[index++];
      long type = 0;
      long eyeTarget = 0;
      if (!copySettingString(item["label"].as<String>(), button.label,
                             sizeof(button.label), false) ||
          !parseJsonInteger(item["type"], PLAYGROUND_BUTTON_DISABLED,
                            PLAYGROUND_BUTTON_ACT, &type) ||
          !parseJsonInteger(item["eyeTarget"], LOOK_STRAIGHT,
                            CUSTOM_ACTION_EYE_BLINK, &eyeTarget)) {
        return false;
      }
      button.type = static_cast<uint8_t>(type);
      button.eyeTarget = static_cast<uint8_t>(eyeTarget);
      if (type == PLAYGROUND_BUTTON_ACTION ||
          type == PLAYGROUND_BUTTON_ACT) {
        const char* field =
            type == PLAYGROUND_BUTTON_ACTION ? "actionName" : "actName";
        if (!item[field].is<const char*>() ||
            !copySettingString(item[field].as<String>(), button.actionName,
                               sizeof(button.actionName), false)) {
          return false;
        }
        if (type == PLAYGROUND_BUTTON_ACTION) {
          if (!actionsLoaded && !getCustomActions(&actions)) {
            return false;
          }
          actionsLoaded = true;
          uint8_t actionIndex = 0;
          if (!customActionExists(actions, button.actionName, &actionIndex)) {
            return false;
          }
        } else {
          if (!actsLoaded && !getCustomActs(&acts)) {
            return false;
          }
          actsLoaded = true;
          uint8_t actIndex = 0;
          if (!customActExists(acts, button.actionName, &actIndex)) {
            return false;
          }
        }
      }
    }
    if (!isValidPlaygroundButtons(buttons)) {
      return false;
    }

    index = 0;
    for (JsonObjectConst item : remoteBindings) {
      DirectionPadBinding& binding = bindings[index++];
      long type = 0;
      if (!parseJsonInteger(item["type"], DIRECTION_PAD_UNASSIGNED,
                            DIRECTION_PAD_ACT, &type) ||
          type == DIRECTION_PAD_LEGACY_DISABLED) {
        return false;
      }
      binding.type = static_cast<uint8_t>(type);
      if (type == DIRECTION_PAD_ACTION || type == DIRECTION_PAD_ACT) {
        if (!item["actionName"].is<const char*>() ||
            !copySettingString(item["actionName"].as<String>(),
                               binding.actionName, sizeof(binding.actionName),
                               false)) {
          return false;
        }
        if (type == DIRECTION_PAD_ACTION) {
          if (!actionsLoaded && !getCustomActions(&actions)) {
            return false;
          }
          actionsLoaded = true;
          uint8_t actionIndex = 0;
          if (!customActionExists(actions, binding.actionName, &actionIndex)) {
            return false;
          }
        } else {
          if (!actsLoaded && !getCustomActs(&acts)) {
            return false;
          }
          actsLoaded = true;
          uint8_t actIndex = 0;
          if (!customActExists(acts, binding.actionName, &actIndex)) {
            return false;
          }
        }
      }
    }
    if (!isValidDirectionPadBindings(bindings)) return false;
    if (!remoteDoubleTapBindings) {
      makeDefaultDoubleTapBindings(doubleTapBindings);
      if (!getCustomActions(&actions)) return false;
      for (uint8_t actionIndex = 0; actionIndex < actions.count;
           ++actionIndex) {
        const CustomActionDefinition& action = actions.actions[actionIndex];
        const int8_t face = action.gestureFace;
        if (face < 0 || face >= DOUBLE_TAP_BINDING_COUNT) continue;
        WifiDoubleTapBinding& binding = doubleTapBindings[face];
        binding.type = DOUBLE_TAP_BINDINGS_ACTION;
        snprintf(binding.target, sizeof(binding.target), "%s", action.name);
      }
    } else {
      index = 0;
      for (JsonObjectConst item : remoteDoubleTapBindings) {
        WifiDoubleTapBinding& binding = doubleTapBindings[index++];
        long type = 0;
        if (!parseJsonInteger(item["type"], WIFI_DOUBLE_TAP_DEFAULT,
                              DOUBLE_TAP_BINDINGS_FACE, &type)) {
          return false;
        }
        binding.type = static_cast<uint8_t>(type);
        binding.faceSlot = -1;
        long loopCount = 1;
        if (!item["loopCount"].isNull() &&
            !parseJsonInteger(item["loopCount"], 1,
                              DOUBLE_TAP_MAX_LOOP_COUNT, &loopCount)) {
          return false;
        }
        binding.loopCount = static_cast<uint8_t>(loopCount);
        if (binding.type == DOUBLE_TAP_BINDINGS_ACT &&
            binding.loopCount != 1) {
          return false;
        }
        if (binding.type == DOUBLE_TAP_BINDINGS_ACTION ||
            binding.type == DOUBLE_TAP_BINDINGS_ACT) {
          if (!item["target"].is<const char*>() ||
              !copySettingString(item["target"].as<String>(), binding.target,
                                 sizeof(binding.target), false)) {
            return false;
          }
          if (binding.type == DOUBLE_TAP_BINDINGS_ACTION) {
            if (!actionsLoaded && !getCustomActions(&actions)) return false;
            actionsLoaded = true;
            uint8_t actionIndex = 0;
            if (!customActionExists(actions, binding.target, &actionIndex)) {
              return false;
            }
          } else {
            if (!actsLoaded && !getCustomActs(&acts)) return false;
            actsLoaded = true;
            uint8_t actIndex = 0;
            if (!customActExists(acts, binding.target, &actIndex)) return false;
          }
        } else if (binding.type == DOUBLE_TAP_BINDINGS_FACE) {
          long slot = 0;
          if (!parseJsonInteger(item["target"], 0, 5, &slot)) return false;
          binding.faceSlot = static_cast<int8_t>(slot);
        }
      }
    }
    if (!isValidDoubleTapBindings(doubleTapBindings) ||
        !savePlaygroundButtons(buttons) ||
        !saveDirectionPadBindings(bindings) ||
        !saveDoubleTapBindings(doubleTapBindings)) {
      return false;
    }
    return true;
  }

bool getWifiDoubleTapBinding(uint8_t face, WifiDoubleTapBinding* binding) {
  if (face >= DOUBLE_TAP_BINDING_COUNT || binding == nullptr) return false;
  WifiDoubleTapBinding bindings[DOUBLE_TAP_BINDING_COUNT] = {};
  if (!loadDoubleTapBindings(bindings)) return false;
  *binding = bindings[face];
  return true;
}

bool startWifiLandingPageServer() {
  portENTER_CRITICAL(&wifiServerTaskMux);
  if (wifiServerTaskHandle != nullptr || wifiServerTaskStarting) {
    portEXIT_CRITICAL(&wifiServerTaskMux);
    return true;
  }
  wifiServerTaskStarting = true;
  portEXIT_CRITICAL(&wifiServerTaskMux);
  if (!wifiServerConfigured) {
    wifiServer.on("/", HTTP_GET, handleWifiSetupPage);
    wifiServer.on("/wifi", HTTP_GET, handleWifiSetupPage);
    wifiServer.on("/wifi", HTTP_POST, handleSaveWifiCredentials);
    wifiServer.onNotFound(handleUnknownPage);
    wifiServerConfigured = true;
  }

  TaskHandle_t taskHandle = nullptr;
  const BaseType_t result = xTaskCreatePinnedToCore(
      WifiLandingPageServerTask, "WifiLandingPageServer",
      WIFI_SERVER_TASK_STACK_SIZE, nullptr, 1,
      &taskHandle, 1);
  portENTER_CRITICAL(&wifiServerTaskMux);
  wifiServerTaskHandle = result == pdPASS ? taskHandle : nullptr;
  wifiServerTaskStarting = false;
  portEXIT_CRITICAL(&wifiServerTaskMux);
  if (result != pdPASS) {
    return false;
  }

  return true;
}
