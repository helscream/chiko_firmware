const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

class Element {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.classList = { add() {}, remove() {}, toggle() {} };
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
  querySelector(selector) { return this.nodes[selector.slice(1)]; }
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
  class Ref {
    constructor(name) { this.name = name; }
    child(name) { return new Ref(`${this.name}/${name}`); }
    once() {
      if (this.name === "robots/revoked/ownerUid") {
        return Promise.reject(Object.assign(new Error("denied"), {code: "PERMISSION_DENIED"}));
      }
      return Promise.resolve({ val: () => values[this.name] });
    }
    on(event, callback, fail) {
      refs.set(this.name, { callback, fail });
      if (!this.name.includes("/results/")) callback({ val: () => values[this.name] });
    }
    off() { refs.delete(this.name); }
    push() { const ref = this.child("command1"); ref.key = "command1"; return ref; }
    async set(value) { command = value; }
    async remove() {}
  }
  const gate = new Element();
  const bar = new Element();
  const created = [gate, new Element(), bar];
  const document = {
    createElement: () => created.shift() || new Element("option"),
    head: { appendChild() {} },
    body: { prepend() {}, insertBefore() {}, classList: { add() {}, remove() {}, toggle() {} } },
    querySelector: () => new Element("main"),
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
  const window = {
    fetch: async () => {},
    location: { pathname: "/remote", href: "http://localhost/remote" },
    localStorage: { getItem: (key) => storage[key], setItem: (key, value) => { storage[key] = value; } },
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
    firebase,
  };
  const context = {
    window, document, firebase, URL, URLSearchParams, Response, FormData,
    setTimeout, clearTimeout, setInterval() {}, console,
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8"), context);
  await auth.change({ uid: "user", email: "test@example.com" });

  const select = bar.querySelector("#chiko-robot-select");
  assert.doesNotMatch(bar.html, /id="chiko-version"/);
  assert.deepEqual(select.options.map((option) => option.textContent), ["Ada", "Robot 2 (name unavailable)"]);
  refs.get("robots/second/state/robotName").fail(new Error("denied"));
  assert.equal(select.options[1].textContent, "Robot 2 (name could not be loaded)");
  assert.equal((await (await window.fetch("/api/settings")).json()).firmwareVersion, "abc-dirty");
  assert.equal(bar.querySelector("#chiko-online").textContent, "Online");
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
  assert.equal(bar.querySelector("#chiko-online").textContent, "Offline · last reported");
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
  await auth.change(null);
  assert.equal(refs.size, 0);
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
