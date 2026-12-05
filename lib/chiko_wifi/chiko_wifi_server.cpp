#include "chiko_wifi_server.h"

#include <Arduino.h>
#include <DNSServer.h>
#include <Preferences.h>
#include <WebServer.h>
#include <WiFi.h>
#include <esp_wifi.h>
#include <freertos/FreeRTOS.h>
#include <freertos/task.h>
#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

#include <chiko_battery.h>
#include <chiko_BMA250.h>
#include <chiko_clock.h>
#include <chiko_custom_actions.h>
#include <chiko_joint.h>
#include <chiko_logs.h>
#include <chiko_settings.h>
#include <chiko_wifi.h>

namespace {

WebServer wifiServer(80);
DNSServer captiveDnsServer;
TaskHandle_t wifiServerTaskHandle = nullptr;
TaskHandle_t offsetSaveTaskHandle = nullptr;
bool wifiServerConfigured = false;
bool captiveDnsStarted = false;
unsigned long lastCaptiveDnsStartAttempt = 0;
WifiRemoteControlHandler remoteControlHandler = nullptr;
WifiCalibrationReadyHandler calibrationReadyHandler = nullptr;
WifiJointPowerHandler jointPowerHandler = nullptr;
WifiCustomActionRunHandler customActionRunHandler = nullptr;
WifiCustomActionStopHandler customActionStopHandler = nullptr;
WifiCustomEyeHandler customEyeHandler = nullptr;
WifiCustomActionStatusHandler customActionStatusHandler = nullptr;
WifiCustomActionConfigChangedHandler customActionConfigChangedHandler = nullptr;
const char LOG_TAG[] = "WIFI_SERVER";
constexpr unsigned long CAPTIVE_DNS_RETRY_INTERVAL_MS = 5000;
constexpr uint8_t PLAYGROUND_BUTTON_COUNT = 3;
constexpr uint8_t PLAYGROUND_BUTTONS_VERSION = 1;
constexpr size_t PLAYGROUND_BUTTON_LABEL_CAPACITY = 25;
constexpr uint8_t PLAYGROUND_BUTTON_DISABLED = 0;
constexpr uint8_t PLAYGROUND_BUTTON_ACTION = 1;
constexpr uint8_t PLAYGROUND_BUTTON_EYES = 2;
constexpr uint8_t DIRECTION_PAD_BINDING_COUNT = 4;
constexpr uint8_t DIRECTION_PAD_BINDINGS_VERSION = 1;
constexpr uint8_t DIRECTION_PAD_UNASSIGNED = 0;
constexpr uint8_t DIRECTION_PAD_ACTION = 1;
constexpr uint8_t DIRECTION_PAD_LEGACY_DISABLED = 2;
const char PLAYGROUND_BUTTONS_NAMESPACE[] = "chiko_play";
const char PLAYGROUND_BUTTONS_KEY[] = "buttons";
const char DIRECTION_PAD_NAMESPACE[] = "chiko_dpad";
const char DIRECTION_PAD_KEY[] = "bindings";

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
        button.type > PLAYGROUND_BUTTON_EYES) {
      return false;
    }
    if (button.type == PLAYGROUND_BUTTON_ACTION) {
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
    if (binding.type > DIRECTION_PAD_LEGACY_DISABLED) {
      return false;
    }
    if (binding.type == DIRECTION_PAD_ACTION) {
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
    if (bindings[index].type != DIRECTION_PAD_ACTION) {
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

// Keep only the newest unsaved value for each joint instead of queuing every tap.
constexpr uint8_t JOINT_OFFSET_COUNT = 4;
const SelectedJoint OFFSET_JOINTS[JOINT_OFFSET_COUNT] = {
    LEFTFOOT, LEFTLEG, RIGHTFOOT, RIGHTLEG};
portMUX_TYPE offsetSaveStatusMux = portMUX_INITIALIZER_UNLOCKED;
float pendingOffsetValues[JOINT_OFFSET_COUNT] = {};
uint32_t pendingOffsetQueuedAt[JOINT_OFFSET_COUNT] = {};
bool pendingOffsetDirty[JOINT_OFFSET_COUNT] = {};
bool offsetSaveInProgress = false;
bool offsetSaveFailed = false;

int8_t getOffsetJointIndex(SelectedJoint joint) {
  for (uint8_t index = 0; index < JOINT_OFFSET_COUNT; ++index) {
    if (OFFSET_JOINTS[index] == joint) {
      return static_cast<int8_t>(index);
    }
  }
  return -1;
}

void OffsetSaveTask(void*) {
  for (;;) {
    ulTaskNotifyTake(pdTRUE, portMAX_DELAY);
    for (;;) {
      int8_t index = -1;
      float offset = 0.0f;
      uint32_t queuedAt = 0;

      portENTER_CRITICAL(&offsetSaveStatusMux);
      for (uint8_t candidate = 0; candidate < JOINT_OFFSET_COUNT; ++candidate) {
        if (pendingOffsetDirty[candidate]) {
          index = static_cast<int8_t>(candidate);
          offset = pendingOffsetValues[candidate];
          queuedAt = pendingOffsetQueuedAt[candidate];
          pendingOffsetDirty[candidate] = false;
          offsetSaveInProgress = true;
          break;
        }
      }
      if (index < 0) {
        offsetSaveInProgress = false;
      }
      portEXIT_CRITICAL(&offsetSaveStatusMux);

      if (index < 0) {
        break;
      }

      const uint32_t saveStartedAt = millis();
      const bool saved = persistJointOffset(OFFSET_JOINTS[index], offset);
      const uint32_t saveFinishedAt = millis();
      portENTER_CRITICAL(&offsetSaveStatusMux);
      if (!saved) {
        offsetSaveFailed = true;
      }
      offsetSaveInProgress = false;
      portEXIT_CRITICAL(&offsetSaveStatusMux);

      chikoLog(LOG_TAG,
               "Joint offset flash save %s (queued %lu ms, write %lu ms).",
               saved ? "succeeded" : "FAILED",
               static_cast<unsigned long>(saveStartedAt - queuedAt),
               static_cast<unsigned long>(saveFinishedAt - saveStartedAt));
    }
  }
}

bool startOffsetSaveWorker() {
  if (offsetSaveTaskHandle != nullptr) {
    return true;
  }

  // The HTTP server runs on core 1; keep flash persistence on the other core.
  const BaseType_t result = xTaskCreatePinnedToCore(
      OffsetSaveTask, "OffsetSave", 4096, nullptr, 1, &offsetSaveTaskHandle, 0);
  if (result != pdPASS) {
    offsetSaveTaskHandle = nullptr;
    chikoLog(LOG_TAG, "Failed to create joint offset save task.");
    return false;
  }
  return true;
}

bool scheduleOffsetSave(SelectedJoint joint, float offset) {
  const int8_t index = getOffsetJointIndex(joint);
  if (index < 0 || offsetSaveTaskHandle == nullptr) {
    return false;
  }

  portENTER_CRITICAL(&offsetSaveStatusMux);
  bool alreadyPending = offsetSaveInProgress;
  for (uint8_t candidate = 0; candidate < JOINT_OFFSET_COUNT; ++candidate) {
    alreadyPending = alreadyPending || pendingOffsetDirty[candidate];
  }
  if (!alreadyPending) {
    offsetSaveFailed = false;
  }
  pendingOffsetValues[index] = offset;
  pendingOffsetQueuedAt[index] = millis();
  pendingOffsetDirty[index] = true;
  portEXIT_CRITICAL(&offsetSaveStatusMux);

  xTaskNotifyGive(offsetSaveTaskHandle);
  return true;
}

// The remote page runs from flash and sends short form-encoded commands via fetch().
const char REMOTE_PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#12243a"><title>ChikoBot Playground</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1524;color:#edf4ff}
main{width:min(100%,520px);margin:auto;padding:24px 18px 40px}
a{color:#8ed8ff;text-decoration:none}.back{display:inline-block;margin-bottom:24px}
h1{font-size:clamp(1.8rem,8vw,2.5rem);margin:0 0 8px}
p{color:#aabbd0;line-height:1.5}.pad{display:grid;
grid-template-columns:repeat(3,minmax(0,1fr));grid-template-rows:repeat(3,82px);
gap:12px;width:min(100%,380px);margin:30px auto}
.pad button{display:grid;place-items:center;width:100%;height:100%;min-height:0;padding:0}
.pad button:disabled{opacity:.42;cursor:not-allowed}
.pad [data-direction="forward"]{grid-column:2;grid-row:1}
.pad [data-direction="left"]{grid-column:1;grid-row:2}
.pad [data-direction="stop"]{grid-column:2;grid-row:2}
.pad [data-direction="right"]{grid-column:3;grid-row:2}
.pad [data-direction="backward"]{grid-column:2;grid-row:3}
.pad svg{width:32px;height:32px;fill:none;stroke:currentColor;stroke-width:2;
stroke-linecap:round;stroke-linejoin:round}
.pad [data-direction="stop"] svg{fill:currentColor;stroke:none}
button{min-height:82px;border:1px solid #38516d;border-radius:22px;background:#1a2e47;
color:#fff;font-size:1.05rem;font-weight:700;touch-action:manipulation}
button:active{background:#24618a;transform:scale(.97)}.stop{background:#8c3342}
.status{text-align:center;min-height:24px}
.shortcut-grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;
width:min(100%,380px);margin:-12px auto 20px}
.shortcut-button{min-width:0;min-height:54px;padding:8px 4px;border-radius:14px;
font-size:.92rem;overflow-wrap:anywhere}
.shortcut-button:disabled{opacity:.5;cursor:not-allowed}
.customize{margin:0 auto 20px;width:min(100%,420px);padding:12px 14px;
border:1px solid #263d58;border-radius:14px;background:#0b1524}
.customize summary{cursor:pointer;font-weight:700}
.customize h3{margin:18px 0 8px}
.shortcut-setting{margin:12px 0;padding:12px;border:1px solid #263d58;border-radius:12px}
.shortcut-setting label{display:block;margin:8px 0 4px;font-size:.88rem;color:#aabbd0}
.shortcut-setting input,.shortcut-setting select{width:100%;min-height:42px;padding:8px 10px;
border:1px solid #38516d;border-radius:10px;background:#12243a;color:#edf4ff;font:inherit}
#playgroundControlsSettings>button{width:100%;min-height:50px;
margin-top:12px;border:0;border-radius:12px;
background:#51c6f2;color:#071827;font:inherit;font-weight:750}
.custom{margin-top:34px;padding:18px;border:1px solid #263d58;border-radius:18px;background:#12243a}
.custom h2{margin:0 0 8px}.action-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
gap:10px;width:min(100%,380px);margin:14px auto}
.action-tile{min-width:0;padding:12px;border:1px solid #38516d;border-radius:14px;background:#0b1524}
.action-tile strong{display:block;overflow-wrap:anywhere}
.action-controls{display:flex;gap:8px;margin-top:10px}
.icon-button{display:inline-grid;place-items:center;width:42px;height:42px;min-height:42px;padding:9px;
border:1px solid #38516d;border-radius:12px;background:#1a2e47;color:#edf4ff}
.icon-button svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;
stroke-linecap:round;stroke-linejoin:round}
.icon-button[data-action="run"] svg{fill:currentColor;stroke:none}
.icon-button[data-action="stop"] svg{fill:currentColor;stroke:none}
.icon-button.delete{background:#71303c}
.manage{display:block;text-align:center;margin:10px 0}
.power-button{display:block;width:min(100%,380px);min-height:54px;margin:10px auto;
border-radius:14px;background:#8c3342;font-size:1rem}
.power-button.enabled{background:#1a2e47}
</style></head><body><main>
<a class="back" href="/">&#8592; Home</a><h1>Playground</h1>
<p>Use the arrow pad to run your linked custom actions. Stop remains available.</p>
<div class="pad">
<button data-direction="forward" aria-label="Forward" title="Forward" disabled>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5m-6 6 6-6 6 6"/></svg></button>
<button data-direction="left" aria-label="Left" title="Left" disabled>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5m6-6-6 6 6 6"/></svg></button>
<button class="stop" data-direction="stop" aria-label="Stop" title="Stop">
<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="2"/></svg></button>
<button data-direction="right" aria-label="Right" title="Right" disabled>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14m-6-6 6 6-6 6"/></svg></button>
<button data-direction="backward" aria-label="Back" title="Back" disabled>
<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14m-6-6 6 6 6-6"/></svg></button>
</div>
<div id="playgroundShortcuts" class="shortcut-grid" aria-label="Custom buttons">
<button class="shortcut-button" type="button" disabled>Loading...</button></div>
<details class="customize"><summary>Customize buttons</summary>
<p>Link direction arrows to saved custom actions and set up the three extra buttons.</p>
<form id="playgroundControlsSettings">
<h3>Direction pad</h3>
<div id="directionPadSettingsRows"></div>
<h3>Extra custom buttons</h3>
<div id="playgroundButtonSettingsRows"></div>
<button type="submit" disabled>Save button settings</button>
</form><p id="controlSettingsStatus" class="status" role="status"></p></details>
<p id="shortcutStatus" class="status" role="status"></p>
<button id="jointPowerButton" class="power-button" type="button" disabled>Checking joints...</button>
<p id="jointPowerStatus" class="status" role="status"></p>
<p id="status" class="status" role="status"></p>
<section class="custom"><h2>Actions</h2>
<p>Tap an action to run it. Tap it again to stop and run its Exit routine.</p>
<div id="playgroundActions" class="action-grid">Loading actions...</div>
<p id="actionStatus" class="status" role="status"></p>
<a class="manage" href="/actions">Manage actions</a>
</section></main>
<script>
const statusText=document.getElementById("status");
const actionStatus=document.getElementById("actionStatus");
const actionButtons=document.getElementById("playgroundActions");
const playgroundShortcuts=document.getElementById("playgroundShortcuts");
const controlSettingsForm=document.getElementById("playgroundControlsSettings");
const controlSettingsStatus=document.getElementById("controlSettingsStatus");
const directionPadSettingsRows=document.getElementById("directionPadSettingsRows");
const shortcutSettingsRows=document.getElementById("playgroundButtonSettingsRows");
const shortcutStatus=document.getElementById("shortcutStatus");
const jointPowerButton=document.getElementById("jointPowerButton");
const jointPowerStatus=document.getElementById("jointPowerStatus");
let runningActionIndex=-1;
let actionStopRequested=false;
let jointsEnabled=true;
let playgroundActions=[];
let controlSettingsReady=false;
let directionPadBindings={
  forward:{type:0},left:{type:0},right:{type:0},backward:{type:0}
};
const directionPadOrder=["forward","left","right","backward"];
const directionLabels={
  forward:"Forward",left:"Left",right:"Right",backward:"Back"
};
const eyeTargets=[
  ["Straight",0],["Left",1],["Right",2],["Up",3],["Down",4],
  ["Happy",5],["Sleepy",6],["Blink",7]
];
const actionIcons={
  run:'<path d="M8 5v14l11-7z"/>',
  stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>',
  edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
  delete:'<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/>'
};
function makeActionIconButton(action,label,handler){
  const button=document.createElement("button");
  button.type="button";button.className="icon-button";
  if(action==="delete")button.classList.add("delete");
  button.dataset.action=action;
  button.setAttribute("aria-label",label);button.title=label;
  button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+actionIcons[action]+'</svg>';
  button.addEventListener("click",handler);
  return button;
}
async function move(direction){
  statusText.textContent="Sending command...";
  try{
    const response=await fetch("/api/remote",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({direction})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    statusText.textContent=direction==="stop"?"Stop command queued":"Command queued: "+direction;
  }catch(error){statusText.textContent="Command failed: "+error.message;}
}
document.querySelectorAll("[data-direction]").forEach(button=>{
  button.addEventListener("click",()=>activateDirectionPadButton(button));
});
function updateJointPowerButton(){
  jointPowerButton.textContent=jointsEnabled?"Disable joints":"Enable joints";
  jointPowerButton.classList.toggle("enabled",!jointsEnabled);
}
async function refreshJointPower(){
  try{
    const response=await fetch("/api/joints/status",{cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    jointsEnabled=result.enabled;
    updateJointPowerButton();
    jointPowerButton.disabled=false;
    jointPowerStatus.textContent=jointsEnabled?"Servo power is enabled.":"Servos are disabled; the robot may move freely.";
  }catch(error){jointPowerStatus.textContent="Unable to read joint power: "+error.message;}
}
jointPowerButton.addEventListener("click",async()=>{
  jointPowerButton.disabled=true;
  jointPowerStatus.textContent=jointsEnabled?"Disabling joints...":"Enabling joints...";
  try{
    const response=await fetch("/api/joints/power",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({enabled:jointsEnabled?"0":"1"})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    jointsEnabled=result.enabled;updateJointPowerButton();
    jointPowerStatus.textContent=jointsEnabled?"Servo power is enabled.":"Servos are disabled; the robot may move freely.";
  }catch(error){jointPowerStatus.textContent="Unable to change joint power: "+error.message;}
  finally{jointPowerButton.disabled=false;}
});
function makeSelectOption(select,label,value){
  select.add(new Option(label,String(value)));
}
function makeDirectionPadSetting(direction,binding,actions){
  const row=document.createElement("section");
  row.className="shortcut-setting";
  const title=document.createElement("strong");
  title.textContent=directionLabels[direction];
  const actionCaption=document.createElement("label");
  actionCaption.textContent="Action";
  const actionSelect=document.createElement("select");
  actionSelect.id="directionAction_"+direction;
  actionCaption.htmlFor=actionSelect.id;
  makeSelectOption(actionSelect,"No action assigned","");
  actions.forEach(action=>makeSelectOption(actionSelect,action.name,action.name));
  const actionExists=actions.some(action=>action.name===binding.actionName);
  actionSelect.value=binding.type===1&&actionExists?binding.actionName:"";
  row.append(title,actionCaption,actionSelect);
  return row;
}
async function loadDirectionPadSettings(actions){
  const response=await fetch("/api/playground/dpad",{cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
  if(!Array.isArray(result.bindings)||result.bindings.length!==directionPadOrder.length)
    throw new Error("invalid direction pad settings");
  const bindings={};
  directionPadSettingsRows.replaceChildren();
  directionPadOrder.forEach((direction,index)=>{
    const binding=result.bindings[index];
    bindings[direction]=binding;
    const button=document.querySelector('.pad [data-direction="'+direction+'"]');
    const actionExists=actions.some(action=>action.name===binding.actionName);
    button.disabled=binding.type!==1||!actionExists;
    const buttonLabel=directionLabels[direction];
    const description=binding.type===1?
      buttonLabel+" action: "+binding.actionName:buttonLabel+" (no action assigned)";
    button.title=description;
    button.setAttribute("aria-label",description);
    directionPadSettingsRows.appendChild(
      makeDirectionPadSetting(direction,binding,actions));
  });
  directionPadBindings=bindings;
}
async function activateDirectionPadButton(button){
  const direction=button.dataset.direction;
  if(direction==="stop"){
    await stopActivePlaygroundAction();
    return;
  }
  const binding=directionPadBindings[direction];
  if(!binding||binding.type!==1)return;
  const actionIndex=playgroundActions.findIndex(
    action=>action.name===binding.actionName);
  if(actionIndex<0){
    actionStatus.textContent="The linked action is unavailable.";
    return;
  }
  await runPlaygroundAction(actionIndex);
}
function makePlaygroundButtonSetting(button,index,actions){
  const row=document.createElement("section");
  row.className="shortcut-setting";
  const title=document.createElement("strong");
  title.textContent="Button "+(index+1);
  const labelCaption=document.createElement("label");
  labelCaption.textContent="Button label";
  const labelInput=document.createElement("input");
  labelInput.required=true;labelInput.maxLength=24;labelInput.value=button.label;
  const labelId="shortcutLabel"+index;labelInput.id=labelId;labelCaption.htmlFor=labelId;
  const typeCaption=document.createElement("label");
  typeCaption.textContent="Button action";
  const typeSelect=document.createElement("select");
  const typeId="shortcutType"+index;typeSelect.id=typeId;typeCaption.htmlFor=typeId;
  [["Disabled",0],["Custom action",1],["Eye movement",2]].forEach(([name,value])=>
    makeSelectOption(typeSelect,name,value));
  typeSelect.value=String(button.type);

  const actionWrap=document.createElement("div");
  const actionCaption=document.createElement("label");
  actionCaption.textContent="Saved action";
  const actionSelect=document.createElement("select");
  const actionId="shortcutAction"+index;actionSelect.id=actionId;actionCaption.htmlFor=actionId;
  makeSelectOption(actionSelect,"Choose an action", "");
  actions.forEach(action=>makeSelectOption(actionSelect,action.name,action.name));
  if(button.actionName&&!actions.some(action=>action.name===button.actionName)){
    makeSelectOption(actionSelect,"Missing action: "+button.actionName,button.actionName);
  }
  actionSelect.value=button.actionName||"";
  actionWrap.append(actionCaption,actionSelect);

  const eyeWrap=document.createElement("div");
  const eyeCaption=document.createElement("label");
  eyeCaption.textContent="Eye movement";
  const eyeSelect=document.createElement("select");
  const eyeId="shortcutEye"+index;eyeSelect.id=eyeId;eyeCaption.htmlFor=eyeId;
  eyeTargets.forEach(([name,value])=>makeSelectOption(eyeSelect,name,value));
  eyeSelect.value=String(button.eyeTarget);
  eyeWrap.append(eyeCaption,eyeSelect);

  const updateTargetVisibility=()=>{
    actionWrap.hidden=typeSelect.value!=="1";
    eyeWrap.hidden=typeSelect.value!=="2";
  };
  typeSelect.addEventListener("change",updateTargetVisibility);
  updateTargetVisibility();
  row.append(title,labelCaption,labelInput,typeCaption,typeSelect,actionWrap,eyeWrap);
  return row;
}
async function loadPlaygroundButtonSettings(actions){
  const response=await fetch("/api/playground/buttons",{cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
  playgroundShortcuts.replaceChildren();
  shortcutSettingsRows.replaceChildren();
  result.buttons.forEach((button,index)=>{
    const actionExists=actions.some(action=>action.name===button.actionName);
    const shortcut=document.createElement("button");
    shortcut.type="button";shortcut.className="shortcut-button";
    shortcut.textContent=button.label;
    shortcut.disabled=button.type===0||(button.type===1&&!actionExists);
    shortcut.setAttribute("aria-label",button.label);
    if(button.type===1&&!actionExists)shortcut.title="Linked action is unavailable";
    shortcut.addEventListener("click",()=>runPlaygroundShortcut(index));
    playgroundShortcuts.appendChild(shortcut);
    shortcutSettingsRows.appendChild(
      makePlaygroundButtonSetting(button,index,actions));
  });
}
async function runPlaygroundShortcut(index){
  shortcutStatus.textContent="Sending custom command...";
  try{
    const response=await fetch("/api/playground/buttons/run",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({index:String(index)})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    shortcutStatus.textContent=result.type==="eyes"?"Eye movement queued.":
      (result.stopping?"Stopping action...":"Action started.");
    if(result.type==="action")await refreshPlaygroundActionStatus();
  }catch(error){shortcutStatus.textContent="Custom command failed: "+error.message;}
}
async function saveButtonSettings(path,body){
  const response=await fetch(path,{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
}
controlSettingsForm.addEventListener("submit",async event=>{
  event.preventDefault();
  if(!controlSettingsReady)return;
  const saveButton=controlSettingsForm.querySelector('button[type="submit"]');
  saveButton.disabled=true;
  const directionBody=new URLSearchParams();
  directionPadOrder.forEach((direction,index)=>{
    const actionName=directionPadSettingsRows.querySelector(
      "#directionAction_"+direction).value;
    const type=actionName?"1":"0";
    directionBody.set("type"+index,type);
    directionBody.set("actionName"+index,actionName);
  });
  const shortcutBody=new URLSearchParams();
  [...shortcutSettingsRows.children].forEach((row,index)=>{
    const label=row.querySelector("#shortcutLabel"+index).value.trim();
    const type=row.querySelector("#shortcutType"+index).value;
    shortcutBody.set("label"+index,label);
    shortcutBody.set("type"+index,type);
    shortcutBody.set("actionName"+index,type==="1"?
      row.querySelector("#shortcutAction"+index).value:"");
    shortcutBody.set("eyeTarget"+index,type==="2"?
      row.querySelector("#shortcutEye"+index).value:"0");
  });
  controlSettingsStatus.textContent="Saving button settings...";
  try{
    await saveButtonSettings("/api/playground/dpad",directionBody);
    try{
      await saveButtonSettings("/api/playground/buttons",shortcutBody);
    }catch(error){
      throw new Error("Direction pad saved, but extra buttons were not: "+error.message);
    }
    controlSettingsStatus.textContent="Button settings saved.";
    try{
      await Promise.all([
        loadDirectionPadSettings(playgroundActions),
        loadPlaygroundButtonSettings(playgroundActions)
      ]);
    }catch(error){
      controlSettingsStatus.textContent="Settings saved, but could not reload them: "+error.message;
    }
  }catch(error){controlSettingsStatus.textContent="Button settings were not fully saved: "+error.message;}
  finally{saveButton.disabled=!controlSettingsReady;}
});
async function loadPlaygroundActions(){
  try{
    const response=await fetch("/api/actions",{cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    playgroundActions=result.actions;
    actionButtons.replaceChildren();
    if(result.actions.length===0){
      actionButtons.textContent="No saved actions yet.";
    }else{
      result.actions.forEach((action,index)=>{
        const tile=document.createElement("div");tile.className="action-tile";
        const name=document.createElement("strong");name.textContent=action.name;
        const controls=document.createElement("div");controls.className="action-controls";
        const run=makeActionIconButton(index===runningActionIndex?"stop":"run",
          (index===runningActionIndex?"Stop ":"Run ")+action.name,
          ()=>runPlaygroundAction(index));
        run.dataset.runIndex=String(index);run.dataset.actionName=action.name;
        const edit=makeActionIconButton("edit","Edit "+action.name,()=>{
          location.href="/actions?edit="+index;
        });
        const remove=makeActionIconButton("delete","Delete "+action.name,()=>{
          deletePlaygroundAction(index,action.name);
        });
        controls.append(run,edit,remove);tile.append(name,controls);
        actionButtons.appendChild(tile);
      });
      updatePlaygroundActionButtons();
    }
    let directionSettingsLoaded=false;
    let customSettingsLoaded=false;
    try{
      await loadDirectionPadSettings(result.actions);
      directionSettingsLoaded=true;
    }catch(error){
      controlSettingsStatus.textContent="Unable to load direction pad settings: "+error.message;
    }
    try{
      await loadPlaygroundButtonSettings(result.actions);
      customSettingsLoaded=true;
    }catch(error){
      playgroundShortcuts.textContent="Unable to load custom buttons: "+error.message;
      controlSettingsStatus.textContent="Unable to load custom button settings: "+error.message;
    }
    controlSettingsReady=directionSettingsLoaded&&customSettingsLoaded;
    controlSettingsForm.querySelector('button[type="submit"]').disabled=
      !controlSettingsReady;
  }catch(error){
    actionButtons.textContent="Unable to load actions: "+error.message;
    playgroundShortcuts.textContent="Unable to load custom buttons: "+error.message;
    controlSettingsStatus.textContent="Unable to load button settings: "+error.message;
    controlSettingsReady=false;
    controlSettingsForm.querySelector('button[type="submit"]').disabled=true;
  }
}
async function runPlaygroundAction(index){
  try{
    const response=await fetch("/api/actions/run",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({index:String(index)})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    actionStatus.textContent=result.stopping?"Stopping action...":"Action started.";
    actionStopRequested=Boolean(result.stopping);
    await refreshPlaygroundActionStatus();
  }catch(error){actionStatus.textContent="Action failed: "+error.message;}
}
async function stopActivePlaygroundAction(){
  try{
    const response=await fetch("/api/actions/stop",{method:"POST"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    if(result.stopping){
      actionStopRequested=true;
      actionStatus.textContent="Stopping active action...";
      await refreshPlaygroundActionStatus();
    }else{
      actionStopRequested=false;
      actionStatus.textContent="No active action; stopping movement.";
      await move("stop");
    }
  }catch(error){actionStatus.textContent="Unable to stop action: "+error.message;}
}
async function deletePlaygroundAction(index,name){
  if(!confirm("Delete action \""+name+"\"?"))return;
  try{
    const response=await fetch("/api/actions/delete",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({index:String(index)})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    actionStatus.textContent="Action deleted.";
    await loadPlaygroundActions();
  }catch(error){actionStatus.textContent="Unable to delete action: "+error.message;}
}
function updatePlaygroundActionButtons(){
  actionButtons.querySelectorAll("[data-run-index]").forEach(button=>{
    const index=Number(button.dataset.runIndex);
    const name=button.dataset.actionName;
    const running=index===runningActionIndex;
    const type=running?"stop":"run";
    button.dataset.action=type;
    button.setAttribute("aria-label",(running?"Stop ":"Run ")+name);
    button.title=(running?"Stop ":"Run ")+name;
    button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+actionIcons[type]+'</svg>';
  });
}
async function refreshPlaygroundActionStatus(){
  try{
    const response=await fetch("/api/actions/status",{cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    runningActionIndex=result.runningIndex;
    updatePlaygroundActionButtons();
    if(runningActionIndex>=0){
      actionStatus.textContent=actionStopRequested?"Stopping active action.":
        "Action running. Select its button again to stop.";
    }else{
      if(actionStopRequested)actionStatus.textContent="Action stopped.";
      else if(actionStatus.textContent==="Action running. Select its button again to stop.")
        actionStatus.textContent="No action running.";
      actionStopRequested=false;
    }
    return runningActionIndex;
  }catch(error){
    actionStatus.textContent="Unable to check action status: "+error.message;
    return null;
  }
}
loadPlaygroundActions();
refreshJointPower();
refreshPlaygroundActionStatus();
setInterval(refreshPlaygroundActionStatus,2000);
</script></body></html>
)HTML";

// Keep action editing separate from the live remote-control page.
const char CUSTOM_ACTIONS_PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#12243a"><title>Actions</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1524;color:#edf4ff}
main{width:min(100%,620px);margin:auto;padding:24px 18px 40px}
a{color:#8ed8ff;text-decoration:none}.back{display:inline-block;margin-bottom:24px}
h1{font-size:clamp(1.8rem,8vw,2.5rem);margin:0 0 8px}
p{color:#aabbd0;line-height:1.5}
.creator{margin-top:18px;padding:18px;border:1px solid #263d58;border-radius:18px;background:#12243a}
.creator h2{margin:0 0 8px}.routine{--routine-accent:#38bdf8;margin:18px 0;padding:14px;
border:1px solid #24647a;border-radius:14px;
background:linear-gradient(135deg,rgba(56,189,248,.1),#12243a 70%)}
.routine[data-routine="loop"]{--routine-accent:#a78bfa;border-color:#554486;
background:linear-gradient(135deg,rgba(167,139,250,.12),#12243a 70%)}
.routine[data-routine="exit"]{--routine-accent:#fb7185;border-color:#814653;
background:linear-gradient(135deg,rgba(251,113,133,.11),#12243a 70%)}
.routine h3{display:flex;align-items:center;gap:9px;margin:0 0 10px;color:var(--routine-accent)}
.routine h3::before{content:"";width:9px;height:9px;flex:none;border-radius:50%;
background:var(--routine-accent);box-shadow:0 0 12px var(--routine-accent)}
.command{margin:9px 0;border:1px solid #38516d;
border-radius:12px;background:#0b1524}
.command summary{display:flex;align-items:center;gap:8px;padding:12px;cursor:pointer;
font-weight:700;list-style:none}
.command summary::-webkit-details-marker{display:none}
.command summary::before{content:"▸";display:inline-block;width:1.2em;color:#8ed8ff}
.command[open] summary::before{content:"▾"}
.command-number{flex:1;min-width:0}
.blocking-state{flex:none;padding:4px 8px;border:1px solid #7159ad;border-radius:999px;
background:rgba(167,139,250,.13);color:#d6c9ff;font-size:.72rem;line-height:1.2}
.blocking-state.is-blocking{border-color:#2d8e6e;background:rgba(52,211,153,.13);color:#a7f3d0}
.command-content{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));
gap:8px;padding:0 12px 12px}
input,select{width:100%;min-height:42px;padding:8px 10px;border:1px solid #38516d;
border-radius:10px;background:#0b1524;color:#edf4ff;font:inherit}
label{display:block;margin:10px 0 5px}
.command label{font-size:.8rem;color:#aabbd0}.command label input,.command label select{display:block;margin-top:3px}
.command .wide{grid-column:1/-1}.small,.saved button{min-height:42px;padding:8px 12px;border:1px solid #38516d;
border-radius:10px;background:#1a2e47;color:#fff;font:inherit;font-weight:650}
.saved{display:flex;align-items:center;justify-content:space-between;gap:12px;
padding:12px 0;border-bottom:1px solid #263d58}.saved strong{overflow-wrap:anywhere}
.action-controls{display:flex;gap:7px;flex:none}.icon-button{display:inline-grid;place-items:center;
width:42px;height:42px;min-height:42px;padding:9px;border:1px solid #38516d;
border-radius:12px;background:#1a2e47;color:#edf4ff}
.icon-button svg{width:20px;height:20px;fill:none;stroke:currentColor;stroke-width:1.8;
stroke-linecap:round;stroke-linejoin:round}
.icon-button[data-action="run"] svg,.icon-button[data-action="stop"] svg{fill:currentColor;stroke:none}
.icon-button.delete{background:#71303c}
.command-controls{display:flex;gap:8px;grid-column:1/-1}
.command-controls button{min-height:42px;padding:9px}
.command-icon-button{width:42px;height:42px}
.command-remove{background:#71303c}
.routine-add-controls{display:flex;gap:8px;flex-wrap:wrap}
button:disabled{opacity:.45;cursor:not-allowed}
.warning{font-size:.88rem;color:#ffd18a}
.status{text-align:center;min-height:24px}
.power-button{width:100%;min-height:50px;margin:12px 0;border:1px solid #38516d;
border-radius:14px;background:#8c3342;color:#fff;font:inherit;font-weight:700}
.power-button.enabled{background:#1a2e47}
</style></head><body><main>
<a class="back" href="/">&#8592; Home</a><h1>Actions</h1>
<p>Run or edit saved actions, or create a new routine for the Playground and double-tap triggers.</p>
<button id="jointPowerButton" class="power-button" type="button" disabled>Checking joints...</button>
<p id="jointPowerStatus" class="status" role="status">Checking servo power...</p>
<section class="creator"><h2>Saved actions</h2>
<div id="savedActions">Loading...</div>
</section>
<p>Build Enter, Loop, and Exit routines from joint movements and eye directions. Loop repeats until you stop the action. Blocking joint commands wait for all joints to finish.</p>
<p class="warning">Assigning a double-tap face replaces that face's built-in behavior. Only one action can use each face.</p>
<section class="creator" id="create-actions"><h2>Create or edit action</h2>
<label for="actionName">Action name</label><input id="actionName" maxlength="24"
pattern="[A-Za-z0-9 _-]{1,24}" autocomplete="off">
<label for="actionFace">Optional double-tap trigger</label>
<select id="actionFace"><option value="-1">Not assigned</option><option value="0">Top</option>
<option value="1">Bottom</option><option value="2">Left</option><option value="3">Right</option>
<option value="4">Back</option><option value="5">Front</option></select>
<div id="routines"></div>
<button id="saveAction" class="small" type="button">Save action</button>
<button id="cancelEdit" class="small" type="button" hidden>Cancel edit</button>
<p id="actionStatus" class="status" role="status"></p>
</section></main>
<script>
const actionStatus=document.getElementById("actionStatus");
const jointPowerButton=document.getElementById("jointPowerButton");
const jointPowerStatus=document.getElementById("jointPowerStatus");
const routineNames=["enter","loop","exit"];
const jointNames=["Left foot","Right foot","Left leg","Right leg"];
let editingIndex=-1;
let runningActionIndex=-1;
let jointsEnabled=true;
const actionIcons={
  run:'<path d="M8 5v14l11-7z"/>',
  stop:'<rect x="6" y="6" width="12" height="12" rx="2"/>',
  edit:'<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/>',
  delete:'<path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m4 4v6m6-6v6"/>'
};
const commandIcons={
  up:'<path d="M12 19V5m-6 6 6-6 6 6"/>',
  down:'<path d="M12 5v14m-6-6 6 6 6-6"/>',
  remove:actionIcons.delete,
  addJoint:'<path d="M12 5v14m-7-7h14"/>',
  addEyes:'<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/><path d="M19 3v4m-2-2h4"/>'
};
function makeActionIconButton(action,label,handler){
  const button=document.createElement("button");
  button.type="button";button.className="icon-button";
  if(action==="delete")button.classList.add("delete");
  button.dataset.action=action;
  button.setAttribute("aria-label",label);button.title=label;
  button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+actionIcons[action]+'</svg>';
  button.addEventListener("click",handler);
  return button;
}
function makeCommandIconButton(icon,label,handler){
  const button=document.createElement("button");
  button.type="button";button.className="icon-button command-icon-button";
  button.dataset.action=icon;
  button.setAttribute("aria-label",label);button.title=label;
  button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+commandIcons[icon]+'</svg>';
  button.addEventListener("click",handler);
  if(icon==="remove")button.classList.add("command-remove");
  return button;
}

function updateJointPowerButton(){
  jointPowerButton.textContent=jointsEnabled?"Disable joints":"Enable joints";
  jointPowerButton.classList.toggle("enabled",!jointsEnabled);
}
async function refreshJointPower(){
  try{
    const response=await fetch("/api/joints/status",{cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    jointsEnabled=result.enabled;updateJointPowerButton();
    jointPowerButton.disabled=false;
    jointPowerStatus.textContent=jointsEnabled?"Servo power is enabled.":"Servos are disabled; the robot may move freely.";
  }catch(error){jointPowerStatus.textContent="Unable to read joint power: "+error.message;}
}
jointPowerButton.addEventListener("click",async()=>{
  jointPowerButton.disabled=true;
  jointPowerStatus.textContent=jointsEnabled?"Disabling joints...":"Enabling joints...";
  try{
    const response=await fetch("/api/joints/power",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({enabled:jointsEnabled?"0":"1"})});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    jointsEnabled=result.enabled;updateJointPowerButton();
    jointPowerStatus.textContent=jointsEnabled?"Servo power is enabled.":"Servos are disabled; the robot may move freely.";
  }catch(error){jointPowerStatus.textContent="Unable to change joint power: "+error.message;}
  finally{jointPowerButton.disabled=false;}
});
refreshJointPower();

function makeCommandRow(routine,type,command){
  const row=document.createElement("details");
  row.className="command";
  row.dataset.type=type;
  row.open=!command;
  const summary=document.createElement("summary");
  const number=document.createElement("span");
  number.className="command-number";
  const blockingState=document.createElement("span");
  blockingState.className="blocking-state";
  summary.append(number,blockingState);
  const content=document.createElement("div");
  content.className="command-content";
  if(type==="joint"){
    const joint=document.createElement("label");
    joint.textContent="Joint";
    const jointSelect=document.createElement("select");
    jointNames.forEach((name,index)=>jointSelect.add(new Option(name,String(index))));
    joint.appendChild(jointSelect);
    const angle=document.createElement("label");
    angle.textContent="Angle (-90 to 90)";
    const angleInput=document.createElement("input");
    angleInput.type="number";angleInput.min="-90";angleInput.max="90";angleInput.step="1";
    angleInput.value="0";angle.appendChild(angleInput);
    const speed=document.createElement("label");
    speed.textContent="Speed (1 to 100%)";
    const speedInput=document.createElement("input");
    speedInput.type="number";speedInput.min="1";speedInput.max="100";speedInput.value="50";
    speed.appendChild(speedInput);
    const blocking=document.createElement("label");
    blocking.className="wide";
    const blockingInput=document.createElement("input");
    blockingInput.type="checkbox";blockingInput.style.width="auto";blockingInput.style.minHeight="0";
    blocking.append(blockingInput,document.createTextNode(" Wait until movement completes"));
    content.append(joint,angle,speed,blocking);
    if(command){
      jointSelect.value=String(command.target);angleInput.value=String(command.angle);
      speedInput.value=String(command.speed);blockingInput.checked=command.blocking;
    }
  }else{
    const eyes=document.createElement("label");
    eyes.textContent="Eyes";
    const eyeSelect=document.createElement("select");
    [["Straight",0],["Left",1],["Right",2],["Up",3],["Down",4],
     ["Happy",5],["Sleepy",6],["Blink",7]].forEach(([name,value])=>
      eyeSelect.add(new Option(name,String(value))));
    eyes.appendChild(eyeSelect);eyes.className="wide";
    content.appendChild(eyes);
    if(command)eyeSelect.value=String(command.target);
  }
  const controls=document.createElement("div");
  controls.className="command-controls";
  const moveUp=makeCommandIconButton("up","Move command up",()=>moveCommand(routine,row,-1));
  moveUp.dataset.move="up";
  const moveDown=makeCommandIconButton("down","Move command down",()=>moveCommand(routine,row,1));
  moveDown.dataset.move="down";
  const remove=makeCommandIconButton("remove","Remove command",()=>{
    row.remove();updateRoutineNumbers(routine);
  });
  controls.append(moveUp,moveDown,remove);
  content.appendChild(controls);
  row.append(summary,content);
  content.addEventListener("input",()=>updateRoutineNumbers(routine));
  content.addEventListener("change",()=>updateRoutineNumbers(routine));
  document.querySelector('[data-routine="'+routine+'"] .commands').appendChild(row);
  updateRoutineNumbers(routine);
}
function commandDescription(row){
  if(row.dataset.type==="eyes"){
    const state=row.querySelector(".command-content select").selectedOptions[0].textContent;
    return state+" eyes";
  }
  const fields=row.querySelectorAll(".command-content select,.command-content input[type=number]");
  const joint=fields[0].selectedOptions[0].textContent;
  const angle=fields[1].value;
  return joint+" · "+(angle===""?"unset":angle+"°");
}
function updateRoutineNumbers(routine){
  const rows=document.querySelectorAll('[data-routine="'+routine+'"] .commands > .command');
  rows.forEach((row,index)=>{
    row.querySelector(".command-number").textContent="Command "+(index+1)+" · "+commandDescription(row);
    const blocking=row.dataset.type==="joint"&&
      row.querySelector('.command-content input[type="checkbox"]').checked;
    const blockingState=row.querySelector(".blocking-state");
    blockingState.textContent=blocking?"Blocking":"Non-blocking";
    blockingState.classList.toggle("is-blocking",blocking);
    row.querySelector('[data-move="up"]').disabled=index===0;
    row.querySelector('[data-move="down"]').disabled=index===rows.length-1;
  });
}
function moveCommand(routine,row,direction){
  const commands=document.querySelector('[data-routine="'+routine+'"] .commands');
  const rows=[...commands.children];
  const currentIndex=rows.indexOf(row);
  const targetIndex=currentIndex+direction;
  if(targetIndex<0||targetIndex>=rows.length)return;
  if(direction<0)commands.insertBefore(row,rows[targetIndex]);
  else commands.insertBefore(rows[targetIndex],row);
  updateRoutineNumbers(routine);
}

function initializeRoutines(){
  const root=document.getElementById("routines");
  root.replaceChildren();
  routineNames.forEach(name=>{
    const section=document.createElement("section");
    section.className="routine";section.dataset.routine=name;
    const heading=document.createElement("h3");
    heading.textContent=name[0].toUpperCase()+name.slice(1)+" routine";
    const commands=document.createElement("div");commands.className="commands";
    const addControls=document.createElement("div");
    addControls.className="routine-add-controls";
    const addJoint=makeCommandIconButton("addJoint","Add joint command",
      ()=>addCommand(name,"joint"));
    const addEyes=makeCommandIconButton("addEyes","Add eye command",
      ()=>addCommand(name,"eyes"));
    addControls.append(addJoint,addEyes);
    section.append(heading,commands,addControls);root.appendChild(section);
  });
}
function addCommand(routine,type,command){
  const commands=document.querySelector('[data-routine="'+routine+'"] .commands');
  if(commands.children.length>=12){actionStatus.textContent="Each routine is limited to 12 commands.";return;}
  makeCommandRow(routine,type,command);
}
function routinePayload(name){
  const commands=[...document.querySelector('[data-routine="'+name+'"] .commands').children];
  return commands.map(row=>{
    if(row.dataset.type==="eyes"){
      const target=row.querySelector(".command-content select").value;
      return "e:"+target;
    }
    const fields=row.querySelectorAll(".command-content select,.command-content input[type=number],.command-content input[type=checkbox]");
    const target=fields[0].value,angle=Number(fields[1].value),speed=Number(fields[2].value);
    if(!Number.isInteger(angle)||angle < -90||angle > 90||
       !Number.isInteger(speed)||speed < 1||speed > 100)
      throw new Error("Joint angles must be -90 to 90 and speeds 1 to 100.");
    return "j:"+target+":"+angle+":"+speed+":"+(fields[3].checked?1:0);
  }).join(";");
}
async function loadActions(){
  const response=await fetch("/api/actions",{cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
  const list=document.getElementById("savedActions");list.replaceChildren();
  if(!result.actions.length){list.textContent="No custom actions yet.";return result.actions;}
  result.actions.forEach((action,index)=>{
    const item=document.createElement("div");item.className="saved";
    const title=document.createElement("strong");
    const face=action.gestureFace<0?"":(" · Double tap "+["top","bottom","left","right","back","front"][action.gestureFace]);
    title.textContent=action.name+face;item.appendChild(title);
    const controls=document.createElement("div");controls.className="action-controls";
    const running=runningActionIndex===index;
    const run=makeActionIconButton(running?"stop":"run",
      (running?"Stop ":"Run ")+action.name,()=>runAction(index));
    run.dataset.runIndex=String(index);run.dataset.actionName=action.name;
    const edit=makeActionIconButton("edit","Edit "+action.name,()=>editAction(index,action));
    const remove=makeActionIconButton("delete","Delete "+action.name,()=>deleteAction(index));
    controls.append(run,edit,remove);
    item.appendChild(controls);
    list.appendChild(item);
  });
  return result.actions;
}
function editAction(index,action){
  editingIndex=index;document.getElementById("actionName").value=action.name;
  document.getElementById("actionFace").value=String(action.gestureFace);
  initializeRoutines();
  routineNames.forEach(name=>(action[name]||[]).forEach(command=>
    addCommand(name,command.type,command)));
  document.getElementById("cancelEdit").hidden=false;
  actionStatus.textContent="Editing "+action.name;
  document.getElementById("create-actions").scrollIntoView({behavior:"smooth"});
}
function clearEditor(){
  editingIndex=-1;document.getElementById("actionName").value="";
  document.getElementById("actionFace").value="-1";initializeRoutines();
  document.getElementById("cancelEdit").hidden=true;
}
async function postAction(path,values){
  const body=new URLSearchParams(values);
  const response=await fetch(path,{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
  return result;
}
document.getElementById("saveAction").addEventListener("click",async()=>{
  const name=document.getElementById("actionName").value.trim();
  if(!name){actionStatus.textContent="Enter an action name.";return;}
  try{
    actionStatus.textContent="Saving action...";
    await postAction("/api/actions",{index:String(editingIndex),name,
      gesture:document.getElementById("actionFace").value,
      enter:routinePayload("enter"),loop:routinePayload("loop"),exit:routinePayload("exit")});
    clearEditor();await loadActions();actionStatus.textContent="Action saved.";
  }catch(error){actionStatus.textContent="Action not saved: "+error.message;}
});
document.getElementById("cancelEdit").addEventListener("click",()=>{
  clearEditor();actionStatus.textContent="Edit cancelled.";
});
async function runAction(index){
  try{
    const result=await postAction("/api/actions/run",{index:String(index)});
    actionStatus.textContent=result.stopping?"Stopping action...":"Action started.";
  }catch(error){actionStatus.textContent="Unable to run action: "+error.message;}
}
async function updateActionStatus(){
  try{
    const response=await fetch("/api/actions/status",{cache:"no-store"});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    const previousActionIndex=runningActionIndex;
    runningActionIndex=result.runningIndex;
    document.querySelectorAll("[data-run-index]").forEach(button=>{
      const running=Number(button.dataset.runIndex)===runningActionIndex;
      const name=button.dataset.actionName;
      const icon=running?"stop":"run";
      button.dataset.action=icon;
      button.setAttribute("aria-label",(running?"Stop ":"Run ")+name);
      button.title=(running?"Stop ":"Run ")+name;
      button.innerHTML='<svg viewBox="0 0 24 24" aria-hidden="true">'+actionIcons[icon]+'</svg>';
    });
    if(runningActionIndex>=0)actionStatus.textContent="An action is running. Select Stop to run its Exit routine.";
    else if(previousActionIndex>=0)actionStatus.textContent="Action stopped.";
  }catch(error){actionStatus.textContent="Unable to check action status: "+error.message;}
}
async function deleteAction(index){
  if(!confirm("Delete this action?"))return;
  try{
    await postAction("/api/actions/delete",{index:String(index)});
    await loadActions();actionStatus.textContent="Action deleted.";
  }catch(error){actionStatus.textContent="Unable to delete action: "+error.message;}
}
initializeRoutines();
async function initializeActionsPage(){
  try{
    const actions=await loadActions();
    const editParameter=new URLSearchParams(location.search).get("edit");
    if(editParameter!==null){
      const editIndex=Number(editParameter);
      if(Number.isInteger(editIndex)&&editIndex>=0&&editIndex<actions.length)
        editAction(editIndex,actions[editIndex]);
    }
  }catch(error){
    document.getElementById("savedActions").textContent="Unable to load actions: "+error.message;
  }
}
initializeActionsPage();
updateActionStatus();setInterval(updateActionStatus,2000);
</script></body></html>
)HTML";

// Calibration uses discrete relative steps and polls the background-save status.
const char CALIBRATION_PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#12243a"><title>Joint Calibration</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1524;color:#edf4ff}
main{width:min(100%,620px);margin:auto;padding:24px 18px 40px}
a{color:#8ed8ff;text-decoration:none}.back{display:inline-block;margin-bottom:24px}
h1{font-size:clamp(1.8rem,8vw,2.5rem);margin:0 0 8px}
p{color:#aabbd0;line-height:1.5}.joint{padding:16px;margin:14px 0;border:1px solid #263d58;
border-radius:18px;background:#12243a}.heading{display:flex;align-items:center;
justify-content:space-between;gap:12px;margin-bottom:12px}.value{font-variant-numeric:tabular-nums}
.steps{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px}
.steps button{min-height:44px;border:1px solid #38516d;border-radius:12px;
background:#1a2e47;color:#fff;font-size:1rem;font-weight:700;touch-action:manipulation}
.steps button:active{background:#24618a}.steps button:disabled{opacity:.5}
.status{min-height:24px;text-align:center}
</style></head><body><main>
<a class="back" href="/">&#8592; Home</a><h1>Joint calibration</h1>
<p>Tap an adjustment to change an offset. Each tap is applied immediately and saved in the background; offsets stay within -45&#176; to +45&#176;. Stop walking or dancing first.</p>
<section class="joint" data-joint="left-foot" data-label="Left foot">
<div class="heading"><strong>Left foot</strong><span class="value" id="value-left-foot">--</span></div>
<div class="steps"></div></section>
<section class="joint" data-joint="left-leg" data-label="Left leg">
<div class="heading"><strong>Left leg</strong><span class="value" id="value-left-leg">--</span></div>
<div class="steps"></div></section>
<section class="joint" data-joint="right-foot" data-label="Right foot">
<div class="heading"><strong>Right foot</strong><span class="value" id="value-right-foot">--</span></div>
<div class="steps"></div></section>
<section class="joint" data-joint="right-leg" data-label="Right leg">
<div class="heading"><strong>Right leg</strong><span class="value" id="value-right-leg">--</span></div>
<div class="steps"></div></section>
<p id="status" class="status" role="status">Loading offsets...</p></main>
<script>
const statusText=document.getElementById("status");
const offsetSteps=[-10,-5,-2,-1,1,2,5,10];
const jointCards=[...document.querySelectorAll(".joint")];
const offsetCommandQueue=[];
const maxPendingOffsetCommands=16;
let saveStatusRequest=0;
let pendingOffsetRequests=0;
let failedOffsetRequests=0;
let sendingOffsetCommand=false;

function setValue(joint,value){
  const element=document.getElementById("value-"+joint);
  const offset=Math.max(-45,Math.min(45,Number(value)));
  element.dataset.offset=String(offset);
  element.textContent=offset.toFixed(1)+"\u00b0";
}

async function loadOffsets(requestId){
  const response=await fetch("/api/offsets",{cache:"no-store"});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
  if(requestId!==undefined&&requestId!==saveStatusRequest)return;
  jointCards.forEach(card=>{
    const joint=card.dataset.joint;
    if(!Object.prototype.hasOwnProperty.call(result,joint))throw new Error("Missing "+joint);
    setValue(joint,result[joint]);
  });
}

// A step POST applies the servo immediately; this poll reports the later flash-save result.
async function monitorOffsetSave(requestId,requestFailed){
  while(requestId===saveStatusRequest){
    try{
      const response=await fetch("/api/offset/status",{cache:"no-store"});
      const result=await response.json().catch(()=>({}));
      if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
      if(requestId!==saveStatusRequest)return;
      if(result.pending===0){
        statusText.textContent=result.failed
          ?"Offset applied, but at least one save failed."
          :requestFailed
            ?"Some update requests failed; current offsets are shown."
            :"Offsets applied and saved";
        return;
      }
      statusText.textContent=requestFailed
        ?"Saving accepted updates; some requests failed."
        :"Offset applied; saving to device...";
      await new Promise(resolve=>setTimeout(resolve,1000));
    }catch(error){
      if(requestId===saveStatusRequest)
        statusText.textContent="Unable to check offset save status.";
      return;
    }
  }
}

async function postOffsetStep(joint,step){
  const response=await fetch("/api/offset",{method:"POST",
    headers:{"Content-Type":"application/x-www-form-urlencoded"},
    body:new URLSearchParams({joint,step:String(step)})});
  const result=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
}

async function reconcileOffsetRequests(requestId,requestFailed){
  try{
    await loadOffsets(requestId);
  }catch(error){
    if(requestId===saveStatusRequest)
      statusText.textContent="Unable to confirm joint offsets: "+error.message;
    return;
  }
  if(requestId!==saveStatusRequest)return;
  statusText.textContent=requestFailed
    ?"Some update requests failed; checking saved offsets..."
    :"Offset applied; saving to device...";
  monitorOffsetSave(requestId,requestFailed);
}

function saveStep(joint,step,card){
  if(pendingOffsetRequests>=maxPendingOffsetCommands){
    statusText.textContent="Please wait for pending adjustments to finish.";
    return;
  }
  if(pendingOffsetRequests===0)failedOffsetRequests=0;
  pendingOffsetRequests++;
  saveStatusRequest++;
  const stepText=(step>0?"+":"")+step+"\u00b0";
  const valueElement=document.getElementById("value-"+joint);
  const currentOffset=Number(valueElement.dataset.offset);
  setValue(joint,currentOffset+step);
  statusText.textContent="Sending "+stepText+" adjustment to "+card.dataset.label+"...";

  // Keep taps responsive but send only one HTTP request at a time.
  offsetCommandQueue.push({joint,step});
  processOffsetCommandQueue();
}

async function processOffsetCommandQueue(){
  if(sendingOffsetCommand)return;
  sendingOffsetCommand=true;
  while(offsetCommandQueue.length>0){
    const command=offsetCommandQueue.shift();
    try{
      await postOffsetStep(command.joint,command.step);
    }catch(error){
      failedOffsetRequests++;
      statusText.textContent="Offset request failed: "+error.message;
    }finally{
      pendingOffsetRequests--;
    }
  }
  sendingOffsetCommand=false;
  if(pendingOffsetRequests===0){
    reconcileOffsetRequests(saveStatusRequest,failedOffsetRequests>0);
  }
}
jointCards.forEach(card=>{
  const joint=card.dataset.joint;
  const buttons=card.querySelector(".steps");
  offsetSteps.forEach(step=>{
    const button=document.createElement("button");
    button.type="button";
    button.textContent=(step>0?"+":"")+step;
    button.setAttribute("aria-label","Adjust "+card.dataset.label+" offset by "+
      (step>0?"+":"")+step+" degrees");
    button.addEventListener("click",()=>saveStep(joint,step,card));
    buttons.appendChild(button);
  });
  card.querySelectorAll("button").forEach(button=>button.disabled=true);
});
loadOffsets().then(()=>{
  statusText.textContent="Ready";
  jointCards.forEach(card=>card.querySelectorAll("button").forEach(button=>button.disabled=false));
}).catch(error=>{statusText.textContent="Unable to load joint offsets: "+error.message;});
</script></body></html>
)HTML";

const char SETTINGS_PAGE[] PROGMEM = R"HTML(
<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#12243a"><title>Settings</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1524;color:#edf4ff}
main{width:min(100%,620px);margin:auto;padding:24px 18px 40px}
a{color:#8ed8ff;text-decoration:none}.back{display:inline-block;margin-bottom:24px}
h1{font-size:clamp(1.8rem,8vw,2.5rem);margin:0 0 8px}
p{color:#aabbd0;line-height:1.5}.group{padding:16px;margin:14px 0;border:1px solid #263d58;
border-radius:18px;background:#12243a}.group h2{font-size:1.1rem;margin:0 0 14px}
label{display:block;margin:12px 0 6px;font-weight:650}
input{width:100%;min-height:46px;padding:10px 12px;border:1px solid #38516d;
border-radius:12px;background:#0b1524;color:#edf4ff;font:inherit}
.hint{font-size:.88rem;margin:5px 0 0}.check{display:flex;align-items:center;gap:10px;
font-weight:500}.check input{width:20px;min-height:20px}
.grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:0 12px}
button{width:100%;min-height:52px;margin-top:12px;border:0;border-radius:14px;
background:#51c6f2;color:#071827;font:inherit;font-weight:750}
button:disabled{opacity:.55}.status{min-height:24px;text-align:center}
</style></head><body><main>
<a class="back" href="/">&#8592; Home</a><h1>Settings</h1>
<p>Changes are saved on the robot. Wi-Fi changes may disconnect this page.</p>
<form id="settings">
<section class="group"><h2>Robot and Wi-Fi</h2>
<label for="robotName">Robot name</label>
<input id="robotName" name="robotName" required maxlength="32"
pattern="[A-Za-z0-9 _-]+" autocomplete="off">
<p class="hint">Used as the Wi-Fi access point name and page title. Spaces are removed from the device hostname.</p>
<label for="apPassword">Access point password</label>
<input id="apPassword" name="apPassword" type="password" minlength="8" maxlength="63"
autocomplete="new-password" placeholder="Leave blank to keep current password">
<label class="check"><input id="showApPassword" type="checkbox">
Show access point password</label>
<label class="check"><input id="clearApPassword" type="checkbox">
Use an open access point (no password)</label>
<p class="hint">To keep the current password, leave the field blank.</p>
<label for="stationSsid">Station Wi-Fi network name</label>
<input id="stationSsid" name="stationSsid" required maxlength="32" autocomplete="off">
<label for="stationPassword">Station Wi-Fi password</label>
<input id="stationPassword" name="stationPassword" type="password" maxlength="63"
autocomplete="new-password" placeholder="Leave blank to keep current password">
<label class="check"><input id="clearStationPassword" type="checkbox">
Clear station password (use an open network)</label>
</section>
<section class="group"><h2>Time and battery</h2>
<div class="grid">
<div><label for="timezoneOffsetMinutes">UTC offset (minutes)</label>
<input id="timezoneOffsetMinutes" name="timezoneOffsetMinutes" type="number"
min="-720" max="840" step="15" required></div>
<div><label for="daylightOffsetMinutes">Daylight offset (minutes)</label>
<input id="daylightOffsetMinutes" name="daylightOffsetMinutes" type="number"
min="-120" max="120" step="15" required></div>
</div>
<label for="batteryMinVoltage">Low-battery threshold (volts)</label>
<input id="batteryMinVoltage" name="batteryMinVoltage" type="number"
min="2.5" max="4.2" step="0.1" required>
</section>
<button id="save" type="submit">Save settings</button>
</form><p id="status" class="status" role="status">Loading settings...</p>
</main><script>
const form=document.getElementById("settings");
const statusText=document.getElementById("status");
const saveButton=document.getElementById("save");
const stationPasswordInput=form.elements.stationPassword;
const clearStationPassword=document.getElementById("clearStationPassword");
const apPasswordInput=form.elements.apPassword;
const clearApPassword=document.getElementById("clearApPassword");
document.getElementById("showApPassword").addEventListener("change",event=>{
  apPasswordInput.type=event.target.checked?"text":"password";
});
clearApPassword.addEventListener("change",()=>{
  if(clearApPassword.checked)apPasswordInput.value="";
  apPasswordInput.disabled=clearApPassword.checked;
});
clearStationPassword.addEventListener("change",()=>{
  if(clearStationPassword.checked)stationPasswordInput.value="";
  stationPasswordInput.disabled=clearStationPassword.checked;
});
async function loadSettings(){
  const response=await fetch("/api/settings",{cache:"no-store"});
  const settings=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(settings.error||("HTTP "+response.status));
  ["robotName","stationSsid","timezoneOffsetMinutes","daylightOffsetMinutes",
   "batteryMinVoltage"].forEach(name=>form.elements[name].value=settings[name]);
  clearApPassword.checked=settings.apOpen;
  apPasswordInput.disabled=clearApPassword.checked;
  document.title=settings.robotName+" Settings";
  statusText.textContent="Ready";
}
form.addEventListener("submit",async event=>{
  event.preventDefault();
  saveButton.disabled=true;
  statusText.textContent="Saving settings...";
  const body=new URLSearchParams();
  ["robotName","apPassword","stationSsid","stationPassword",
   "timezoneOffsetMinutes","daylightOffsetMinutes","batteryMinVoltage"]
    .forEach(name=>body.set(name,form.elements[name].value));
  body.set("clearApPassword",clearApPassword.checked?"1":"0");
  body.set("clearStationPassword",clearStationPassword.checked?"1":"0");
  try{
    const response=await fetch("/api/settings",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},body});
    const result=await response.json().catch(()=>({}));
    if(!response.ok)throw new Error(result.error||("HTTP "+response.status));
    form.elements.apPassword.value="";
    form.elements.stationPassword.value="";
    statusText.textContent="Saved. Wi-Fi changes are applying; reconnect if disconnected.";
    document.title=form.elements.robotName.value+" Settings";
  }catch(error){
    statusText.textContent="Settings were not saved: "+error.message;
  }finally{saveButton.disabled=false;}
});
loadSettings().catch(error=>{statusText.textContent="Unable to load settings: "+error.message;});
</script></body></html>
)HTML";

// Convert the public joint names used by the page into firmware joint IDs.
bool parseJoint(const String& name, SelectedJoint* joint) {
  if (name == "left-foot") {
    *joint = LEFTFOOT;
  } else if (name == "left-leg") {
    *joint = LEFTLEG;
  } else if (name == "right-foot") {
    *joint = RIGHTFOOT;
  } else if (name == "right-leg") {
    *joint = RIGHTLEG;
  } else {
    return false;
  }
  return true;
}

void appendJsonString(String& json, const char* value) {
  json += '"';
  for (const unsigned char* character =
           reinterpret_cast<const unsigned char*>(value);
       *character != '\0'; ++character) {
    if (*character == '"' || *character == '\\') {
      json += '\\';
      json += static_cast<char>(*character);
    } else if (*character < 0x20) {
      char escaped[7];
      snprintf(escaped, sizeof(escaped), "\\u%04x",
               static_cast<unsigned>(*character));
      json += escaped;
    } else {
      json += static_cast<char>(*character);
    }
  }
  json += '"';
}

bool parseActionInteger(const char* text, long minimum, long maximum,
                       long* value) {
  if (text == nullptr || text[0] == '\0') {
    return false;
  }
  char* end = nullptr;
  errno = 0;
  const long parsed = strtol(text, &end, 10);
  if (end == text || *end != '\0' || errno == ERANGE ||
      parsed < minimum || parsed > maximum) {
    return false;
  }
  *value = parsed;
  return true;
}

bool parseActionRoutine(const String& source, CustomActionRoutine* routine) {
  if (routine == nullptr || source.length() >= 512) {
    return false;
  }
  *routine = {};
  if (source.length() == 0) {
    return true;
  }

  char input[512];
  memcpy(input, source.c_str(), source.length() + 1);
  char* commandStart = input;
  while (commandStart != nullptr) {
    if (routine->commandCount >= CUSTOM_ACTION_MAX_COMMANDS ||
        commandStart[0] == '\0') {
      return false;
    }

    char* nextCommand = strchr(commandStart, ';');
    if (nextCommand != nullptr) {
      *nextCommand = '\0';
      ++nextCommand;
      if (nextCommand[0] == '\0') {
        return false;
      }
    }

    char* fields[5] = {};
    uint8_t fieldCount = 0;
    char* fieldStart = commandStart;
    while (fieldStart != nullptr) {
      if (fieldCount >= 5 || fieldStart[0] == '\0') {
        return false;
      }
      fields[fieldCount++] = fieldStart;
      char* separator = strchr(fieldStart, ':');
      if (separator == nullptr) {
        fieldStart = nullptr;
      } else {
        *separator = '\0';
        fieldStart = separator + 1;
      }
    }

    CustomActionCommand command = {};
    long parsed = 0;
    if (strcmp(fields[0], "j") == 0 && fieldCount == 5) {
      command.type = CUSTOM_ACTION_JOINT_COMMAND;
      if (!parseActionInteger(fields[1], LEFTFOOT, RIGHTLEG, &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
      if (!parseActionInteger(fields[2], -90, 90, &parsed)) {
        return false;
      }
      command.angleDegrees = static_cast<int8_t>(parsed);
      if (!parseActionInteger(fields[3], 1, 100, &parsed)) {
        return false;
      }
      command.speedPercent = static_cast<uint8_t>(parsed);
      if (!parseActionInteger(fields[4], 0, 1, &parsed)) {
        return false;
      }
      command.blocking = static_cast<uint8_t>(parsed);
    } else if (strcmp(fields[0], "e") == 0 && fieldCount == 2) {
      command.type = CUSTOM_ACTION_EYES_COMMAND;
      if (!parseActionInteger(fields[1], LOOK_STRAIGHT,
                              CUSTOM_ACTION_EYE_BLINK,
                              &parsed)) {
        return false;
      }
      command.target = static_cast<uint8_t>(parsed);
    } else {
      return false;
    }
    routine->commands[routine->commandCount++] = command;
    commandStart = nextCommand;
  }
  return true;
}

void appendActionRoutineJson(String& json,
                             const CustomActionRoutine& routine) {
  json += '[';
  for (uint8_t index = 0; index < routine.commandCount; ++index) {
    if (index != 0) {
      json += ',';
    }
    const CustomActionCommand& command = routine.commands[index];
    json += F("{\"type\":\"");
    json += command.type == CUSTOM_ACTION_JOINT_COMMAND ? F("joint") : F("eyes");
    json += F("\",\"target\":");
    json += String(command.target);
    json += F(",\"angle\":");
    json += String(static_cast<int>(command.angleDegrees));
    json += F(",\"speed\":");
    json += String(command.speedPercent);
    json += F(",\"blocking\":");
    json += command.blocking ? F("true") : F("false");
    json += '}';
  }
  json += ']';
}

bool parseActionIndex(const String& source, long minimum, long maximum,
                      long* index) {
  if (source.length() == 0) {
    return false;
  }
  return parseActionInteger(source.c_str(), minimum, maximum, index);
}

void handleGetCustomActions() {
  CustomActionCollection actions;
  if (!getCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"custom actions unavailable\"}");
    return;
  }

  String response;
  size_t responseCapacity = 64;
  for (uint8_t index = 0; index < actions.count; ++index) {
    const CustomActionDefinition& action = actions.actions[index];
    const size_t commandCount =
        action.enterRoutine.commandCount + action.loopRoutine.commandCount +
        action.exitRoutine.commandCount;
    responseCapacity += 100 + strlen(action.name) + commandCount * 80;
  }
  if (!response.reserve(responseCapacity)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to list custom actions\"}");
    return;
  }
  response += F("{\"runningIndex\":");
  if (customActionStatusHandler == nullptr) {
    response += F("-1");
  } else {
    response += String(static_cast<int>(customActionStatusHandler()));
  }
  response += F(",\"actions\":[");
  for (uint8_t index = 0; index < actions.count; ++index) {
    if (index != 0) {
      response += ',';
    }
    const CustomActionDefinition& action = actions.actions[index];
    response += F("{\"name\":");
    appendJsonString(response, action.name);
    response += F(",\"gestureFace\":");
    response += String(static_cast<int>(action.gestureFace));
    response += F(",\"enter\":");
    appendActionRoutineJson(response, action.enterRoutine);
    response += F(",\"loop\":");
    appendActionRoutineJson(response, action.loopRoutine);
    response += F(",\"exit\":");
    appendActionRoutineJson(response, action.exitRoutine);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleGetCustomActionStatus() {
  const int8_t runningIndex =
      customActionStatusHandler == nullptr ? -1 : customActionStatusHandler();
  char response[32];
  snprintf(response, sizeof(response), "{\"runningIndex\":%d}",
           static_cast<int>(runningIndex));
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleSaveCustomAction() {
  if (customActionStatusHandler != nullptr &&
      customActionStatusHandler() >= 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running custom action before editing\"}");
    return;
  }

  CustomActionCollection actions;
  if (!getCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"custom actions unavailable\"}");
    return;
  }
  long index;
  const String rawIndex = wifiServer.arg("index");
  if (!parseActionIndex(rawIndex, -1, CUSTOM_ACTION_MAX_ACTIONS - 1, &index)) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  if ((index < 0 && actions.count >= CUSTOM_ACTION_MAX_ACTIONS) ||
      (index >= 0 && index >= actions.count)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action list is full or index is invalid\"}");
    return;
  }

  CustomActionDefinition definition = {};
  const String name = wifiServer.arg("name");
  if (name.length() == 0 || name.length() >= sizeof(definition.name)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action name must contain 1 to 24 characters\"}");
    return;
  }
  memcpy(definition.name, name.c_str(), name.length() + 1);

  long gesture;
  if (!parseActionIndex(wifiServer.arg("gesture"), -1, FRONT, &gesture) ||
      !parseActionRoutine(wifiServer.arg("enter"), &definition.enterRoutine) ||
      !parseActionRoutine(wifiServer.arg("loop"), &definition.loopRoutine) ||
      !parseActionRoutine(wifiServer.arg("exit"), &definition.exitRoutine)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"gesture or routine command is invalid\"}");
    return;
  }
  definition.gestureFace = static_cast<int8_t>(gesture);

  if (index < 0) {
    actions.actions[actions.count++] = definition;
  } else {
    actions.actions[index] = definition;
  }
  if (!isValidCustomActionCollection(actions)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"action name or double-tap face is already used\"}");
    return;
  }
  if (!saveCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"could not save custom action\"}");
    return;
  }
  if (customActionConfigChangedHandler != nullptr) {
    customActionConfigChangedHandler();
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleDeleteCustomAction() {
  if (customActionStatusHandler != nullptr &&
      customActionStatusHandler() >= 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop the running custom action before editing\"}");
    return;
  }
  CustomActionCollection actions;
  long index;
  if (!getCustomActions(&actions) ||
      !parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACTION_MAX_ACTIONS - 1, &index) ||
      index >= actions.count) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  for (uint8_t position = static_cast<uint8_t>(index);
       position + 1 < actions.count; ++position) {
    actions.actions[position] = actions.actions[position + 1];
  }
  --actions.count;
  actions.actions[actions.count] = {};
  if (!saveCustomActions(&actions)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"could not delete custom action\"}");
    return;
  }
  if (customActionConfigChangedHandler != nullptr) {
    customActionConfigChangedHandler();
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleRunCustomAction() {
  long index;
  if (!parseActionIndex(wifiServer.arg("index"), 0,
                        CUSTOM_ACTION_MAX_ACTIONS - 1, &index)) {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid action index\"}");
    return;
  }
  if (customActionRunHandler == nullptr ||
      customActionStatusHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom actions are unavailable\"}");
    return;
  }
  const int8_t runningIndex = customActionStatusHandler();
  if (runningIndex >= 0 && runningIndex != index) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another custom action is running\"}");
    return;
  }
  if (runningIndex < 0 && !areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before running actions\"}");
    return;
  }
  if (!customActionRunHandler(static_cast<uint8_t>(index))) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"action could not be started\"}");
    return;
  }
  wifiServer.send(202, "application/json",
                  runningIndex == index
                      ? "{\"ok\":true,\"stopping\":true}"
                      : "{\"ok\":true,\"stopping\":false}");
}

void handleStopCustomAction() {
  if (customActionStopHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom action control is unavailable\"}");
    return;
  }
  const bool stopping = customActionStopHandler();
  wifiServer.send(stopping ? 202 : 200, "application/json",
                  stopping ? "{\"ok\":true,\"stopping\":true}"
                           : "{\"ok\":true,\"stopping\":false}");
}

// Serve the small landing page. The larger pages below are stored in PROGMEM.
void handleLandingPage() {
  ChikoSettings settings;
  getChikoSettings(&settings);

  String page;
  page.reserve(5000);
  page += F("<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\">");
  page += F("<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">");
  page += F("<meta name=\"theme-color\" content=\"#12243a\"><title>");
  page += settings.robotName;
  page += F("</title><style>:root{color-scheme:dark;font-family:system-ui,-apple-system,");
  page += F("BlinkMacSystemFont,\"Segoe UI\",sans-serif}*{box-sizing:border-box}");
  page += F("body{margin:0;min-height:100vh;background:radial-gradient(ellipse at 50% 0%,");
  page += F("#1b3858 0,#0b1524 62%);color:#edf4ff;padding:22px 16px 38px}");
  page += F("main{width:min(100%,720px);margin:auto}.hero{text-align:center;padding:14px 0 22px}");
  page += F(".robot-icon{width:72px;height:72px;margin:0 auto 12px;display:grid;place-items:center;");
  page += F("border:1px solid #3c6686;border-radius:24px;background:linear-gradient(145deg,#21496a,#12243a);");
  page += F("box-shadow:0 12px 35px #0005;color:#8ed8ff}.robot-icon svg{width:44px;height:44px}");
  page += F("h1{font-size:clamp(2rem,8vw,3rem);letter-spacing:.02em;margin:0}");
  page += F(".subtitle{color:#aabbd0;margin:7px 0 0}.statusbar{display:grid;");
  page += F("grid-template-columns:repeat(3,minmax(0,1fr));gap:12px;margin:8px 0 22px}");
  page += F(".status{min-height:132px;padding:17px 14px;border:1px solid #2a4561;");
  page += F("border-radius:20px;background:#12243a;box-shadow:0 12px 32px #0003}");
  page += F(".metric{height:48px;display:flex;align-items:center;justify-content:center;gap:10px}");
  page += F(".metric strong{font-size:1.35rem;font-variant-numeric:tabular-nums}");
  page += F(".status-label{display:block;text-align:center;margin-top:9px;color:#aabbd0;font-size:.88rem}");
  page += F(".status-detail{display:block;text-align:center;margin-top:4px;color:#718aa5;font-size:.78rem}");
  page += F(".clock-icon{width:30px;height:30px;color:#8ed8ff}.battery-icon{width:38px;height:24px}");
  page += F(".wifi-icon{width:34px;height:30px;color:#8ed8ff}.wifi-wave{opacity:.2;transition:opacity .2s}");
  page += F(".wifi-wave.active{opacity:1}.wifi-dot{opacity:.2}.wifi-dot.active{opacity:1}");
  page += F(".battery-fill{transition:width .25s,fill .25s}.actions{display:grid;gap:12px}");
  page += F(".button{display:flex;align-items:center;justify-content:center;gap:11px;min-height:58px;");
  page += F("padding:14px 18px;border:1px solid #38516d;border-radius:17px;background:#1a2e47;");
  page += F("color:#edf4ff;font-size:1rem;font-weight:720;text-decoration:none;transition:transform .15s,background .15s}");
  page += F(".button:hover{background:#254361}.button:active{transform:scale(.985)}");
  page += F(".button.primary{border-color:#51c6f2;background:#51c6f2;color:#071827}");
  page += F(".button svg{width:22px;height:22px;flex:none}.network{text-align:center;color:#718aa5;");
  page += F("font-size:.82rem;margin:16px 0 0}.status-error{color:#ff9eaa}");
  page += F("@media(max-width:520px){body{padding:14px 12px 28px}.statusbar{gap:8px}");
  page += F(".status{min-height:116px;padding:14px 7px}.metric{gap:6px}.metric strong{font-size:1.12rem}");
  page += F(".status-label{font-size:.8rem}.status-detail{font-size:.72rem}}</style></head><body><main>");
  page += F("<header class=\"hero\"><div class=\"robot-icon\" aria-hidden=\"true\"><svg viewBox=\"0 0 48 48\" fill=\"none\">");
  page += F("<path d=\"M24 7v5M20 7h8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/>");
  page += F("<rect x=\"8\" y=\"13\" width=\"32\" height=\"27\" rx=\"8\" stroke=\"currentColor\" stroke-width=\"2.5\"/>");
  page += F("<path d=\"M4 23v8m40-8v8\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/>");
  page += F("<circle cx=\"18\" cy=\"25\" r=\"2.5\" fill=\"currentColor\"/><circle cx=\"30\" cy=\"25\" r=\"2.5\" fill=\"currentColor\"/>");
  page += F("<path d=\"M18 33h12\" stroke=\"currentColor\" stroke-width=\"2.5\" stroke-linecap=\"round\"/></svg></div><h1>");
  page += settings.robotName;
  page += F("</h1><p class=\"subtitle\">Robot dashboard</p></header>");
  page += F("<section class=\"statusbar\" aria-label=\"Robot status\">");
  page += F("<article class=\"status\"><div class=\"metric\"><svg class=\"clock-icon\" viewBox=\"0 0 32 32\" fill=\"none\">");
  page += F("<circle cx=\"16\" cy=\"16\" r=\"12\" stroke=\"currentColor\" stroke-width=\"2\"/>");
  page += F("<path d=\"M16 8v8l5 3\" stroke=\"currentColor\" stroke-width=\"2\" stroke-linecap=\"round\"/>");
  page += F("</svg><strong id=\"currentTime\">--:--</strong></div><small class=\"status-label\">Local time</small>");
  page += F("<small class=\"status-detail\" id=\"timeDetail\">Waiting for clock</small></article>");
  page += F("<article class=\"status\"><div class=\"metric\"><svg class=\"battery-icon\" viewBox=\"0 0 38 24\" fill=\"none\">");
  page += F("<rect x=\"1.5\" y=\"4.5\" width=\"30\" height=\"15\" rx=\"3\" stroke=\"#9db2c9\" stroke-width=\"2\"/>");
  page += F("<path d=\"M33 9v6\" stroke=\"#9db2c9\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<rect id=\"batteryFill\" class=\"battery-fill\" x=\"4\" y=\"7\" width=\"0\" height=\"10\" rx=\"1.5\" fill=\"#62e6a8\"/>");
  page += F("</svg><strong id=\"batteryValue\">--.- V</strong></div><small class=\"status-label\">Battery</small>");
  page += F("<small class=\"status-detail\" id=\"batteryDetail\">Checking charge</small></article>");
  page += F("<article class=\"status\"><div class=\"metric\"><svg id=\"wifiIcon\" class=\"wifi-icon\" viewBox=\"0 0 36 32\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path class=\"wifi-wave\" data-wave=\"1\" d=\"M7 12a16 16 0 0 1 22 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<path class=\"wifi-wave\" data-wave=\"2\" d=\"M11 17a10 10 0 0 1 14 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<path class=\"wifi-wave\" data-wave=\"3\" d=\"M15 22a4.5 4.5 0 0 1 6 0\" stroke=\"currentColor\" stroke-width=\"3\" stroke-linecap=\"round\"/>");
  page += F("<circle class=\"wifi-dot\" cx=\"18\" cy=\"27\" r=\"2.5\" fill=\"currentColor\"/></svg>");
  page += F("<strong id=\"wifiValue\">--</strong></div><small class=\"status-label\">Wi-Fi</small>");
  page += F("<small class=\"status-detail\" id=\"wifiDetail\">Checking connection</small></article></section>");
  page += F("<nav class=\"actions\" aria-label=\"Robot controls\">");
  page += F("<a class=\"button primary\" href=\"/remote\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M12 3v18m0-18L7 8m5-5 5 5M3 12h18m-18 0 5-5m-5 5 5 5m13-5-5-5m5 5-5 5\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Playground</a>");
  page += F("<a class=\"button\" href=\"/actions\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M12 3v18M3 12h18M5.6 5.6l12.8 12.8m0-12.8L5.6 18.4\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\"/></svg>Actions</a>");
  page += F("<a class=\"button\" href=\"/calibrate\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M14 6a5 5 0 0 0-6.5 6.5L3 17l4 4 4.5-4.5A5 5 0 0 0 18 10l-3 3-4-4 3-3Z\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Calibrate joints</a>");
  page += F("<a class=\"button\" href=\"/settings\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<circle cx=\"12\" cy=\"12\" r=\"3\" stroke=\"currentColor\" stroke-width=\"1.8\"/>");
  page += F("<path d=\"M19.14 12.94c.04-.31.06-.62.06-.94s-.02-.63-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.61-.22l-2.39.96a7.28 7.28 0 0 0-1.63-.94l-.36-2.54A.49.49 0 0 0 13.88 2h-3.76a.49.49 0 0 0-.49.42L9.27 4.96a7.28 7.28 0 0 0-1.63.94l-2.39-.96a.5.5 0 0 0-.61.22L2.72 8.48a.5.5 0 0 0 .12.64l2.03 1.58c-.05.3-.07.61-.07.94s.02.63.07.94l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32c.12.21.37.29.61.22l2.39-.96c.5.39 1.05.71 1.63.94l.36 2.54c.04.24.25.42.49.42h3.76c.24 0 .45-.18.49-.42l.36-2.54a7.28 7.28 0 0 0 1.63-.94l2.39.96c.24.09.49-.01.61-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58Z\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.4\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Settings</a>");
  page += F("</nav><p class=\"network\" id=\"networkDetail\">Loading robot status...</p>");
  page += F("</main><script>");
  page += F("const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));");
  page += F("function updateBattery(s){const fill=document.getElementById('batteryFill');");
  page += F("const value=document.getElementById('batteryValue');const detail=document.getElementById('batteryDetail');");
  page += F("if(!s.batteryAvailable){value.textContent='--.- V';detail.textContent='Reading battery';fill.setAttribute('width','0');return;}");
  page += F("const v=Number(s.batteryVoltage);const level=clamp((v-3)/1.2,0,1);");
  page += F("const color=s.charging?'#51c6f2':v<s.batteryThreshold?'#ff647c':v<s.batteryThreshold+.15?'#ffc85a':'#62e6a8';");
  page += F("fill.setAttribute('width',String(24*level));fill.setAttribute('fill',color);");
  page += F("value.textContent=v.toFixed(2)+' V';detail.textContent=s.charging?'Charging':v<s.batteryThreshold?'Low battery':'Healthy';}");
  page += F("function updateWifi(s){const ap=s.wifiMode==='ap';const connected=s.wifiConnected;");
  page += F("const hasSignal=s.wifiSignalAvailable;");
  page += F("const rssi=Number(s.rssi);const strength=rssi>=-55?3:rssi>=-67?2:rssi>=-80?1:0;");
  page += F("document.querySelectorAll('[data-wave]').forEach(w=>{const n=Number(w.dataset.wave);");
  page += F("w.classList.toggle('active',hasSignal&&n>=4-strength);});");
  page += F("document.querySelector('.wifi-dot').classList.toggle('active',ap||hasSignal);");
  page += F("document.getElementById('wifiValue').textContent=hasSignal?rssi+' dBm':ap?'AP':'--';");
  page += F("document.getElementById('wifiDetail').textContent=ap?(hasSignal?'Client signal':'Access point ready'):connected?'Station signal':'Connecting';");
  page += F("document.getElementById('networkDetail').textContent=(ap?'Access point':s.wifiMode==='station'?'Station':'Wi-Fi offline')+' · '+s.ip+(ap?' · '+s.clients+' connected':'');}");
  page += F("async function refreshStatus(){try{const r=await fetch('/api/status',{cache:'no-store'});");
  page += F("const s=await r.json();if(!r.ok)throw new Error(s.error||('HTTP '+r.status));");
  page += F("document.getElementById('currentTime').textContent=s.timeValid?s.time:'--:--';");
  page += F("document.getElementById('timeDetail').textContent=s.timeValid?'Robot local time':'Waiting for time sync';");
  page += F("updateBattery(s);updateWifi(s);if(s.wifiMode==='ap')syncClientClock();");
  page += F("document.getElementById('networkDetail').classList.remove('status-error');");
  page += F("}catch(e){document.getElementById('networkDetail').textContent='Unable to refresh robot status';");
  page += F("document.getElementById('networkDetail').classList.add('status-error');}}");
  page += F("let lastClientClockSync=0;let clientClockSyncInProgress=false;");
  page += F("async function syncClientClock(){const now=Date.now();");
  page += F("if(clientClockSyncInProgress||now-lastClientClockSync<300000)return;");
  page += F("clientClockSyncInProgress=true;const local=new Date(now);");
  page += F("const standardOffset=Math.max(new Date(local.getFullYear(),0,1).getTimezoneOffset(),");
  page += F("new Date(local.getFullYear(),6,1).getTimezoneOffset());");
  page += F("const body=new URLSearchParams({epochMilliseconds:String(now),");
  page += F("timezoneOffsetMinutes:String(-standardOffset),");
  page += F("daylightOffsetMinutes:String(standardOffset-local.getTimezoneOffset())});");
  page += F("try{const r=await fetch('/api/time',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body});");
  page += F("if(!r.ok)throw new Error('time sync rejected');lastClientClockSync=now;");
  page += F("document.getElementById('currentTime').textContent=local.toLocaleTimeString([],");
  page += F("{hour:'2-digit',minute:'2-digit',hour12:false});");
  page += F("document.getElementById('timeDetail').textContent='Synced from connected device';");
  page += F("}catch(e){document.getElementById('timeDetail').textContent='Client time sync failed';}");
  page += F("finally{clientClockSyncInProgress=false;}}");
  page += F("refreshStatus();setInterval(refreshStatus,10000);</script></body></html>");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "text/html; charset=utf-8", page);
}

void handleGetDashboardStatus() {
  ChikoSettings settings;
  BatteryStatus battery;
  getChikoSettings(&settings);
  getBatteryStatus(&battery);

  char timeText[6] = "--:--";
  bool timeValid = false;
  const time_t currentTime = time(nullptr);
  if (currentTime >= 1700000000) {
    struct tm timeInfo;
    if (localtime_r(&currentTime, &timeInfo) != nullptr &&
        strftime(timeText, sizeof(timeText), "%H:%M", &timeInfo) > 0) {
      timeValid = true;
    }
  }

  const wifi_mode_t mode = WiFi.getMode();
  const bool accessPointMode = (mode & WIFI_AP) != 0;
  const bool stationMode = (mode & WIFI_STA) != 0;
  const bool stationConnected =
      stationMode && WiFi.status() == WL_CONNECTED;
  bool wifiSignalAvailable = stationConnected;
  int rssi = stationConnected ? WiFi.RSSI() : -127;
  uint8_t connectedClients = 0;
  if (accessPointMode) {
    wifi_sta_list_t stations = {};
    if (esp_wifi_ap_get_sta_list(&stations) == ESP_OK) {
      connectedClients = static_cast<uint8_t>(stations.num);
      if (stations.num > 0) {
        int totalRssi = 0;
        for (int index = 0; index < stations.num; ++index) {
          totalRssi += stations.sta[index].rssi;
        }
        rssi = totalRssi / stations.num;
        wifiSignalAvailable = true;
      }
    } else {
      connectedClients = WiFi.softAPgetStationNum();
    }
  }
  const IPAddress ip =
      accessPointMode ? WiFi.softAPIP() : WiFi.localIP();

  String response;
  response.reserve(256);
  response += F("{\"time\":\"");
  response += timeText;
  response += F("\",\"timeValid\":");
  response += timeValid ? F("true") : F("false");
  response += F(",\"batteryAvailable\":");
  response += battery.available ? F("true") : F("false");
  response += F(",\"batteryVoltage\":");
  response += String(battery.voltage, 2);
  response += F(",\"batteryThreshold\":");
  response += String(settings.batteryMinVoltage, 2);
  response += F(",\"charging\":");
  response += battery.charging ? F("true") : F("false");
  response += F(",\"wifiMode\":\"");
  response += accessPointMode ? F("ap") : stationMode ? F("station") : F("offline");
  response += F("\",\"wifiConnected\":");
  response += stationConnected ? F("true") : F("false");
  response += F(",\"wifiSignalAvailable\":");
  response += wifiSignalAvailable ? F("true") : F("false");
  response += F(",\"rssi\":");
  response += String(rssi);
  response += F(",\"clients\":");
  response += String(connectedClients);
  response += F(",\"ip\":\"");
  response += ip.toString();
  response += F("\"}");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

// Stream the flash-resident pages instead of copying their markup into RAM.
void handleRemotePage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send_P(200, "text/html; charset=utf-8", REMOTE_PAGE);
}

void handleCustomActionsPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send_P(200, "text/html; charset=utf-8", CUSTOM_ACTIONS_PAGE);
}

void handleCalibrationPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send_P(200, "text/html; charset=utf-8", CALIBRATION_PAGE);
}

void handleSettingsPage() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send_P(200, "text/html; charset=utf-8", SETTINGS_PAGE);
}

void handleGetSettings() {
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json", "{\"error\":\"settings unavailable\"}");
    return;
  }

  String response;
  response.reserve(192);
  response += F("{\"robotName\":");
  appendJsonString(response, settings.robotName);
  response += F(",\"stationSsid\":");
  appendJsonString(response, settings.stationSsid);
  response += F(",\"apOpen\":");
  response += settings.apPassword[0] == '\0' ? F("true") : F("false");
  response += F(",\"timezoneOffsetMinutes\":");
  response += String(settings.timezoneOffsetMinutes);
  response += F(",\"daylightOffsetMinutes\":");
  response += String(settings.daylightOffsetMinutes);
  response += F(",\"batteryMinVoltage\":");
  response += String(settings.batteryMinVoltage, 2);
  response += F("}");

  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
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

bool parseSettingInteger(const String& source, long* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  const long parsed = strtol(text, &end, 10);
  if (end == text || *end != '\0') {
    return false;
  }
  *value = parsed;
  return true;
}

bool parseEpochMilliseconds(const String& source, uint64_t* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  errno = 0;
  const unsigned long long parsed = strtoull(text, &end, 10);
  if (end == text || *end != '\0' || errno == ERANGE ||
      parsed < 1577836800000ULL || parsed > 4102444800000ULL) {
    return false;
  }
  *value = static_cast<uint64_t>(parsed);
  return true;
}

bool parseSettingFloat(const String& source, float* value) {
  if (source.length() == 0) {
    return false;
  }
  const char* text = source.c_str();
  char* end = nullptr;
  const float parsed = strtof(text, &end);
  if (end == text || *end != '\0' || !isfinite(parsed)) {
    return false;
  }
  *value = parsed;
  return true;
}

void handleClientTimeSync() {
  if ((WiFi.getMode() & WIFI_AP) == 0) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"client time is only accepted in access point mode\"}");
    return;
  }

  uint64_t epochMilliseconds;
  long timezoneOffsetMinutes;
  long daylightOffsetMinutes;
  if (!parseEpochMilliseconds(wifiServer.arg("epochMilliseconds"),
                              &epochMilliseconds) ||
      !parseSettingInteger(wifiServer.arg("timezoneOffsetMinutes"),
                           &timezoneOffsetMinutes) ||
      !parseSettingInteger(wifiServer.arg("daylightOffsetMinutes"),
                           &daylightOffsetMinutes) ||
      timezoneOffsetMinutes < -720 || timezoneOffsetMinutes > 840 ||
      daylightOffsetMinutes < -120 || daylightOffsetMinutes > 120) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid client time or timezone\"}");
    return;
  }

  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"settings unavailable\"}");
    return;
  }
  const int16_t timezoneOffset =
      static_cast<int16_t>(timezoneOffsetMinutes);
  const int16_t daylightOffset =
      static_cast<int16_t>(daylightOffsetMinutes);
  if (settings.timezoneOffsetMinutes != timezoneOffset ||
      settings.daylightOffsetMinutes != daylightOffset) {
    settings.timezoneOffsetMinutes = timezoneOffset;
    settings.daylightOffsetMinutes = daylightOffset;
    if (!saveChikoSettings(&settings)) {
      wifiServer.send(500, "application/json",
                      "{\"error\":\"failed to save timezone settings\"}");
      return;
    }
  }

  if (!setSystemTimeFromClient(epochMilliseconds)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to set system time\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleSaveSettings() {
  ChikoSettings settings;
  if (!getChikoSettings(&settings)) {
    wifiServer.send(500, "application/json", "{\"error\":\"settings unavailable\"}");
    return;
  }

  const String robotName = wifiServer.arg("robotName");
  const String apPassword = wifiServer.arg("apPassword");
  const String clearApPassword = wifiServer.arg("clearApPassword");
  const String stationSsid = wifiServer.arg("stationSsid");
  const String stationPassword = wifiServer.arg("stationPassword");
  const String clearStationPassword = wifiServer.arg("clearStationPassword");
  if (!copySettingString(robotName, settings.robotName,
                         sizeof(settings.robotName), false) ||
      !copySettingString(stationSsid, settings.stationSsid,
                         sizeof(settings.stationSsid), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"robot name or station network name is invalid\"}");
    return;
  }
  if (clearApPassword == "1") {
    if (apPassword.length() > 0) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"choose either an access point password or an open network\"}");
      return;
    }
    settings.apPassword[0] = '\0';
  } else if (apPassword.length() > 0 &&
             !copySettingString(apPassword, settings.apPassword,
                                sizeof(settings.apPassword), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"access point password must be 8 to 63 characters\"}");
    return;
  }
  if (clearStationPassword == "1") {
    if (stationPassword.length() > 0) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"choose either a new or cleared station password\"}");
      return;
    }
    settings.stationPassword[0] = '\0';
  } else if (stationPassword.length() > 0 &&
             !copySettingString(stationPassword, settings.stationPassword,
                                sizeof(settings.stationPassword), false)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"station password is too long\"}");
    return;
  }

  long timezoneOffsetMinutes;
  long daylightOffsetMinutes;
  float batteryMinVoltage;
  if (!parseSettingInteger(wifiServer.arg("timezoneOffsetMinutes"),
                           &timezoneOffsetMinutes) ||
      !parseSettingInteger(wifiServer.arg("daylightOffsetMinutes"),
                           &daylightOffsetMinutes) ||
      !parseSettingFloat(wifiServer.arg("batteryMinVoltage"),
                         &batteryMinVoltage) ||
      timezoneOffsetMinutes < -720 || timezoneOffsetMinutes > 840 ||
      daylightOffsetMinutes < -120 || daylightOffsetMinutes > 120) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"time or battery setting is invalid\"}");
    return;
  }
  settings.timezoneOffsetMinutes =
      static_cast<int16_t>(timezoneOffsetMinutes);
  settings.daylightOffsetMinutes =
      static_cast<int16_t>(daylightOffsetMinutes);
  settings.batteryMinVoltage = batteryMinVoltage;

  if (!saveChikoSettings(&settings)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"settings are invalid or could not be saved\"}");
    return;
  }

  wifiServer.send(200, "application/json", "{\"ok\":true}");
  applySystemClockSettings();
  requestWifiSettingsApply();
  notifySystemClockSettingsChanged();
}

void handleGetPlaygroundButtons() {
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  if (!loadPlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"Playground button settings unavailable\"}");
    return;
  }

  String response;
  if (!response.reserve(512)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to load Playground buttons\"}");
    return;
  }
  response += F("{\"buttons\":[");
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    if (index != 0) {
      response += ',';
    }
    response += F("{\"label\":");
    appendJsonString(response, buttons[index].label);
    response += F(",\"type\":");
    response += String(buttons[index].type);
    response += F(",\"actionName\":");
    appendJsonString(response, buttons[index].actionName);
    response += F(",\"eyeTarget\":");
    response += String(buttons[index].eyeTarget);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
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

void handleGetDirectionPadBindings() {
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
  if (!loadDirectionPadBindings(bindings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"direction pad settings unavailable\"}");
    return;
  }

  String response;
  if (!response.reserve(384)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"not enough memory to load direction pad\"}");
    return;
  }
  response += F("{\"bindings\":[");
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    if (index != 0) {
      response += ',';
    }
    response += F("{\"type\":");
    response += String(bindings[index].type);
    response += F(",\"actionName\":");
    appendJsonString(response, bindings[index].actionName);
    response += '}';
  }
  response += F("]}");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

void handleSaveDirectionPadBindings() {
  DirectionPadBinding bindings[DIRECTION_PAD_BINDING_COUNT] = {};
  CustomActionCollection actions = {};
  bool actionsLoaded = false;
  for (uint8_t index = 0; index < DIRECTION_PAD_BINDING_COUNT; ++index) {
    char fieldName[20];
    snprintf(fieldName, sizeof(fieldName), "type%u", index);
    const String typeSource = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "actionName%u", index);
    const String actionName = wifiServer.arg(fieldName);
    long type;
    if (!parseSettingInteger(typeSource, &type) ||
        type < DIRECTION_PAD_UNASSIGNED || type > DIRECTION_PAD_ACTION) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"direction pad setting is invalid\"}");
      return;
    }
    bindings[index].type = static_cast<uint8_t>(type);
    if (type == DIRECTION_PAD_ACTION) {
      if (!copySettingString(actionName, bindings[index].actionName,
                             sizeof(bindings[index].actionName), false)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"choose a custom action for each linked direction\"}");
        return;
      }
      if (!actionsLoaded) {
        if (!getCustomActions(&actions)) {
          wifiServer.send(503, "application/json",
                          "{\"error\":\"custom actions are unavailable\"}");
          return;
        }
        actionsLoaded = true;
      }
      uint8_t actionIndex = 0;
      if (!customActionExists(actions, bindings[index].actionName,
                              &actionIndex)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"a selected custom action no longer exists\"}");
        return;
      }
    }
  }
  if (!isValidDirectionPadBindings(bindings)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"direction pad bindings are invalid\"}");
    return;
  }
  if (!saveDirectionPadBindings(bindings)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to save direction pad settings\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleSavePlaygroundButtons() {
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  CustomActionCollection actions = {};
  bool actionsLoaded = false;
  for (uint8_t index = 0; index < PLAYGROUND_BUTTON_COUNT; ++index) {
    char fieldName[20];
    snprintf(fieldName, sizeof(fieldName), "label%u", index);
    const String label = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "type%u", index);
    const String typeSource = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "actionName%u", index);
    const String actionName = wifiServer.arg(fieldName);
    snprintf(fieldName, sizeof(fieldName), "eyeTarget%u", index);
    const String eyeTargetSource = wifiServer.arg(fieldName);
    long type;
    long eyeTarget;
    if (!copySettingString(label, buttons[index].label,
                           sizeof(buttons[index].label), false) ||
        !parseSettingInteger(typeSource, &type) ||
        !parseSettingInteger(eyeTargetSource, &eyeTarget) ||
        type < PLAYGROUND_BUTTON_DISABLED || type > PLAYGROUND_BUTTON_EYES ||
        eyeTarget < LOOK_STRAIGHT || eyeTarget > CUSTOM_ACTION_EYE_BLINK) {
      wifiServer.send(400, "application/json",
                      "{\"error\":\"custom button settings are invalid\"}");
      return;
    }
    buttons[index].type = static_cast<uint8_t>(type);
    buttons[index].eyeTarget = static_cast<uint8_t>(eyeTarget);
    if (type == PLAYGROUND_BUTTON_ACTION) {
      if (!copySettingString(actionName, buttons[index].actionName,
                             sizeof(buttons[index].actionName), false)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"choose an action for each action button\"}");
        return;
      }
      if (!actionsLoaded) {
        if (!getCustomActions(&actions)) {
          wifiServer.send(503, "application/json",
                          "{\"error\":\"custom actions are unavailable\"}");
          return;
        }
        actionsLoaded = true;
      }
      uint8_t actionIndex = 0;
      if (!customActionExists(actions, buttons[index].actionName,
                              &actionIndex)) {
        wifiServer.send(400, "application/json",
                        "{\"error\":\"a selected custom action no longer exists\"}");
        return;
      }
    }
  }
  if (!isValidPlaygroundButtons(buttons)) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"custom button labels or targets are invalid\"}");
    return;
  }
  if (!savePlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"failed to save custom button settings\"}");
    return;
  }
  wifiServer.send(200, "application/json", "{\"ok\":true}");
}

void handleRunPlaygroundButton() {
  long index;
  if (!parseSettingInteger(wifiServer.arg("index"), &index) || index < 0 ||
      index >= PLAYGROUND_BUTTON_COUNT) {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid custom button index\"}");
    return;
  }
  PlaygroundButton buttons[PLAYGROUND_BUTTON_COUNT] = {};
  if (!loadPlaygroundButtons(buttons)) {
    wifiServer.send(500, "application/json",
                    "{\"error\":\"Playground button settings unavailable\"}");
    return;
  }
  const PlaygroundButton& button = buttons[index];
  if (button.type == PLAYGROUND_BUTTON_DISABLED) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"custom button is disabled\"}");
    return;
  }
  if (button.type == PLAYGROUND_BUTTON_EYES) {
    if (customEyeHandler == nullptr) {
      wifiServer.send(503, "application/json",
                      "{\"error\":\"eye control is unavailable\"}");
      return;
    }
    if (!customEyeHandler(button.eyeTarget)) {
      wifiServer.send(409, "application/json",
                      "{\"error\":\"eye command was rejected\"}");
      return;
    }
    wifiServer.send(202, "application/json",
                    "{\"ok\":true,\"type\":\"eyes\"}");
    return;
  }

  CustomActionCollection actions = {};
  if (!getCustomActions(&actions)) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom actions are unavailable\"}");
    return;
  }
  uint8_t actionIndex = 0;
  if (!customActionExists(actions, button.actionName, &actionIndex)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"linked custom action no longer exists\"}");
    return;
  }
  if (!areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before running actions\"}");
    return;
  }
  if (customActionRunHandler == nullptr ||
      customActionStatusHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"custom action control is unavailable\"}");
    return;
  }
  const int8_t runningIndex = customActionStatusHandler();
  if (runningIndex >= 0 && runningIndex != actionIndex) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"another custom action is running\"}");
    return;
  }
  if (!customActionRunHandler(actionIndex)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"action could not be started\"}");
    return;
  }
  wifiServer.send(202, "application/json",
                  runningIndex == actionIndex
                      ? "{\"ok\":true,\"type\":\"action\",\"stopping\":true}"
                      : "{\"ok\":true,\"type\":\"action\",\"stopping\":false}");
}

void handleRemoteCommand() {
  const String direction = wifiServer.arg("direction");
  if (direction != "forward" && direction != "backward" &&
      direction != "left" && direction != "right" && direction != "stop") {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid direction\"}");
    return;
  }
  if (!areJointsActive()) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"enable joints before sending movement commands\"}");
    return;
  }
  if (remoteControlHandler == nullptr) {
    wifiServer.send(503, "application/json", "{\"error\":\"remote control unavailable\"}");
    return;
  }
  if (!remoteControlHandler(direction.c_str())) {
    wifiServer.send(409, "application/json", "{\"error\":\"command rejected\"}");
    return;
  }
  wifiServer.send(202, "application/json", "{\"ok\":true,\"queued\":true}");
}

void handleGetJointPowerStatus() {
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json",
                  areJointsActive() ? "{\"enabled\":true}"
                                    : "{\"enabled\":false}");
}

void handleSetJointPower() {
  const String enabledArgument = wifiServer.arg("enabled");
  if (enabledArgument != "0" && enabledArgument != "1") {
    wifiServer.send(400, "application/json",
                    "{\"error\":\"enabled must be 0 or 1\"}");
    return;
  }
  if (jointPowerHandler == nullptr) {
    wifiServer.send(503, "application/json",
                    "{\"error\":\"joint power control unavailable\"}");
    return;
  }
  const bool enabled = enabledArgument == "1";
  if (!jointPowerHandler(enabled)) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop robot movement and wait for joints before changing power\"}");
    return;
  }
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json",
                  enabled ? "{\"ok\":true,\"enabled\":true}"
                          : "{\"ok\":true,\"enabled\":false}");
}

// Return the live offsets; the page uses this after loading or a failed request.
void handleGetOffsets() {
  char response[96];
  snprintf(response, sizeof(response),
           "{\"left-foot\":%.1f,\"left-leg\":%.1f,"
           "\"right-foot\":%.1f,\"right-leg\":%.1f}",
           getJointOffset(LEFTFOOT), getJointOffset(LEFTLEG),
           getJointOffset(RIGHTFOOT), getJointOffset(RIGHTLEG));
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

// The web UI offers only these relative adjustments.
bool isAllowedOffsetStep(long step) {
  switch (step) {
  case -10:
  case -5:
  case -2:
  case -1:
  case 1:
  case 2:
  case 5:
  case 10:
    return true;
  default:
    return false;
  }
}

// Report whether a background flash save is pending or has failed.
void handleGetOffsetSaveStatus() {
  uint8_t pending = 0;
  bool failed;
  portENTER_CRITICAL(&offsetSaveStatusMux);
  pending = offsetSaveInProgress ? 1 : 0;
  for (uint8_t index = 0; index < JOINT_OFFSET_COUNT; ++index) {
    if (pendingOffsetDirty[index]) {
      pending = 1;
      break;
    }
  }
  failed = offsetSaveFailed;
  portEXIT_CRITICAL(&offsetSaveStatusMux);

  char response[48];
  snprintf(response, sizeof(response), "{\"pending\":%u,\"failed\":%s}",
           static_cast<unsigned>(pending), failed ? "true" : "false");
  wifiServer.sendHeader("Cache-Control", "no-store");
  wifiServer.send(200, "application/json", response);
}

// Apply the servo change and reply first; persist it afterward on the worker task.
void handleSetOffset() {
  const uint32_t requestStartedAt = millis();
  wifiServer.sendHeader("Cache-Control", "no-store");
  SelectedJoint joint = NONE_SELECTED;
  const String jointName = wifiServer.arg("joint");
  const String rawStep = wifiServer.arg("step");
  const char* stepText = rawStep.c_str();
  char* parseEnd = nullptr;
  const long step = strtol(stepText, &parseEnd, 10);
  const bool validRequest = parseJoint(jointName, &joint) &&
                            parseEnd != stepText && *parseEnd == '\0' &&
                            isAllowedOffsetStep(step);
  const uint32_t validatedAt = millis();

  if (!validRequest) {
    chikoLog(LOG_TAG, "Rejected offset request: joint=%s step=%s",
             jointName.c_str(), rawStep.c_str());
    wifiServer.send(400, "application/json",
                    "{\"error\":\"invalid joint or step\"}");
    return;
  }
  if (calibrationReadyHandler == nullptr) {
    chikoLog(LOG_TAG, "Offset request rejected: calibration handler is not configured.");
    wifiServer.send(503, "application/json", "{\"error\":\"calibration unavailable\"}");
    return;
  }
  const bool calibrationReady = calibrationReadyHandler();
  const uint32_t readinessCheckedAt = millis();
  if (!calibrationReady) {
    wifiServer.send(409, "application/json",
                    "{\"error\":\"stop walking or dancing before calibrating\"}");
    return;
  }
  const float currentOffset = getJointOffset(joint);
  const uint32_t offsetReadAt = millis();
  if (!isfinite(currentOffset)) {
    chikoLog(LOG_TAG, "Offset for %s is not finite.", jointName.c_str());
    wifiServer.send(500, "application/json",
                    "{\"error\":\"current joint offset is invalid\"}");
    return;
  }
  const float value = fmaxf(-45.0f, fminf(45.0f, currentOffset + step));
  const uint32_t offsetCalculatedAt = millis();
  if (!applyJointOffset(joint, value)) {
    chikoLog(LOG_TAG, "Failed to apply offset for joint %s.", jointName.c_str());
    wifiServer.send(500, "application/json", "{\"error\":\"failed to apply joint offset\"}");
    return;
  }
  const uint32_t appliedAt = millis();

  // Reply before starting the potentially slow NVS write.
  char response[48];
  snprintf(response, sizeof(response), "{\"ok\":true,\"value\":%.1f}", value);
  const uint32_t responseWriteStartedAt = millis();
  wifiServer.send(202, "application/json", response);
  const uint32_t responseWriteFinishedAt = millis();

  // The HTTP task records the latest value; the worker coalesces and persists it.
  if (!scheduleOffsetSave(joint, value)) {
    chikoLog(LOG_TAG, "Failed to schedule offset save for joint %s.", jointName.c_str());
    portENTER_CRITICAL(&offsetSaveStatusMux);
    offsetSaveFailed = true;
    portEXIT_CRITICAL(&offsetSaveStatusMux);
    return;
  }
  chikoLog(LOG_TAG,
           "Offset timings ms: parse+validate=%lu, calibration guard=%lu, "
           "offset calculation=%lu, servo write=%lu, HTTP response write=%lu, "
           "save schedule=%lu, total=%lu.",
           static_cast<unsigned long>(validatedAt - requestStartedAt),
           static_cast<unsigned long>(readinessCheckedAt - validatedAt),
           static_cast<unsigned long>(offsetCalculatedAt - offsetReadAt),
           static_cast<unsigned long>(appliedAt - offsetCalculatedAt),
           static_cast<unsigned long>(responseWriteFinishedAt -
                                     responseWriteStartedAt),
           static_cast<unsigned long>(millis() - responseWriteFinishedAt),
           static_cast<unsigned long>(millis() - requestStartedAt));
}

// API misses return JSON errors; browser page misses go back to the home page.
void handleUnknownPage() {
  if (wifiServer.uri().startsWith("/api/")) {
    wifiServer.send(404, "application/json", "{\"error\":\"not found\"}");
    return;
  }
  wifiServer.sendHeader("Location", "/", true);
  wifiServer.send(302, "text/plain", "");
}

void serviceCaptivePortalDns() {
  if (WiFi.getMode() != WIFI_AP) {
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
  // WebServer is synchronous; handlers must stay short to keep the page responsive.
  while (true) {
    wifiServer.handleClient();
    serviceCaptivePortalDns();
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

}  // namespace

void setWifiRobotControlHandlers(WifiRemoteControlHandler remoteHandler,
                                 WifiCalibrationReadyHandler calibrationHandler) {
  remoteControlHandler = remoteHandler;
  calibrationReadyHandler = calibrationHandler;
}

void setWifiJointPowerHandler(WifiJointPowerHandler powerHandler) {
  jointPowerHandler = powerHandler;
}

void setWifiCustomActionHandlers(
    WifiCustomActionRunHandler runHandler,
    WifiCustomActionStopHandler stopHandler,
    WifiCustomActionStatusHandler statusHandler,
    WifiCustomActionConfigChangedHandler configChangedHandler) {
  customActionRunHandler = runHandler;
  customActionStopHandler = stopHandler;
  customActionStatusHandler = statusHandler;
  customActionConfigChangedHandler = configChangedHandler;
}

void setWifiCustomEyeHandler(WifiCustomEyeHandler eyeHandler) {
  customEyeHandler = eyeHandler;
}

bool startWifiLandingPageServer() {
  if (wifiServerTaskHandle != nullptr) {
    return true;
  }
  if (!startOffsetSaveWorker()) {
    return false;
  }

  // Start persistence separately, then register routes once before serving clients.
  if (!wifiServerConfigured) {
    wifiServer.on("/", HTTP_GET, handleLandingPage);
    wifiServer.on("/remote", HTTP_GET, handleRemotePage);
    wifiServer.on("/actions", HTTP_GET, handleCustomActionsPage);
    wifiServer.on("/calibrate", HTTP_GET, handleCalibrationPage);
    wifiServer.on("/settings", HTTP_GET, handleSettingsPage);
    wifiServer.on("/api/status", HTTP_GET, handleGetDashboardStatus);
    wifiServer.on("/api/time", HTTP_POST, handleClientTimeSync);
    wifiServer.on("/api/remote", HTTP_POST, handleRemoteCommand);
    wifiServer.on("/api/joints/status", HTTP_GET, handleGetJointPowerStatus);
    wifiServer.on("/api/joints/power", HTTP_POST, handleSetJointPower);
    wifiServer.on("/api/actions", HTTP_GET, handleGetCustomActions);
    wifiServer.on("/api/actions/status", HTTP_GET, handleGetCustomActionStatus);
    wifiServer.on("/api/actions", HTTP_POST, handleSaveCustomAction);
    wifiServer.on("/api/actions/delete", HTTP_POST, handleDeleteCustomAction);
    wifiServer.on("/api/actions/run", HTTP_POST, handleRunCustomAction);
    wifiServer.on("/api/actions/stop", HTTP_POST, handleStopCustomAction);
    wifiServer.on("/api/playground/dpad", HTTP_GET,
                  handleGetDirectionPadBindings);
    wifiServer.on("/api/playground/dpad", HTTP_POST,
                  handleSaveDirectionPadBindings);
    wifiServer.on("/api/playground/buttons", HTTP_GET,
                  handleGetPlaygroundButtons);
    wifiServer.on("/api/playground/buttons", HTTP_POST,
                  handleSavePlaygroundButtons);
    wifiServer.on("/api/playground/buttons/run", HTTP_POST,
                  handleRunPlaygroundButton);
    wifiServer.on("/api/settings", HTTP_GET, handleGetSettings);
    wifiServer.on("/api/settings", HTTP_POST, handleSaveSettings);
    wifiServer.on("/api/offsets", HTTP_GET, handleGetOffsets);
    wifiServer.on("/api/offset", HTTP_POST, handleSetOffset);
    wifiServer.on("/api/offset/status", HTTP_GET, handleGetOffsetSaveStatus);
    wifiServer.onNotFound(handleUnknownPage);
    wifiServerConfigured = true;
  }
  wifiServer.begin();

  const BaseType_t result = xTaskCreatePinnedToCore(
      WifiLandingPageServerTask, "WifiLandingPageServer", 5000, nullptr, 1,
      &wifiServerTaskHandle, 1);
  if (result != pdPASS) {
    wifiServerTaskHandle = nullptr;
    wifiServer.stop();
    return false;
  }

  return true;
}
