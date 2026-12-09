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
    this.links = ["remote", "face-painter", "actions", "acts", "settings"].map((page) => {
      const link = new Element("a");
      link.dataset.page = page;
      return link;
    });
  }
  querySelector(selector) {
    if (selector === ".chiko-dashboard-strip") return this.strip || (this.strip = new Element());
    return this.nodes[selector.slice(1)];
  }
  querySelectorAll(selector) { return selector === "#chiko-nav a" ? this.links : []; }
  appendChild(child) { this.children.push(child); }
  replaceChildren() { this.children = []; }
  get options() { return this.children; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}

async function main() {
  const refs = new Map();
  const state = {
    robotName: "Ada", lastSeen: Date.now(), jointsEnabled: true,
    wifiConnected: true, rssi: -50, batteryAvailable: true,
    batteryVoltage: 4.1, charging: true, firmwareVersion: "abc-dirty",
    servoIdleVersion: 1, collectionsVersion: 1,
  };
  const values = {
    "users/user/robotIds": { first: true, second: true, revoked: true, pending: true },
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
    querySelectorAll: () => [firstStatus, secondStatus],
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
    setTimeout, clearTimeout, setInterval() {}, MutationObserver, ResizeObserver, console,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8"), context);
  assert.match(gate.html, /<form id="chiko-login" hidden aria-labelledby="chiko-login-intro">/);
  const loginMarkup = gate.html.match(/<form id="chiko-login"[\s\S]*?<\/form>/)[0];
  assert.doesNotMatch(loginMarkup, /Chikobot Cloud|Robot credentials are managed separately/);
  assert.match(gate.html, /<div id="chiko-loading">/);
  assert.doesNotMatch(bar.html, /chiko-account-email/);
  await auth.change({ uid: "user", email: "test@example.com" });
  assert.equal(latestRobotStateEvent, state);

  const select = bar.querySelector("#chiko-robot-select");
  const strip = bar.querySelector(".chiko-dashboard-strip");
  let stripTop = 100;
  strip.getBoundingClientRect = () => ({ top: stripTop });
  resizeObserver.callback([{target: {offsetHeight: 180}}]);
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
  assert.equal(initialSettings.servoIdleSeconds, 30);
  assert.equal(initialSettings.powerButtonOffHoldSeconds, 3);
  assert.equal(initialSettings.powerButtonOnHoldSeconds, 1);
  const settingsForm = new URLSearchParams({
    robotName: "Ada 2", servoIdleSeconds: "60", timezoneOffsetMinutes: "0",
    daylightOffsetMinutes: "0", batteryMinVoltage: "3.3",
    maxJointSpeedDegreesPerSecond: "300", leftFootMaxAngle: "90",
    rightFootMaxAngle: "90", leftLegMaxAngle: "90", rightLegMaxAngle: "90",
    powerButtonStopEnabled: "1", powerButtonSleepEnabled: "1",
    powerButtonOffHoldSeconds: "3", powerButtonOnHoldSeconds: "1",
  });
  let settingsResponse = await window.fetch("/api/settings", {method: "POST", body: settingsForm});
  assert.equal(settingsResponse.status, 200);
  assert.equal(command.robotName, "Ada 2");
  assert.equal(command.servoIdleSeconds, 60);
  assert.equal(command.powerButtonOffHoldSeconds, 3);
  assert.equal(command.powerButtonOnHoldSeconds, 1);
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
  delayNextConfig = true;
  const anotherStart = window.fetch("/api/actions/run", {method: "POST",
    body: new URLSearchParams({index: "0"})});
  const reset = window.fetch("/api/actions/reset", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedCommands.length, 5);
  releaseConfig();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(queuedCommands.slice(-2), ["runAction", "resetPose"]);
  refs.get("robots/first/results/ordered6").callback({ val: () => ({ok: true}) });
  refs.get("robots/first/results/ordered7").callback({ val: () => ({ok: true}) });
  assert.equal((await anotherStart).status, 202);
  assert.equal((await reset).status, 202);
  const powerOff = window.fetch("/api/device/power-off", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedPayloads[7].type, "powerOff");
  refs.get("robots/first/results/ordered8").callback({ val: () => ({ok: true}) });
  assert.equal((await powerOff).status, 202);
  const reboot = window.fetch("/api/device/reboot", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(queuedPayloads[8].type, "reboot");
  refs.get("robots/first/results/ordered9").callback({ val: () => ({ok: true}) });
  assert.equal((await reboot).status, 202);
  const hardReset = window.fetch("/api/settings/reset", {method: "POST"});
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(values["robots/first/config/settings"].jointMaxAngles, [90, 90, 90, 90]);
  assert.equal(values["robots/first/config/settings"].powerButtonOffHoldSeconds, 3);
  assert.equal(values["robots/first/config/settings"].powerButtonOnHoldSeconds, 1);
  assert.equal(queuedPayloads[9].type, "resetSettings");
  refs.get("robots/first/results/ordered10").callback({ val: () => ({ok: true}) });
  assert.equal((await hardReset).status, 202);
  const invalidPreview = await window.fetch("/api/actions/preview", {method: "POST",
    body: new URLSearchParams({commands: "j:0:91:50:0"})});
  assert.equal(invalidPreview.status, 409);
  assert.equal(queuedCommands.length, 10);
  state.faceStorageVersion = 1;
  const face = {slot: 0, name: "Quick face", counts: [1, 0, 0],
    durations: [100], frames: ["gAA="]};
  const faceResponse = await window.fetch("/api/faces/save", {method: "POST",
    body: new URLSearchParams({face: JSON.stringify(face), expectedRevision: ""})});
  assert.equal(faceResponse.status, 200);
  const faceUpdate = updateBatches[updateBatches.length - 1];
  assert.equal(faceUpdate.path, "robots/first");
  assert.deepEqual(Object.keys(faceUpdate.patch).sort().map((key) => key.split("/")[0]),
    ["commands", "faceData", "faceMeta"]);
  const syncCommand = Object.entries(faceUpdate.patch)
    .find(([key]) => key.startsWith("commands/"))[1];
  assert.equal(syncCommand.type, "syncFaces");
  assert.equal(syncCommand.createdBy, "user");
  assert.ok(syncCommand.expiresAt > syncCommand.createdAt);
  await auth.change(null);
  assert.equal(refs.size, 0);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
