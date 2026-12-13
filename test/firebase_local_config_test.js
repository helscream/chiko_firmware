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
