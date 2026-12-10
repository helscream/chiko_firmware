const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const cloud = fs.readFileSync(
  path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
const helperStart = cloud.indexOf("  const firmwareChannels = [");
const helperEnd = cloud.indexOf("  async function getAccess()", helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart,
  "Firmware manifest and channel helpers are present");
const firmwareHelpers = cloud.slice(helperStart, helperEnd) +
  "\nthis.checkFirmwareUpdate = checkFirmwareUpdate;";

function setupFirmwareCheck(manifests) {
  const requested = [];
  const context = {
    URL,
    window: {location: {origin: "https://chiko.web.app"}},
    nativeFetch: async (url, options) => {
      requested.push({url: String(url), options});
      const channel = new URL(url).pathname.split("/")[2];
      const manifest = manifests[channel];
      return {
        ok: Boolean(manifest),
        status: manifest ? 200 : 404,
        json: async () => manifest,
      };
    },
  };
  vm.runInNewContext(firmwareHelpers, context);
  return {check: context.checkFirmwareUpdate, requested};
}

const releaseManifest = {
  target: "chiko_main",
  channel: "release",
  version: "r202612100001",
  binary: "r202612100001.bin",
  size: 1024,
  sha256: "a".repeat(64),
};
const betaManifest = {
  ...releaseManifest,
  channel: "beta",
  version: "b202612100002",
  binary: "b202612100002.bin",
};

test("firmware controls are compact under robot information", () => {
  const settings = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "settings.html"), "utf8");
  const robotInfo = settings.match(/<h2>[\s\S]*?Robot information[\s\S]*?<\/h2>([\s\S]*?)<\/section>/)?.[1] || "";
  assert.match(robotInfo, /id="settings-robot-name" name="robotName" form="settings-form"/);
  assert.match(robotInfo, /id="settings-firmware"/);
  assert.match(robotInfo, /id="firmware-channel" type="checkbox"/);
  assert.match(robotInfo, /Allow beta versions/);
  assert.match(robotInfo, /id="firmware-action"/);
  assert.doesNotMatch(settings, /id="firmware-update"/);
  assert.doesNotMatch(settings, /<h2>[\s\S]*?Robot name<\/h2>/);
  assert.match(settings, /firmwareCandidate\?"Update firmware":"Check for updates"/);
  assert.match(settings, /\.settings button\s*\{[^}]*background:\s*var\(--control\)/);
  assert.match(settings, /\.settings button\[data-intent="danger"\]/);
});

test("beta preference selects the newest beta or release manifest", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "beta");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "beta");
  assert.equal(state.requested.length, 2);
});

test("release-only preference never requests beta firmware", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "release");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "release");
  assert.equal(state.requested.length, 1);
});

test("firmware check does not offer an older release", async () => {
  const state = setupFirmwareCheck({release: releaseManifest});
  const update = await state.check({firmwareVersion: "b202612110001"}, "release");
  assert.equal(update.available, false);
  assert.equal(update.manifest, null);
});

test("firmware check rejects a manifest whose channel or hash is invalid", async () => {
  const invalid = {...releaseManifest, sha256: "not-a-hash"};
  const state = setupFirmwareCheck({release: invalid});
  await assert.rejects(
    state.check({firmwareVersion: "r202612090001"}, "release"),
    /manifest is invalid/);
});
