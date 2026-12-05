#include "chiko_wifi_server.h"

#include <Arduino.h>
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
#include <chiko_clock.h>
#include <chiko_joint.h>
#include <chiko_logs.h>
#include <chiko_settings.h>
#include <chiko_wifi.h>

namespace {

WebServer wifiServer(80);
TaskHandle_t wifiServerTaskHandle = nullptr;
TaskHandle_t offsetSaveTaskHandle = nullptr;
bool wifiServerConfigured = false;
WifiRemoteControlHandler remoteControlHandler = nullptr;
WifiCalibrationReadyHandler calibrationReadyHandler = nullptr;
const char LOG_TAG[] = "WIFI_SERVER";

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
<meta name="theme-color" content="#12243a"><title>ChikoBot Remote</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
*{box-sizing:border-box}body{margin:0;min-height:100vh;background:#0b1524;color:#edf4ff}
main{width:min(100%,520px);margin:auto;padding:24px 18px 40px}
a{color:#8ed8ff;text-decoration:none}.back{display:inline-block;margin-bottom:24px}
h1{font-size:clamp(1.8rem,8vw,2.5rem);margin:0 0 8px}
p{color:#aabbd0;line-height:1.5}.pad{display:grid;grid-template-columns:repeat(3,1fr);
gap:12px;width:min(100%,380px);margin:30px auto}
button{min-height:82px;border:1px solid #38516d;border-radius:22px;background:#1a2e47;
color:#fff;font-size:1.05rem;font-weight:700;touch-action:manipulation}
button:active{background:#24618a;transform:scale(.97)}.stop{background:#8c3342}
.empty{visibility:hidden}.status{text-align:center;min-height:24px}
</style></head><body><main>
<a class="back" href="/">&#8592; Home</a><h1>Remote control</h1>
<p>Tap a direction for a gentle pose. Use Stop to return to neutral.</p>
<div class="pad">
<span class="empty"></span><button data-direction="forward">Forward</button><span class="empty"></span>
<button data-direction="left">Left</button><button class="stop" data-direction="stop">Stop</button>
<button data-direction="right">Right</button><span class="empty"></span>
<button data-direction="backward">Back</button><span class="empty"></span>
</div><p id="status" class="status" role="status"></p></main>
<script>
const statusText=document.getElementById("status");
async function move(direction){
  statusText.textContent="Sending command...";
  try{
    const response=await fetch("/api/remote",{method:"POST",
      headers:{"Content-Type":"application/x-www-form-urlencoded"},
      body:new URLSearchParams({direction})});
    if(!response.ok)throw new Error("Command rejected");
    statusText.textContent=direction==="stop"?"Stop command queued":"Command queued: "+direction;
  }catch(error){statusText.textContent="Unable to reach ChikoBot";}
}
document.querySelectorAll("[data-direction]").forEach(button=>{
  button.addEventListener("click",()=>move(button.dataset.direction));
});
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
pattern="[A-Za-z0-9_-]+" autocomplete="off">
<p class="hint">Used as the Wi-Fi access point name, device hostname, and page title.</p>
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
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Remote control</a>");
  page += F("<a class=\"button\" href=\"/calibrate\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<path d=\"M14 6a5 5 0 0 0-6.5 6.5L3 17l4 4 4.5-4.5A5 5 0 0 0 18 10l-3 3-4-4 3-3Z\"");
  page += F(" stroke=\"currentColor\" stroke-width=\"1.8\" stroke-linecap=\"round\" stroke-linejoin=\"round\"/></svg>Calibrate joints</a>");
  page += F("<a class=\"button\" href=\"/settings\"><svg viewBox=\"0 0 24 24\" fill=\"none\" aria-hidden=\"true\">");
  page += F("<circle cx=\"12\" cy=\"12\" r=\"3\" stroke=\"currentColor\" stroke-width=\"1.8\"/>");
  page += F("<path d=\"m19.4 15 .1.1 1.4 1.1-1.4 2.4-1.7-.7a8 8 0 0 1-1.8 1l-.3 1.8h-2.8l-.3-1.8a8 8 0 0 1-1.8-1l-1.7.7-1.4-2.4L7.1 15a8 8 0 0 1 0-2l-1.4-1.1 1.4-2.4 1.7.7a8 8 0 0 1 1.8-1l.3-1.8h2.8l.3 1.8a8 8 0 0 1 1.8 1l1.7-.7 1.4 2.4-1.4 1.1a8 8 0 0 1-.1 2Z\"");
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
  page += F("w.classList.toggle('active',hasSignal&&n<=strength);});");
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

void handleRemoteCommand() {
  const String direction = wifiServer.arg("direction");
  if (direction != "forward" && direction != "backward" &&
      direction != "left" && direction != "right" && direction != "stop") {
    wifiServer.send(400, "application/json", "{\"error\":\"invalid direction\"}");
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

void WifiLandingPageServerTask(void*) {
  // WebServer is synchronous; handlers must stay short to keep the page responsive.
  while (true) {
    wifiServer.handleClient();
    vTaskDelay(pdMS_TO_TICKS(10));
  }
}

}  // namespace

void setWifiRobotControlHandlers(WifiRemoteControlHandler remoteHandler,
                                 WifiCalibrationReadyHandler calibrationHandler) {
  remoteControlHandler = remoteHandler;
  calibrationReadyHandler = calibrationHandler;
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
    wifiServer.on("/calibrate", HTTP_GET, handleCalibrationPage);
    wifiServer.on("/settings", HTTP_GET, handleSettingsPage);
    wifiServer.on("/api/status", HTTP_GET, handleGetDashboardStatus);
    wifiServer.on("/api/time", HTTP_POST, handleClientTimeSync);
    wifiServer.on("/api/remote", HTTP_POST, handleRemoteCommand);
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
