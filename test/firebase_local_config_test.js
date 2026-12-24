const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const source = fs.readFileSync(
  path.join(__dirname, "..", "WebServer", "public", "firebase-config.js"), "utf8");

function runConfig(hostname) {
  let config;
  let authEmulator;
  let databaseEmulator;
  let analyticsChecked = false;
  const firebase = {
    apps: [],
    initializeApp(value) { config = value; this.apps.push(value); },
    auth() {
      return {
        useEmulator(url) { authEmulator = url; },
      };
    },
    database() {
      return {
        useEmulator(host, port) { databaseEmulator = {host, port}; },
      };
    },
    analytics: {
      isSupported() {
        analyticsChecked = true;
        return Promise.resolve(false);
      },
    },
  };
  vm.runInNewContext(source, {
    firebase,
    window: {location: {hostname}},
    console,
  });
  return {config, authEmulator, databaseEmulator, analyticsChecked};
}

test("localhost Firebase config uses local Auth and Database emulators", () => {
  const result = runConfig("127.0.0.1");
  assert.equal(result.config.projectId, "demo-chikobot");
  assert.equal(result.authEmulator, "http://127.0.0.1:9099");
  assert.deepEqual(result.databaseEmulator, {host: "127.0.0.1", port: 9000});
  assert.equal(result.analyticsChecked, false);
});

test("production Firebase config remains unchanged outside localhost", () => {
  const result = runConfig("chiko-server.firebaseapp.com");
  assert.equal(result.config.projectId, "chiko-server");
  assert.equal(result.authEmulator, undefined);
  assert.equal(result.databaseEmulator, undefined);
  assert.equal(result.analyticsChecked, true);
});

test("authenticated browser sessions publish RTDB presence and account email", async () => {
  const events = [];
  let authListener;
  let connectedListener;
  let heartbeat;
  const connectionRef = {
    onDisconnect: () => ({remove: async () => { events.push("onDisconnect"); }}),
    set: async (value) => { events.push(["presence", value]); },
    remove: async () => { events.push("remove"); },
  };
  const database = {
    useEmulator() {},
    ref(pathname) {
      if (pathname === "users/user/webPresence")
        return {push: () => connectionRef};
      if (pathname === "users/user/directory")
        return {set: async (value) => { events.push(["directory", value]); }};
      if (pathname === ".info/connected") return {
        on: (event, listener) => { connectedListener = listener; },
        off: () => { events.push("off"); },
      };
      throw new Error(`Unexpected database path: ${pathname}`);
    },
  };
  const auth = {
    useEmulator() {},
    onAuthStateChanged: (listener) => { authListener = listener; },
  };
  const firebase = {
    apps: [],
    initializeApp(value) { this.apps.push(value); },
    auth: () => auth,
    database: Object.assign(() => database, {ServerValue: {TIMESTAMP: "server-time"}}),
    analytics: {isSupported: () => Promise.resolve(false)},
  };
  vm.runInNewContext(source, {
    firebase,
    window: {location: {hostname: "127.0.0.1"}},
    console,
    setInterval: (callback, delay) => {
      assert.equal(delay, 15000);
      heartbeat = callback;
      return 1;
    },
    clearInterval: () => { events.push("clearInterval"); },
  });

  authListener({uid: "user", email: "user@example.test", isAnonymous: false});
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events[0][0], "directory");
  assert.equal(events[0][1].email, "user@example.test");
  await connectedListener({val: () => true});
  assert.deepEqual(events.slice(1), [
    "onDisconnect", ["presence", "server-time"],
  ]);
  heartbeat();
  assert.deepEqual(events[3], ["presence", "server-time"]);
  authListener(null);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.includes("off"), true);
  assert.equal(events.includes("remove"), true);
  assert.equal(events.includes("clearInterval"), true);
});
