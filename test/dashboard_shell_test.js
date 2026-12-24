const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    const classes = new Set();
    this.classList = {
      add: (name) => classes.add(name),
      remove: (name) => classes.delete(name),
      toggle: (name, force) => force ? classes.add(name) : classes.delete(name),
      contains: (name) => classes.has(name),
    };
    this.handlers = {};
    this.attributes = {};
    this.elements = { password: {}, confirmPassword: {} };
    this.value = "";
    this.textContent = "";
    this.hidden = false;
  }
  set innerHTML(html) {
    this.html = html;
    this.nodes = {};
    for (const match of html.matchAll(/id="([^"]+)"/g)) this.nodes[match[1]] = new Element();
    this.links = ["remote", "face-painter", "actions", "acts", "store", "settings"].map((page) => {
      const link = new Element("a");
      link.dataset.page = page;
      return link;
    });
  }
  querySelector(selector) {
    if (selector === ".chiko-dashboard-strip") return this.strip || (this.strip = new Element());
    if (selector === ".chiko-account-heading")
      return this.heading || (this.heading = new Element());
    if (selector === "#chiko-nav") {
      const nav = this.nodes[selector.slice(1)];
      if (nav) nav.links = this.links;
      return nav;
    }
    return this.nodes[selector.slice(1)];
  }
  querySelectorAll(selector) {
    return selector === "#chiko-nav a" || selector === "a[href]" ? this.links : [];
  }
  appendChild(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  get options() { return this.children; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}

async function main() {
  for (const page of [
    "actions", "acts", "avatar", "calibration", "accelerometer", "face-painter",
    "profile", "remote", "settings", "store",
  ]) {
    const markup = fs.readFileSync(
      path.join(__dirname, "..", "WebServer", "public", `${page}.html`), "utf8");
    const navigationIndex = markup.indexOf('<script src="/site-navigation.js"></script>');
    const layoutIndex = markup.indexOf('<script src="/site-layout.js"></script>');
    const statusIndex = markup.indexOf('<script src="/site-status.js"></script>');
    const cloudIndex = markup.indexOf('<script src="/cloud.js"></script>');
    assert.ok(navigationIndex >= 0 && layoutIndex > navigationIndex &&
      statusIndex > layoutIndex && cloudIndex > statusIndex,
    `${page} loads shared navigation, layout, and status before the dashboard shell`);
  }
  const accelerometerMarkup = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "accelerometer.html"), "utf8");
  const hostingConfig = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "firebase.json"), "utf8"));
  const sharedSiteCss = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site.css"), "utf8");
  assert.match(sharedSiteCss,
    /body main \.floating-controls button\.needs-save\s*\{[^}]*outline:\s*3px solid var\(--warning\)/);
  for (const source of ["/accelerometer{,.html}", "/cloud.js"]) {
    const pageCacheHeader = hostingConfig.hosting.headers.find(
      (rule) => rule.source === source,
    );
    assert.ok(pageCacheHeader, `${source} has an explicit cache policy`);
    assert.equal(pageCacheHeader.headers.find(
      (header) => header.key === "Cache-Control",
    )?.value, "no-cache, no-store, max-age=0, must-revalidate");
  }
  assert.ok(accelerometerMarkup.indexOf('<script src="/icons.js"></script>') <
    accelerometerMarkup.indexOf('<script src="/cloud.js"></script>'));
  assert.match(accelerometerMarkup, /name="accelerometerRangeG"/);
  assert.match(accelerometerMarkup, /name="accelerometerBandwidthCode"/);
  assert.match(accelerometerMarkup, /name="accelerometerTapThreshold"/);
  assert.match(accelerometerMarkup, /id="model"/);
  assert.match(accelerometerMarkup, /id="reported-settings"/);
  assert.match(accelerometerMarkup,
    /<div class="floating-controls">\s*<button id="save" class="primary" data-icon="save" type="submit" form="form" disabled>/);
  assert.match(accelerometerMarkup, /addEventListener\("chiko:robot-state"/);
  assert.match(accelerometerMarkup, /SETTINGS_SYNC_TIMEOUT_MS=45000/);
  assert.match(accelerometerMarkup, /Robot still reports/);
  const settingsFormatter = accelerometerMarkup.match(
    /function describeAccelerometerSettings\(settings\)\{[\s\S]*?\n    \}/,
  );
  assert.ok(settingsFormatter, "accelerometer settings formatter is present");
  const settingsFormatterContext = {
    bandwidthHzByCode: {
      8: "7.81", 9: "15.63", 10: "31.25", 11: "62.5",
      12: "125", 13: "250", 14: "500", 15: "1000",
    },
  };
  vm.runInNewContext(
    `${settingsFormatter[0]}\nthis.describe=describeAccelerometerSettings;`,
    settingsFormatterContext,
  );
  assert.equal(settingsFormatterContext.describe({
    accelerometerRangeG: 4,
    accelerometerBandwidthCode: 10,
    accelerometerTapThreshold: 5,
  }), "±4 g · 31.25 Hz · tap threshold 5");
  const statusRendererStart = accelerometerMarkup.indexOf(
    "function renderSettingsStatus(",
  );
  const statusRendererEnd = accelerometerMarkup.indexOf(
    "\n    function updateFromRobotState", statusRendererStart,
  );
  assert.ok(statusRendererStart >= 0 && statusRendererEnd > statusRendererStart,
    "accelerometer status renderer is present");
  const statusRendererContext = {
    isAdmin: true,
    supported: true,
    settingsSaved: true,
    settingsSyncTimedOut: false,
    settingsSyncTimeout: null,
    settingsSyncDeadline: Date.now() - 1,
    configuredSettings: {
      accelerometerRangeG: 4,
      accelerometerBandwidthCode: 10,
      accelerometerTapThreshold: 5,
    },
    latestRobotState: null,
    statusText: {textContent: ""},
    window: {ChikoRobotState: {
      reportedAccelerometerSettings: (state) => state?.settings || null,
    }},
    describeAccelerometerSettings: settingsFormatterContext.describe,
    clearTimeout() {},
  };
  vm.runInNewContext(
    `${accelerometerMarkup.slice(statusRendererStart, statusRendererEnd)}\n` +
      "this.render=renderSettingsStatus;",
    statusRendererContext,
  );
  statusRendererContext.render("pending", {settings: {
    accelerometerRangeG: 2,
    accelerometerBandwidthCode: 12,
    accelerometerTapThreshold: 2,
  }});
  assert.equal(statusRendererContext.statusText.textContent,
    "Robot still reports ±2 g · 125 Hz · tap threshold 2; saved settings are ±4 g · 31.25 Hz · tap threshold 5. Check USB serial for a rejected configuration message.");
  const pageHandlers = {};
  const pageValues = {};
  const formElement = {
    elements: {
      accelerometerRangeG: {value: "4"},
      accelerometerBandwidthCode: {value: "10"},
      accelerometerTapThreshold: {value: "5"},
    },
    addEventListener(type, handler) { pageHandlers[type] = handler; },
  };
  const pageStatus = {textContent: ""};
  const pageSaveClasses = new Set();
  const pageSaveButton = {
    disabled: false,
    attributes: {},
    classList: {
      toggle(name, force) {
        if (force) pageSaveClasses.add(name);
        else pageSaveClasses.delete(name);
      },
      contains(name) { return pageSaveClasses.has(name); },
    },
    setAttribute(name, value) { this.attributes[name] = value; },
  };
  const pageDocument = {
    getElementById(id) {
      if (id === "form") return formElement;
      if (id === "status") return pageStatus;
      if (id === "save") return pageSaveButton;
      return pageValues[id] || (pageValues[id] = {textContent: ""});
    },
  };
  const pageWindow = {
    addEventListener() {},
    ChikoIcons: {
      set(button, icon, label) {
        button.icon = icon;
        button.setAttribute("aria-label", label);
        button.title = label;
      },
    },
    ChikoRobotState: {
      reportedAccelerometerSettings(state) {
        return state?.settings || null;
      },
      accelerometerSettingsSyncStatus(settings, state) {
        return state?.settings &&
          ["accelerometerRangeG", "accelerometerBandwidthCode",
            "accelerometerTapThreshold"].every((field) =>
            state.settings[field] === settings[field])
          ? "synchronized" : "pending";
      },
    },
  };
  const scheduledTimers = new Map();
  let nextTimerId = 1;
  class TestFormData {}
  class TestURLSearchParams {}
  const accelerometerPageContext = {
    document: pageDocument,
    window: pageWindow,
    FormData: TestFormData,
    URLSearchParams: TestURLSearchParams,
    fetch: async (_url, options) => ({
      ok: true,
      json: async () => options?.method === "POST" ? {
        settingsSync: "pending",
      } : {
        isAdmin: true,
        supported: true,
        settingsSync: "pending",
        accelerometerRangeG: 2,
        accelerometerBandwidthCode: 12,
        accelerometerTapThreshold: 2,
      },
    }),
    setTimeout(callback, delay) {
      const timerId = nextTimerId++;
      scheduledTimers.set(timerId, {callback, delay});
      return timerId;
    },
    clearTimeout(timerId) { scheduledTimers.delete(timerId); },
  };
  const inlineScripts = [...accelerometerMarkup.matchAll(
    /<script>([\s\S]*?)<\/script>/g,
  )];
  vm.runInNewContext(inlineScripts[inlineScripts.length - 1][1],
    accelerometerPageContext);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(pageSaveButton.classList.contains("needs-save"), false,
    "the Save button is not highlighted when the loaded settings are unchanged");
  formElement.elements.accelerometerRangeG.value = "4";
  pageHandlers.change();
  assert.equal(pageSaveButton.classList.contains("needs-save"), true,
    "changing a setting highlights the Save button");
  assert.equal(pageSaveButton.attributes["aria-label"],
    "Save accelerometer settings (unsaved changes)");
  formElement.elements.accelerometerRangeG.value = "2";
  pageHandlers.change();
  assert.equal(pageSaveButton.classList.contains("needs-save"), false,
    "restoring the loaded values clears the unsaved highlight");
  formElement.elements.accelerometerRangeG.value = "4";
  formElement.elements.accelerometerBandwidthCode.value = "10";
  formElement.elements.accelerometerTapThreshold.value = "5";
  pageHandlers.change();
  await pageHandlers.submit({preventDefault() {}});
  assert.equal(pageSaveButton.classList.contains("needs-save"), false,
    "saving the current values clears the unsaved highlight");
  assert.equal(pageStatus.textContent,
    "Settings saved. Waiting for the robot to report the applied sensor settings…");
  const syncTimer = Array.from(scheduledTimers.values()).find(
    (timer) => timer.delay === 45000,
  );
  assert.ok(syncTimer, "a 45-second confirmation timeout is scheduled");
  syncTimer.callback();
  assert.equal(pageStatus.textContent,
    "The robot has not confirmed the saved accelerometer settings. Check its connection and USB serial for a rejected configuration message.");
  assert.doesNotMatch(accelerometerMarkup, /monitorSync|setTimeout\(resolve,2000\)/);
  assert.match(accelerometerMarkup, /Lower thresholds detect gentler taps/);
  assert.match(accelerometerMarkup, /option value="1">1 — most sensitive/);
  assert.match(accelerometerMarkup, /option value="31">31 — least sensitive/);
  for (const page of ["buy-robot", "shop-admin", "store", "super-admin"]) {
    const markup = fs.readFileSync(
      path.join(__dirname, "..", "WebServer", "public", `${page}.html`), "utf8");
    const navigationIndex = markup.indexOf('<script src="/site-navigation.js"></script>');
    const layoutIndex = markup.indexOf('<script src="/site-layout.js"></script>');
    const statusIndex = markup.indexOf('<script src="/site-status.js"></script>');
    const controllerIndex = Math.max(
      markup.indexOf('<script src="/site-account-menu.js"></script>'),
      markup.indexOf('<script src="/cloud.js"></script>'));
    assert.ok(navigationIndex >= 0 && layoutIndex > navigationIndex &&
      statusIndex > layoutIndex && controllerIndex > statusIndex,
    `${page} loads shared navigation, layout, and status before its controller`);
  }
  for (const page of ["profile", "avatar"]) {
    const markup = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", `${page}.html`), "utf8");
    const iconsIndex = markup.indexOf('<script src="/icons.js"></script>');
    const statusIndex = markup.indexOf('<script src="/site-status.js"></script>');
    const cloudIndex = markup.indexOf('<script src="/cloud.js"></script>');
    assert.ok(iconsIndex >= 0 && statusIndex > iconsIndex && cloudIndex > statusIndex);
  }
  const profileMarkup = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "profile.html"), "utf8");
  assert.match(profileMarkup, /class="profile-name-field"[\s\S]*id="profile-screen-name"/);
  assert.match(profileMarkup, /class="avatar-edit-overlay" href="\/avatar"/);
  assert.doesNotMatch(profileMarkup, /Create or edit avatar/);
  const storeMarkup = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "store.html"), "utf8");
  assert.match(storeMarkup, /id="publish-items"/);
  assert.doesNotMatch(storeMarkup, /Your public name|public-screen-name/);
  assert.doesNotMatch(storeMarkup, /id="handle-form"|id="publish-type"/);
  const playgroundMarkup = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "remote.html"), "utf8");
  const cloudMarkup = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
  const statusLibrary = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-status.js"), "utf8");
  const layoutLibrary = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-layout.js"), "utf8");
  const navigationLibrary = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-navigation.js"), "utf8");
  assert.match(cloudMarkup, /id="chiko-shop-admin-link" href="\/shop-admin\.html"[^>]*hidden/);
  assert.match(cloudMarkup,
    /id="chiko-superuser-link" href="\/super-admin\.html"[^>]*hidden/);
  assert.match(playgroundMarkup, /viewport-fit=cover/);
  assert.match(playgroundMarkup, /env\(safe-area-inset-top\)/);
  assert.match(playgroundMarkup, /min-height:100dvh/);
  assert.match(playgroundMarkup, /@media\(max-width:700px\)[\s\S]*font-size:16px/);
  assert.match(playgroundMarkup, /Runs \(Action Loop only\)/);
  assert.match(playgroundMarkup, /runCount\.disabled=!editable\|\|actSelected/);
  assert.match(playgroundMarkup, /if\(actSelected\)runCount\.value="1"/);
  assert.match(playgroundMarkup, /Schedule up to 8 alarms using the robot's local time\./);
  const faceLoaderStart = playgroundMarkup.indexOf("async function loadPlaygroundFaces(){");
  const faceLoaderEnd = playgroundMarkup.indexOf("\nasync function sendPlaygroundFace", faceLoaderStart);
  assert.ok(faceLoaderStart >= 0 && faceLoaderEnd > faceLoaderStart,
    "Playground face loader is present");
  const makeFaceNode = () => ({
    children: [], dataset: {},
    append(...children) { this.children.push(...children); },
    appendChild(child) { this.children.push(child); },
    setAttribute() {},
  });
  const faceList = {
    children: [],
    textContent: "Loading faces...",
    replaceChildren() { this.children = []; this.textContent = ""; },
    appendChild(child) { this.children.push(child); },
    querySelector() { return null; },
  };
  const faceStatus = {textContent: ""};
  const faceLoaderContext = {
    document: {
      activeElement: {},
      getElementById: (id) => id === "playgroundFaces" ? faceList : faceStatus,
      createElement: makeFaceNode,
      createTextNode: (text) => ({textContent: text}),
    },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        faces: [{slot: 0, name: "Smile", synced: true}],
        lastSeen: Date.now(), runningFaceIndex: -1, pendingFaceIndex: -1,
      }),
    }),
    window: {
      ChikoRobotState: {isFresh: () => true},
      ChikoIcons: {setContentIcon() {}, svg: () => "<svg></svg>"},
    },
    faceRefreshSequence: 0,
    faceStatusFresh: false,
    faceStatusChecked: false,
    faceStatusLastSeen: 0,
    faceSyncAvailable: false,
    pendingFaceCommand: null,
    playgroundFaces: [],
    runningFaceIndex: -1,
    pendingFaceIndex: -1,
    facePlayback: {observe() {}, message: ""},
    makeActionIconButton: makeFaceNode,
    updatePlaygroundFaceButtons() {},
    Date,
  };
  vm.runInNewContext(playgroundMarkup.slice(faceLoaderStart, faceLoaderEnd), faceLoaderContext);
  await faceLoaderContext.loadPlaygroundFaces();
  assert.equal(faceList.children.length, 1);
  assert.equal(faceList.textContent, "");
  const availabilityHelper = playgroundMarkup.match(
    /function updateGestureRobotAvailability\(\)\{[\s\S]*?\n\}/,
  );
  assert.ok(availabilityHelper, "Playground robot availability helper is present");
  let availabilityRenders = 0;
  const availabilityContext = {
    gestureData: {online: false},
    gestureRobotState: {lastSeen: Date.now()},
    window: {ChikoRobotState: {isFresh: (state) =>
      Number(state?.lastSeen) > Date.now() - 45000}},
    renderGestureAssignments() { availabilityRenders++; },
  };
  vm.runInNewContext(`${availabilityHelper[0]}\nthis.update=updateGestureRobotAvailability;`,
    availabilityContext);
  availabilityContext.update();
  assert.equal(availabilityContext.gestureData.online, true);
  assert.equal(availabilityRenders, 1);
  availabilityContext.gestureRobotState.lastSeen = Date.now() - 60000;
  availabilityContext.update();
  assert.equal(availabilityContext.gestureData.online, false);
  assert.equal(availabilityRenders, 2);
  assert.match(playgroundMarkup, /id="playgroundAlarmForm"/);
  assert.match(playgroundMarkup, /Schedule up to 8 alarms/);
  assert.match(playgroundMarkup, /id="alarmSyncStatus"/);
  assert.match(playgroundMarkup, /days:alarmWeekdays/);
  assert.match(playgroundMarkup, /makeAlarmControl\("input",alarm\.name\|\|"Alarm "\+\(index\+1\),"name"\)/);
  assert.match(playgroundMarkup, /getCurrentRobotAlarmTime/);
  assert.match(playgroundMarkup, /getAlarmDaysSummary/);
  assert.match(playgroundMarkup, /edit\.dataset\.intent="positive"/);
  assert.match(playgroundMarkup, /edit\.dataset\.action="edit"/);
  assert.match(playgroundMarkup, /window\.ChikoIcons\.set\(remove,"delete"/);
  assert.match(playgroundMarkup, /className="alarm-entry-save"/);
  assert.match(playgroundMarkup, /actionsWrap\.append\(edit,save,remove\)/);
  assert.match(playgroundMarkup, /classList\.toggle\("is-dirty",changed\)/);
  assert.match(playgroundMarkup, /save\.disabled=!editable\|\|!changed/);
  assert.match(playgroundMarkup, /\.alarm-entry-save:not\(:disabled\):hover[^}]*transform:translateY\(-2px\) scale\(1\.06\)/);
  assert.match(playgroundMarkup, /\.alarm-entry-save:disabled,.alarm-save-empty:disabled\{[^}]*color:var\(--muted\);[^}]*opacity:\.58/);
  assert.match(playgroundMarkup, /rows\.length===0&&structureChanged/);
  assert.doesNotMatch(playgroundMarkup, /id="savePlaygroundAlarm"/);
  assert.match(playgroundMarkup, /aria-controls/);
  assert.match(playgroundMarkup, /grid-template-rows:0fr/);
  assert.match(playgroundMarkup, /\.alarm-entry-editor[^}]*transition:none/);
  const alarmTimeHelper = playgroundMarkup.match(
    /function getCurrentRobotAlarmTime\(\)\{[\s\S]*?\n\}/,
  );
  assert.ok(alarmTimeHelper, "alarm time helper exists");
  class FixedDate extends Date {
    static now() { return Date.UTC(2024, 0, 1, 23, 30); }
  }
  const alarmClockContext = {
    Date: FixedDate,
    playgroundAlarmConfig: {timezoneOffsetMinutes: 120, daylightOffsetMinutes: 60},
  };
  vm.runInNewContext(`${alarmTimeHelper[0]}\nthis.alarmTime=getCurrentRobotAlarmTime();`,
    alarmClockContext);
  assert.equal(alarmClockContext.alarmTime, "02:30");
  const alarmDaysHelper = playgroundMarkup.match(
    /function getAlarmDaysSummary\(mask\)\{[\s\S]*?\n\}/,
  );
  assert.ok(alarmDaysHelper, "alarm repeat-day summary helper exists");
  const daySummaryContext = {
    alarmDays: [
      ["Monday", "Mon", 2], ["Tuesday", "Tue", 4], ["Wednesday", "Wed", 8],
      ["Thursday", "Thu", 16], ["Friday", "Fri", 32], ["Saturday", "Sat", 64],
      ["Sunday", "Sun", 1],
    ],
    alarmWeekdays: 62,
    alarmWeekends: 65,
  };
  vm.runInNewContext(`${alarmDaysHelper[0]}\nthis.summaries=[62,65,127,42].map(getAlarmDaysSummary);`,
    daySummaryContext);
  assert.deepEqual(Array.from(daySummaryContext.summaries),
    ["Weekdays", "Weekends", "Every day", "Mon · Wed · Fri"]);
  assert.match(playgroundMarkup, /addEventListener\("chiko:robot-state"/);
  assert.match(playgroundMarkup, /chiko:robot-state-error/);
  assert.match(playgroundMarkup, /window\.ChikoAlarmSync\.statusFromState/);
  assert.match(playgroundMarkup, /window\.ChikoRobotState\.isFresh/);
  assert.match(cloudMarkup,
    /window\.ChikoRobotState\s*=\s*\{\s*isFresh:\s*hasFreshRobotState,\s*reportedAccelerometerSettings,\s*accelerometerSettingsSyncStatus\s*,/);
  assert.match(playgroundMarkup, /Robot status is offline or stale/);
  assert.match(cloudMarkup, /age\s*>=\s*-45000\s*&&\s*age\s*<\s*45000/);
  const controlsPosition = playgroundMarkup.indexOf('<div class="playground-control-column">');
  const gesturePosition = playgroundMarkup.indexOf('<section class="custom gesture-card"');
  const alarmPosition = playgroundMarkup.indexOf('<section class="custom alarm-card"');
  const libraryPosition = playgroundMarkup.indexOf('<div class="playground-library">');
  assert.ok(controlsPosition < gesturePosition && gesturePosition < alarmPosition &&
    alarmPosition < libraryPosition,
  "small-screen section order is Controls, Double-tap, Alarm, then libraries");
  assert.match(playgroundMarkup,
    /grid-template-areas:"controls" "gesture" "alarm" "library"/);
  assert.match(playgroundMarkup,
    /grid-template-areas:"controls gesture" "library alarm"/);
  assert.match(playgroundMarkup, /Choose what happens when you double-tap each side/);
  assert.doesNotMatch(playgroundMarkup, /<details class="custom gesture-card"/);
  const libraryDetails = playgroundMarkup.match(/<details class="custom library-card"[^>]*>/g) || [];
  assert.equal(libraryDetails.length, 3);
  assert.ok(libraryDetails.every((details) => !/\bopen\b/.test(details)),
    "Actions, Acts, and Faces libraries start collapsed");
  const refs = new Map();
  const databaseReads = [];
  const state = {
    robotName: "Ada", lastSeen: Date.now(), jointsEnabled: true,
    wifiConnected: true, rssi: -50, batteryAvailable: true,
    batteryVoltage: 4.1, charging: true, firmwareVersion: "abc-dirty",
    hardware: {
      chipModel: "ESP32-D0WD-V3", chipRevision: 3, chipCores: 2,
      cpuMHz: 240, flashBytes: 8388608, sdkVersion: "5.5.0",
    },
    accelerometer: {
      model: "BMA250", chipId: 3, working: true,
      xG: 0.02, yG: -0.01, zG: 0.99, magnitudeG: 0.99,
    },
    servoIdleVersion: 1, collectionsVersion: 1, alarmVersion: 2,
    accelerometerSettingsVersion: 1,
  };
  const values = {
    "users/user/robotIds": { first: true, second: true, revoked: true, pending: true },
    "users/user": {shopAdmin: true, superUser: true},
    "users/user/profile": {screenName: "Ada Maker"},
    "users/user/profile/screenName": "Ada Maker",
    "robots/first/state": state,
    "robots/first/ownerUid": "user",
    "robots/second/ownerUid": "user",
    "robots/first/state/robotName": "Ada",
    "robots/second/state/robotName": null,
  };
  let command;
  let delayNextConfig = false, releaseConfig, uniqueCommands = false, sequence = 0;
  const queuedCommands = [], queuedPayloads = [], updateBatches = [];
  class Ref {
    constructor(name) { this.name = name; }
    child(name) { return new Ref(`${this.name}/${name}`); }
    once() {
      databaseReads.push(this.name);
      if (this.name === "robots/first/config" && delayNextConfig) {
        delayNextConfig = false;
        return new Promise((resolve) => {
          releaseConfig = () => resolve({ val: () => structuredClone(values[this.name]) });
        });
      }
      if (this.name === "robots/revoked/ownerUid") {
        return Promise.reject(Object.assign(new Error("denied"), {code: "PERMISSION_DENIED"}));
      }
      return Promise.resolve({ val: () => this.name.endsWith("/config") && values[this.name]
        ? structuredClone(values[this.name]) : values[this.name] });
    }
    on(event, callback, fail) {
      refs.set(this.name, { callback, fail });
      if (!this.name.includes("/results/")) callback({ val: () => values[this.name] });
      return callback;
    }
    off() { refs.delete(this.name); }
    push() {
      const key = uniqueCommands ? `ordered${++sequence}` : "command1";
      const ref = this.child(key); ref.key = key; return ref;
    }
    async set(value) {
      command = value;
      values[this.name] = structuredClone(value);
      if (this.name.endsWith("/config/settings")) values[this.name] = structuredClone(value);
      if (uniqueCommands && this.name.includes("/commands/")) {
        queuedCommands.push(value.type);
        queuedPayloads.push(value);
      }
    }
    async update(patch) {
      updateBatches.push({path: this.name, patch: structuredClone(patch)});
      for (const [path, value] of Object.entries(patch))
        values[`${this.name}/${path}`] = structuredClone(value);
    }
    async transaction(update) {
      const current = values[this.name] ?? null;
      const next = update(current);
      if (next === undefined) return {committed: false, snapshot: {val: () => current}};
      values[this.name] = next;
      return {committed: true, snapshot: {val: () => structuredClone(next)}};
    }
    async remove() {}
  }
  const gate = new Element();
  const bar = new Element();
  const firstStatus = new Element("p"), secondStatus = new Element("p");
  for (const status of [firstStatus, secondStatus]) {
    status.nodeType = 1;
    status.closest = () => status;
  }
  let statusObserver, messageObserver;
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      if (!statusObserver) statusObserver = this;
      else messageObserver = this;
    }
    observe() {}
  }
  let resizeObserver;
  class ResizeObserver {
    constructor(callback) { this.callback = callback; resizeObserver = this; }
    observe() {}
  }
  const documentStyle = {};
  const created = [gate, new Element(), bar];
  const document = {
    createElement: () => created.shift() || new Element("option"),
    head: { appendChild() {} },
    body: { prepend() {}, insertBefore() {}, classList: { add() {}, remove() {}, toggle() {} } },
    documentElement: {style: {setProperty: (name, value) => { documentStyle[name] = value; }}},
    querySelector: () => new Element("main"),
    querySelectorAll: (selector) => selector === ".chiko-nav"
      ? [] : [firstStatus, secondStatus],
  };
  const auth = {
    onAuthStateChanged(callback) { this.change = callback; },
    async signOut() {},
  };
  const firebase = {
    apps: [{}], auth: () => auth,
    database: () => ({ ref: (name) => new Ref(name) }),
  };
  const storage = {};
  const windowHandlers = {};
  let latestRobotStateEvent = null;
  let animationFrame;
  const window = {
    fetch: async () => {},
    location: { pathname: "/remote", href: "http://localhost/remote" },
    localStorage: { getItem: (key) => storage[key], setItem: (key, value) => { storage[key] = value; } },
    addEventListener: (type, handler) => {
      windowHandlers[type] = handler;
    },
    dispatchEvent: (event) => {
      if (event.type === "chiko:robot-state") latestRobotStateEvent = event.detail;
      if (windowHandlers[event.type]) {
        windowHandlers[event.type](event);
      }
      return true;
    },
    CustomEvent: class {
      constructor(type, options) { this.type = type; this.detail = options.detail; }
    },
    requestAnimationFrame: (callback) => { animationFrame = callback; },
    ChikoIcons: {
      apply() {},
      svg: (icon) => `<svg data-icon="${icon}"></svg>`,
      battery: (level, charging) => `<svg data-level="${level}" data-charging="${charging}"></svg>`,
      set: (element, icon, label) => {
        element.icon = icon;
        element.setAttribute("aria-label", label);
        element.title = label;
      },
    },
    ChikoFaceCodec: {
      fromBase64: (value) => value,
      toBase64: (value) => value,
      decode() {},
    },
    firebase,
  };
  const context = {
    window, document, firebase, URL, URLSearchParams, Response, FormData,
    setTimeout, clearTimeout, setInterval() {}, MutationObserver, ResizeObserver,
    TextEncoder, btoa, console,
  };
  vm.runInNewContext(navigationLibrary, context);
  vm.runInNewContext(layoutLibrary, context);
  vm.runInNewContext(statusLibrary, context);
  vm.runInNewContext(cloudMarkup, context);
  assert.equal(window.ChikoRobotState.isFresh({lastSeen: Date.now()}), true);
  assert.equal(window.ChikoRobotState.isFresh({lastSeen: Date.now() - 60000}), false);
  assert.match(gate.html, /<form id="chiko-login" hidden aria-labelledby="chiko-login-intro">/);
  const loginMarkup = gate.html.match(/<form id="chiko-login"[\s\S]*?<\/form>/)[0];
  assert.doesNotMatch(loginMarkup, /Chikobot Cloud|Robot credentials are managed separately/);
  assert.doesNotMatch(loginMarkup, /Google/i);
  assert.match(gate.html, /<div id="chiko-loading">/);
  assert.doesNotMatch(bar.html, /chiko-account-email/);
  assert.match(bar.html, /id="chiko-user-menu-button"[^>]*aria-label="User menu"/);
  const userButtonMarkup = bar.html.match(/<button id="chiko-user-menu-button"[\s\S]*?<\/button>/)[0];
  assert.doesNotMatch(userButtonMarkup, />\s*User\s*</);
  assert.match(bar.html, /href="\/profile" role="menuitem">Modify profile/);
  assert.match(bar.html, /<button id="chiko-add-robot" role="menuitem" type="button">Add robot<\/button>/);
  assert.doesNotMatch(bar.html, /id="chiko-add-robot"[^>]*data-icon/);
  assert.match(bar.html, /id="chiko-sign-out" role="menuitem" type="button">Log out/);
  await auth.change({
    uid: "user", email: "test@example.com",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  const userMenuButton = bar.querySelector("#chiko-user-menu-button");
  const userMenu = bar.querySelector("#chiko-user-menu");
  assert.equal(bar.querySelector("#chiko-shop-admin-link").hidden, false);
  assert.equal(bar.querySelector("#chiko-superuser-link").hidden, false);
  assert.equal(bar.querySelector("#chiko-battery").hidden, false);
  assert.equal(bar.querySelector("#chiko-wifi").hidden, false);
  assert.equal(bar.querySelector("#chiko-joints").hidden, false);
  assert.equal(userMenu.hidden, true);
  userMenuButton.handlers.click();
  assert.equal(userMenu.hidden, false);
  assert.equal(userMenuButton.attributes["aria-expanded"], "true");
  userMenuButton.handlers.click();
  assert.equal(userMenu.hidden, true);
  assert.equal(latestRobotStateEvent, state);
  const updatedRobotState = {...state, lastSeen: Date.now()};
  refs.get("robots/first/state").callback({val: () => updatedRobotState});
  assert.equal(latestRobotStateEvent, updatedRobotState);
  const storeItems = await window.fetch("/api/store/items");
  assert.equal(storeItems.status, 200);
  assert.deepEqual((await storeItems.json()).items, []);
  values["publicStore/items/actions"] = {
    legacy: {name: "Legacy listing", authorUid: "author", authorHandle: "oldhandle",
      createdAt: 1, content: {item: {name: "Legacy"}}},
  };
  values["publicStore/profiles"] = {author: {screenName: "Current Screen Name"}};
  const updatedStoreItems = await window.fetch("/api/store/items");
  assert.equal((await updatedStoreItems.json()).items[0].authorHandle, "Current Screen Name");
  delete values["publicStore/items/actions"];
  delete values["publicStore/profiles"];
  const storeProfile = await window.fetch("/api/store/profile");
  assert.deepEqual(await storeProfile.json(), {screenName: "Ada Maker"});

  const select = bar.querySelector("#chiko-robot-select");
  const strip = bar.querySelector(".chiko-dashboard-strip");
  strip.offsetHeight = 180;
  let stripTop = 100;
  strip.getBoundingClientRect = () => ({ top: stripTop });
  resizeObserver.callback([{target: strip}]);
  animationFrame();
  assert.equal(documentStyle["--chiko-strip-height"], "180px");
  assert.equal(strip.classList.contains("is-docked"), false);
  stripTop = 0;
  windowHandlers.scroll();
  animationFrame();
  assert.equal(strip.classList.contains("is-docked"), true);
  stripTop = 25;
  windowHandlers.scroll();
  animationFrame();
  assert.equal(strip.classList.contains("is-docked"), false);
  assert.match(bar.html, /<section id="chiko-robot-status"[^>]*>\s*<div id="chiko-robot-select-wrapper"[\s\S]*?<span id="chiko-online"[\s\S]*?<select id="chiko-robot-select"/);
  const message = bar.querySelector("#chiko-status-message");
  firstStatus.textContent = "Saving settings...";
  statusObserver.callback([{target: firstStatus}]);
  assert.equal(message.textContent, "Saving settings...");
  messageObserver.callback();
  assert.equal(message.classList.contains("chiko-status-appearing"), true);
  assert.equal(strip.classList.contains("chiko-status-pulse"), true);
  message.classList.remove("chiko-status-appearing");
  strip.classList.remove("chiko-status-pulse");
  messageObserver.callback();
  assert.equal(strip.classList.contains("chiko-status-pulse"), false);
  secondStatus.textContent = "Command failed.";
  statusObserver.callback([{target: secondStatus}]);
  messageObserver.callback();
  assert.equal(strip.classList.contains("chiko-status-pulse"), true);
  statusObserver.callback([{target: firstStatus}]);
  assert.equal(message.textContent, "Command failed.");
  firstStatus.textContent = "";
  statusObserver.callback([{target: firstStatus}]);
  assert.equal(message.textContent, "Command failed.");
  secondStatus.textContent = "";
  statusObserver.callback([{target: secondStatus}]);
  assert.equal(message.textContent, "");
  messageObserver.callback();
  assert.equal(strip.classList.contains("chiko-status-pulse"), false);
  assert.equal(firstStatus.attributes["aria-live"], "off");
  assert.doesNotMatch(bar.html, /id="chiko-version"/);
  assert.deepEqual(select.options.map((option) => option.textContent), ["Ada", "Robot 2 (name unavailable)"]);
  refs.get("robots/second/state/robotName").fail(new Error("denied"));
  assert.equal(select.options[1].textContent, "Robot 2 (name could not be loaded)");
  assert.equal((await (await window.fetch("/api/settings")).json()).firmwareVersion, "abc-dirty");
  const initialSettings = await (await window.fetch("/api/settings")).json();
  assert.equal(initialSettings.robotName, "Ada");
  assert.equal(Object.hasOwn(initialSettings, "hardware"), false);
  assert.equal(Object.hasOwn(initialSettings, "accelerometer"), false);
  assert.equal(initialSettings.servoIdleSeconds, 30);
  assert.equal(initialSettings.powerButtonOffHoldSeconds, 3);
  assert.equal(initialSettings.powerButtonOnHoldSeconds, 1);
  assert.equal(initialSettings.statusLedEnabled, true);
  assert.equal(initialSettings.statusLedBrightnessPercent, 70);
  assert.equal(initialSettings.statusLedActivityEnabled, true);
  assert.equal(initialSettings.accelerometerRangeG, 2);
  assert.equal(initialSettings.accelerometerBandwidthCode, 12);
  assert.equal(initialSettings.accelerometerTapThreshold, 2);
  assert.equal(initialSettings.settingsSync, "pending");
  let accelerometerResponse = await window.fetch("/api/accelerometer");
  assert.equal(accelerometerResponse.status, 200);
  const initialAccelerometer = await accelerometerResponse.json();
  assert.equal(initialAccelerometer.supported, true);
  assert.equal(initialAccelerometer.accelerometerRangeG, 2);
  assert.deepEqual(initialAccelerometer.diagnostics, state.accelerometer);
  state.settings = {
    accelerometerRangeG: 2,
    accelerometerBandwidthCode: 12,
    accelerometerTapThreshold: 2,
    batteryMinVoltage: 9.9,
  };
  accelerometerResponse = await window.fetch("/api/accelerometer");
  assert.equal((await accelerometerResponse.json()).settingsSync, "synchronized",
    "unrelated pending robot settings do not block accelerometer sync");
  state.settings.accelerometerBandwidthCode = 10;
  accelerometerResponse = await window.fetch("/api/accelerometer");
  assert.equal((await accelerometerResponse.json()).settingsSync, "pending",
    "accelerometer setting differences remain pending");
  state.settings.accelerometerBandwidthCode = 12;
  const settingsWithTuning = state.settings;
  state.settings = {batteryMinVoltage: 9.9};
  state.accelerometer.rangeG = 2;
  state.accelerometer.bandwidthCode = 12;
  state.accelerometer.tapThreshold = 2;
  accelerometerResponse = await window.fetch("/api/accelerometer");
  assert.equal((await accelerometerResponse.json()).settingsSync, "synchronized",
    "accelerometer telemetry confirms settings when state.settings omits them");
  state.accelerometer.bandwidthCode = 10;
  accelerometerResponse = await window.fetch("/api/accelerometer");
  assert.equal((await accelerometerResponse.json()).settingsSync, "pending",
    "accelerometer telemetry differences remain pending");
  state.settings = settingsWithTuning;
  state.accelerometer.bandwidthCode = 12;
  const accelerometerForm = new URLSearchParams({
    accelerometerRangeG: "4", accelerometerBandwidthCode: "10",
    accelerometerTapThreshold: "5",
  });
  accelerometerResponse = await window.fetch("/api/accelerometer", {
    method: "POST", body: accelerometerForm,
  });
  assert.equal(accelerometerResponse.status, 200);
  assert.equal(values["robots/first/config/settings"].accelerometerRangeG, 4);
  assert.equal(values["robots/first/config/settings"].accelerometerBandwidthCode, 10);
  assert.equal(values["robots/first/config/settings"].accelerometerTapThreshold, 5);
  values["robots/first/config"] = {
    settings: structuredClone(values["robots/first/config/settings"]),
  };
  accelerometerForm.set("accelerometerTapThreshold", "32");
  accelerometerResponse = await window.fetch("/api/accelerometer", {
    method: "POST", body: accelerometerForm,
  });
  assert.equal(accelerometerResponse.status, 400);
  accelerometerForm.set("accelerometerTapThreshold", "5");
  values["robots/first/ownerUid"] = "robot-owner";
  values["robots/first/members/user"] = {role: "member"};
  accelerometerResponse = await window.fetch("/api/accelerometer", {
    method: "POST", body: accelerometerForm,
  });
  assert.equal(accelerometerResponse.status, 403);
  values["robots/first/ownerUid"] = "user";
  delete values["robots/first/members/user"];
  state.accelerometerSettingsVersion = 0;
  accelerometerResponse = await window.fetch("/api/accelerometer", {
    method: "POST", body: accelerometerForm,
  });
  assert.equal(accelerometerResponse.status, 409);
  state.accelerometerSettingsVersion = 1;
  const settingsForm = new URLSearchParams({
    robotName: "Ada 2", servoIdleSeconds: "60", timezoneOffsetMinutes: "0",
    daylightOffsetMinutes: "0", batteryMinVoltage: "3.3",
    maxJointSpeedDegreesPerSecond: "300", leftFootMaxAngle: "90",
    rightFootMaxAngle: "90", leftLegMaxAngle: "90", rightLegMaxAngle: "90",
    powerButtonStopEnabled: "1", powerButtonSleepEnabled: "1",
    powerButtonOffHoldSeconds: "3", powerButtonOnHoldSeconds: "1",
    statusLedEnabled: "0", statusLedBrightnessPercent: "45",
    statusLedActivityEnabled: "0",
  });
  let settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 200);
  const savedSettings = values["robots/first/config/settings"];
  assert.equal(savedSettings.robotName, "Ada 2");
  assert.equal(savedSettings.servoIdleSeconds, 60);
  assert.equal(savedSettings.powerButtonOffHoldSeconds, 3);
  assert.equal(savedSettings.powerButtonOnHoldSeconds, 1);
  assert.equal(savedSettings.statusLedEnabled, false);
  assert.equal(savedSettings.statusLedBrightnessPercent, 45);
  assert.equal(savedSettings.statusLedActivityEnabled, false);
  assert.equal(savedSettings.accelerometerRangeG, 4);
  assert.equal(savedSettings.accelerometerBandwidthCode, 10);
  assert.equal(savedSettings.accelerometerTapThreshold, 5);
  assert.equal(command.type, "syncConfig");
  assert.equal((await (await window.fetch("/api/settings")).json()).settingsSync,
    "pending");
  values["robots/first/config"] = {settings: structuredClone(savedSettings)};
  state.settings = structuredClone(savedSettings);
  state.robotName = savedSettings.robotName;
  state.statusLedVersion = 1;
  values["robots/first/config"].actions = [{name: "Wave"}];
  values["robots/first/config"].acts = [{name: "Dance"}];
  let alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal(alarmResponse.status, 200);
  const alarmConfig = await alarmResponse.json();
  assert.equal(alarmConfig.alarmSupported, true);
  assert.equal(alarmConfig.alarmSyncStatus, "synchronized");
  assert.deepEqual(alarmConfig.alarms, []);
  assert.equal(alarmConfig.timezoneOffsetMinutes, 0);
  assert.equal(alarmConfig.daylightOffsetMinutes, 0);
  const noAlarmStateSettings = {
    ...structuredClone(savedSettings),
    alarmEnabled: false, alarmTime: "07:00", alarmType: "action",
    alarmTarget: "", alarmRunCount: 1,
  };
  delete noAlarmStateSettings.alarms;
  const noAlarmConfigSettings = structuredClone(savedSettings);
  delete noAlarmConfigSettings.alarms;
  delete noAlarmConfigSettings.alarmEnabled;
  delete noAlarmConfigSettings.alarmTime;
  delete noAlarmConfigSettings.alarmType;
  delete noAlarmConfigSettings.alarmTarget;
  delete noAlarmConfigSettings.alarmRunCount;
  state.settings = noAlarmStateSettings;
  values["robots/first/config"].settings = noAlarmConfigSettings;
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "synchronized");
  state.settings.alarmTarget = "Unknown";
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "pending");
  state.settings.alarmTarget = "";
  state.settings.alarms = {0: {target: "Unknown"}};
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "pending");
  delete state.settings.alarms;
  values["robots/first/config"].settings = structuredClone(savedSettings);
  state.settings = structuredClone(noAlarmStateSettings);
  const alarmList = [
    {name: "Morning routine", enabled: true, time: "08:15", type: "action", target: "Wave", runCount: 3, days: 62},
    {name: "Evening dance", enabled: true, time: "09:30", type: "act", target: "Dance", runCount: 4, days: 65},
  ];
  const normalizedAlarmList = alarmList.map((alarm) => ({
    ...alarm, runCount: alarm.type === "act" ? 1 : alarm.runCount,
  }));
  const alarmForm = new URLSearchParams({alarms: JSON.stringify(alarmList)});
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 200);
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "pending");
  assert.deepEqual(values["robots/first/config/settings"].alarms, normalizedAlarmList);
  const savedAlarmSettings = structuredClone(values["robots/first/config/settings"]);
  const legacyActAlarmSettings = structuredClone(savedAlarmSettings);
  legacyActAlarmSettings.alarms[1].runCount = 4;
  values["robots/first/config"].settings = legacyActAlarmSettings;
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarms[1].runCount, 1);
  values["robots/first/config"].settings = structuredClone(savedAlarmSettings);
  values["robots/first/config"].settings.alarms = [{...alarmList[0], name: undefined}];
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarms[0].name, "Alarm 1");
  values["robots/first/config"].settings = savedAlarmSettings;
  values["robots/first/config"].settings =
    structuredClone(values["robots/first/config/settings"]);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], days: 0}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], name: "  "}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], name: "A".repeat(33)}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], name: 7}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], runCount: 6}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify([{...alarmList[0], target: "Missing"}]));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  alarmForm.set("alarms", JSON.stringify(Array(9).fill(alarmList[0])));
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: alarmForm,
  });
  assert.equal(alarmResponse.status, 400);
  state.alarmVersion = 0;
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "unsupported");
  alarmResponse = await window.fetch("/api/playground/alarm", {
    method: "POST", body: new URLSearchParams({alarms: JSON.stringify(alarmList)}),
  });
  assert.equal(alarmResponse.status, 409);
  state.alarmVersion = 2;
  settingsResponse = await window.fetch("/api/settings", {
    method: "POST", body: settingsForm,
  });
  assert.equal(settingsResponse.status, 200);
  assert.deepEqual(values["robots/first/config/settings"].alarms, normalizedAlarmList);
  state.settings.alarms = structuredClone(normalizedAlarmList);
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "synchronized");
  assert.equal((await (await window.fetch("/api/settings")).json()).settingsSync,
    "synchronized");
  state.lastSeen = Date.now() - 60000;
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "unavailable");
  assert.equal((await (await window.fetch("/api/settings")).json()).settingsSync,
    "unavailable");
  state.lastSeen = Date.now() + 60000;
  alarmResponse = await window.fetch("/api/playground/alarm");
  assert.equal((await alarmResponse.json()).alarmSyncStatus, "unavailable");
  assert.equal((await (await window.fetch("/api/settings")).json()).settingsSync,
    "unavailable");
  state.lastSeen = Date.now();
  values["robots/first/config"] = {};
  settingsForm.set("robotName", "   ");
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 400);
  settingsForm.set("robotName", "Ada 2");
  settingsForm.set("powerButtonOffHoldSeconds", "31");
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 400);
  settingsForm.set("powerButtonOffHoldSeconds", "3");
  settingsForm.set("powerButtonOnHoldSeconds", "0");
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 400);
  settingsForm.set("powerButtonOnHoldSeconds", "1");
  settingsForm.set("statusLedBrightnessPercent", "101");
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 400);
  settingsForm.set("statusLedBrightnessPercent", "45");
  settingsForm.set("servoIdleSeconds", "0");
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 400);
  settingsForm.set("servoIdleSeconds", "60");
  state.servoIdleVersion = 0;
  settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 409);
  state.servoIdleVersion = 1;
  assert.equal(bar.querySelector("#chiko-online").dataset.online, "true");
  assert.equal(select.attributes["aria-label"], "Select robot. Robot status: Online");
  assert.equal(select.title, "Robot status: Online");
  refs.get("robots/first/state").fail(new Error("denied"));
  assert.equal(bar.querySelector("#chiko-online").dataset.online, "false");
  assert.equal(select.attributes["aria-label"], "Select robot. Robot status: Status unavailable");
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal(bar.querySelector("#chiko-battery").attributes["aria-label"], "Battery: approximately 89% (4.10 V), charging");
  assert.match(bar.querySelector("#chiko-battery").html, /data-level="89" data-charging="true"/);
  assert.equal(bar.querySelector("#chiko-battery").dataset.level, "normal");
  assert.match(bar.querySelector("#chiko-wifi").attributes["aria-label"], /strong signal, -50 dBm/);
  assert.match(bar.querySelector("#chiko-wifi").html, /wifiStrong/);
  const button = bar.querySelector("#chiko-joints");
  assert.equal(button.icon, "powerOn");
  assert.equal(button.attributes["aria-pressed"], "true");
  assert.equal(button.attributes["aria-label"], "Joints: enabled. Disable joints");
  assert.equal(button.dataset.intent, "danger");
  assert.equal(button.disabled, false);

  const pending = button.handlers.click();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(command.type, "jointPower");
  assert.equal(command.enabled, false);
  assert.equal(button.disabled, true);
  refs.get("robots/first/results/command1").callback({ val: () => ({ ok: true }) });
  await pending;
  assert.equal(button.disabled, true);
  state.jointsEnabled = false;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal(button.icon, "powerOff");
  assert.equal(button.attributes["aria-pressed"], "false");
  assert.equal(button.attributes["aria-label"], "Joints: disabled. Enable joints");
  assert.equal(button.dataset.intent, "positive");
  assert.equal(button.disabled, false);
  state.lastSeen = Date.now() - 60000;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal(bar.querySelector("#chiko-online").dataset.online, "false");
  assert.equal(select.attributes["aria-label"], "Select robot. Robot status: Offline · last reported");
  assert.equal(button.disabled, true);
  assert.equal(button.attributes["aria-label"], "Joints (last reported): disabled");
  assert.match(bar.querySelector("#chiko-battery").attributes["aria-label"], /last reported/);
  state.lastSeen = Date.now();
  delete state.firmwareVersion;
  state.rssi = -70;
  state.charging = false;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal((await (await window.fetch("/api/settings")).json()).firmwareVersion, "unavailable");
  assert.match(bar.querySelector("#chiko-wifi").attributes["aria-label"], /fair signal, -70 dBm/);
  assert.match(bar.querySelector("#chiko-wifi").html, /wifiFair/);
  assert.match(bar.querySelector("#chiko-battery").attributes["aria-label"], /not charging/);
  assert.match(bar.querySelector("#chiko-battery").html, /data-charging="false"/);
  for (const [voltage, level, color] of [[3.3, 0, "critical"], [3.39, 10, "critical"],
    [3.40, 11, "low"], [3.48, 20, "low"], [3.49, 21, "normal"], [4.2, 100, "normal"],
    [4.3, 100, "normal"]]) {
    state.batteryVoltage = voltage;
    refs.get("robots/first/state").callback({ val: () => state });
    assert.match(bar.querySelector("#chiko-battery").html, new RegExp(`data-level="${level}"`));
    assert.equal(bar.querySelector("#chiko-battery").dataset.level, color);
  }
  for (const [rssi, icon] of [[-60, "wifiStrong"], [-61, "wifiFair"], [-75, "wifiFair"], [-76, "wifiWeak"]]) {
    state.rssi = rssi;
    refs.get("robots/first/state").callback({ val: () => state });
    assert.ok(bar.querySelector("#chiko-wifi").html.includes(icon));
  }
  state.rssi = -85;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.match(bar.querySelector("#chiko-wifi").attributes["aria-label"], /weak signal, -85 dBm/);
  assert.match(bar.querySelector("#chiko-wifi").html, /wifiWeak/);
  delete state.rssi;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.match(bar.querySelector("#chiko-wifi").attributes["aria-label"], /signal unavailable/);
  assert.match(bar.querySelector("#chiko-wifi").html, /wifiUnknown/);
  state.wifiConnected = false;
  state.batteryVoltage = null;
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal(bar.querySelector("#chiko-wifi").attributes["aria-label"], "Wi-Fi: disconnected");
  assert.match(bar.querySelector("#chiko-wifi").html, /wifiOff/);
  assert.equal(bar.querySelector("#chiko-battery").attributes["aria-label"], "Battery unavailable");
  assert.equal(bar.querySelector("#chiko-battery").dataset.level, "unknown");
  const rejected = button.handlers.click();
  await new Promise((resolve) => setImmediate(resolve));
  refs.get("robots/first/results/command1").callback({ val: () => ({ ok: false, error: "Rejected" }) });
  await rejected;
  assert.match(bar.querySelector("#chiko-status-message").textContent, /Rejected/);
  assert.equal(button.disabled, true);
  refs.get("robots/first/state").callback({ val: () => state });
  assert.equal(button.disabled, false);
  values["robots/first/config"] = {actions: [{name: "Wave"}]};
  uniqueCommands = true;
  delayNextConfig = true;
  const start = window.fetch("/api/actions/run", {method: "POST",
    body: new URLSearchParams({index: "0"})});
  const stop = window.fetch("/api/actions/stop", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands, []);
  releaseConfig();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands, ["runAction", "stopAction"]);
  refs.get("robots/first/results/ordered1").callback({ val: () => ({ok: true}) });
  refs.get("robots/first/results/ordered2").callback({ val: () => ({ok: true}) });
  assert.equal((await start).status, 202);
  assert.equal((await stop).status, 202);
  delayNextConfig = true;
  const preview = window.fetch("/api/actions/preview", {method: "POST",
    body: new URLSearchParams({commands: "j:0:20:50:1;e:1"})});
  const previewStop = window.fetch("/api/actions/stop", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands, ["runAction", "stopAction"]);
  releaseConfig();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands, ["runAction", "stopAction", "previewRoutine", "stopAction"]);
  assert.equal(queuedPayloads[2].commands.length, 2);
  assert.equal(queuedPayloads[2].commands[0].angle, 20);
  refs.get("robots/first/results/ordered3").callback({ val: () => ({ok: true}) });
  refs.get("robots/first/results/ordered4").callback({ val: () => ({ok: true}) });
  assert.equal((await preview).status, 202);
  assert.equal((await previewStop).status, 202);
  const previewAct = window.fetch("/api/acts/preview", {method: "POST",
    body: new URLSearchParams({steps: "Wave:3:1:0"})});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedPayloads[4].type, "previewAct");
  assert.equal(queuedPayloads[4].steps[0].loopCount, 3);
  assert.equal(queuedPayloads[4].steps[0].runExit, false);
  refs.get("robots/first/results/ordered5").callback({ val: () => ({ok: true}) });
  assert.equal((await previewAct).status, 202);
  values["robots/first/config"] = {
    collectionsVersion: 1, actions: [{name: "Wave"}], acts: [],
  };
  values["robots/first/faceMeta"] = {slot0: {revision: "face-revision"}};
  const actForm = new URLSearchParams({
    index: "-1", name: "Face act", steps: "Wave:1:1:1:0",
  });
  let actResponse = await window.fetch("/api/acts", {method: "POST", body: actForm});
  assert.equal(actResponse.status, 409);
  assert.match((await actResponse.json()).error, /supports Act faces/);
  state.actFaceVersion = 1;
  actResponse = await window.fetch("/api/acts", {method: "POST", body: actForm});
  assert.equal(actResponse.status, 200);
  assert.equal(values["robots/first/config/acts/0"].steps[0].faceSlot, 0);
  assert.equal(values["robots/first/config/acts/0"].modifiedBy, "user");
  const sharedAction = {
    name: "Shared greeting", authorUid: "author", authorHandle: "maker",
    createdAt: Date.now(),
    content: {item: {name: "Greeting", gestureFace: -1,
      enter: [], loop: [{type: "eyes", target: 1}], exit: []},
    dependencies: {faces: []}},
  };
  values["publicStore/items/actions/shared-greeting"] = sharedAction;
  const actionImport = await window.fetch("/api/store/import", {method: "POST",
    body: new URLSearchParams({type: "actions", id: "shared-greeting"})});
  assert.equal(actionImport.status, 200);
  assert.equal(values["robots/first/config/actions/1"].name, "Greeting copy");
  values["robots/first/config"] = {collectionsVersion: 1, actions: {
    0: {name: "Wave"}, 1: values["robots/first/config/actions/1"],
  }, acts: []};
  const protectedAction = {name: "Keep me", createdBy: "user", gestureFace: -1};
  values["robots/first/config/actions/2"] = protectedAction;
  values["publicStore/items/actions/another-shared-action"] = {
    ...sharedAction, content: {...sharedAction.content, item: {
      ...sharedAction.content.item, name: "Protected",
    }},
  };
  const refusedOverwrite = await window.fetch("/api/store/import", {method: "POST",
    body: new URLSearchParams({type: "actions", id: "another-shared-action"})});
  assert.equal(refusedOverwrite.status, 409);
  assert.equal(values["robots/first/config/actions/2"], protectedAction);
  delayNextConfig = true;
  const anotherStart = window.fetch("/api/actions/run", {method: "POST",
    body: new URLSearchParams({index: "0"})});
  const reset = window.fetch("/api/actions/reset", {method: "POST"});
  const queuedBeforeConcurrentActions = queuedCommands.length;
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedCommands.length, queuedBeforeConcurrentActions);
  releaseConfig();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands.slice(-2), ["runAction", "resetPose"]);
  refs.get(`robots/first/results/ordered${sequence - 1}`).callback({ val: () => ({ok: true}) });
  refs.get(`robots/first/results/ordered${sequence}`).callback({ val: () => ({ok: true}) });
  assert.equal((await anotherStart).status, 202);
  assert.equal((await reset).status, 202);
  const powerOff = window.fetch("/api/device/power-off", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedPayloads[queuedPayloads.length - 1].type, "powerOff");
  refs.get(`robots/first/results/ordered${sequence}`).callback({ val: () => ({ok: true}) });
  assert.equal((await powerOff).status, 202);
  const reboot = window.fetch("/api/device/reboot", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedPayloads[queuedPayloads.length - 1].type, "reboot");
  refs.get(`robots/first/results/ordered${sequence}`).callback({ val: () => ({ok: true}) });
  assert.equal((await reboot).status, 202);
  const hardReset = window.fetch("/api/settings/reset", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(values["robots/first/config/settings"].jointMaxAngles, [90, 90, 90, 90]);
  assert.equal(values["robots/first/config/settings"].powerButtonOffHoldSeconds, 3);
  assert.equal(values["robots/first/config/settings"].powerButtonOnHoldSeconds, 1);
  assert.equal(values["robots/first/config/settings"].statusLedEnabled, true);
  assert.equal(values["robots/first/config/settings"].statusLedBrightnessPercent, 70);
  assert.equal(values["robots/first/config/settings"].statusLedActivityEnabled, true);
  assert.equal(values["robots/first/config/settings"].accelerometerRangeG, 2);
  assert.equal(values["robots/first/config/settings"].accelerometerBandwidthCode, 12);
  assert.equal(values["robots/first/config/settings"].accelerometerTapThreshold, 2);
  assert.equal(queuedPayloads[queuedPayloads.length - 1].type, "resetSettings");
  refs.get(`robots/first/results/ordered${sequence}`).callback({ val: () => ({ok: true}) });
  assert.equal((await hardReset).status, 202);
  const invalidPreview = await window.fetch("/api/actions/preview", {method: "POST",
    body: new URLSearchParams({commands: "j:0:91:50:0"})});
  assert.equal(invalidPreview.status, 409);
  assert.equal(queuedCommands.length, queuedBeforeConcurrentActions + 6);
  state.faceStorageVersion = 1;
  const face = {slot: 0, name: "Quick face", counts: [1, 0, 0],
    durations: [100], frames: ["gAA="]};
  const faceResponse = await window.fetch("/api/faces/save", {method: "POST",
    body: new URLSearchParams({face: JSON.stringify(face), expectedRevision: ""})});
  assert.equal(faceResponse.status, 200);
  const faceUpdate = updateBatches[updateBatches.length - 1];
  assert.equal(faceUpdate.path, "robots/first");
  assert.equal(faceUpdate.patch["faceMeta/slot0"].modifiedBy, "user");
  assert.deepEqual(Object.keys(faceUpdate.patch).sort().map((key) => key.split("/")[0]),
    ["commands", "faceData", "faceMeta"]);
  const syncCommand = Object.entries(faceUpdate.patch)
    .find(([key]) => key.startsWith("commands/"))[1];
  assert.equal(syncCommand.type, "syncFaces");
  assert.equal(syncCommand.createdBy, "user");
  assert.ok(syncCommand.expiresAt > syncCommand.createdAt);
  values["users/user/robotIds"] = {};
  window.location.pathname = "/store";
  await auth.change({uid: "user", email: "test@example.com"});
  assert.equal(gate.hidden, true);
  assert.equal((await window.fetch("/api/store/items")).status, 200);
  assert.equal((await window.fetch("/api/store/profile")).status, 200);
  assert.equal((await window.fetch("/api/store/sources")).status, 409);
  values["users/user/robotIds"] = {first: true};
  values["robots/first/config"] = {
    collectionsVersion: 1,
    actions: {
      0: {name: "My action", createdBy: "user"},
      1: {name: "Edited action", createdBy: "another-user", modifiedBy: "user"},
      2: {name: "Other action", createdBy: "another-user"},
    },
    acts: {
      0: {name: "My act", createdBy: "user"},
      1: {name: "Edited act", createdBy: "another-user", modifiedBy: "user"},
    },
  };
  values["robots/first/faceMeta"] = {
    slot0: {name: "My face", createdBy: "user"},
    slot1: {name: "Edited face", createdBy: "another-user", modifiedBy: "user"},
    slot2: {name: "Other face", createdBy: "another-user"},
  };
  window.location.pathname = "/store";
  await auth.change({uid: "user", email: "test@example.com"});
  const sourcesResponse = await window.fetch("/api/store/sources");
  assert.equal(sourcesResponse.status, 200);
  assert.deepEqual(await sourcesResponse.json(), {
    faces: [{slot: 0, name: "My face", modified: false},
      {slot: 1, name: "Edited face", modified: true}],
    actions: [{slot: 0, name: "My action", modified: false},
      {slot: 1, name: "Edited action", modified: true}],
    acts: [{slot: 0, name: "My act", modified: false},
      {slot: 1, name: "Edited act", modified: true}],
  });
  for (const pathname of ["/profile", "/avatar"]) {
    values["users/user/robotIds"] = {};
    databaseReads.length = 0;
    window.location.pathname = pathname;
    await auth.change({uid: "user", email: "test@example.com"});
    assert.equal(gate.hidden, true);
    assert.equal(databaseReads.includes("users/user/robotIds"), true);
    assert.equal(bar.querySelector("#chiko-battery").hidden, true);
    assert.equal(bar.querySelector("#chiko-wifi").hidden, true);
    assert.equal(bar.querySelector("#chiko-joints").hidden, true);
  }
  values["users/user/robotIds"] = {first: true};
  window.location.pathname = "/profile";
  await auth.change({uid: "user", email: "test@example.com"});
  assert.equal(gate.hidden, true);
  assert.equal(bar.querySelector("#chiko-robot-select").value, "first");
  assert.equal(bar.querySelector("#chiko-battery").hidden, false);
  assert.equal(bar.querySelector("#chiko-wifi").hidden, false);
  assert.equal(bar.querySelector("#chiko-joints").hidden, false);
  await auth.change(null);
  assert.equal(refs.size, 0);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
