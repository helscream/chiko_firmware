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
  "\nthis.checkFirmwareUpdate = checkFirmwareUpdate;" +
  "\nthis.getFirmwareCatalog = getFirmwareCatalog;";

function setupFirmwareCheck(manifests, catalogs = {}) {
  const requested = [];
  const context = {
    URL,
    window: {location: {origin: "https://chiko.web.app"}},
    nativeFetch: async (url, options) => {
      requested.push({url: String(url), options});
      const requestUrl = new URL(url);
      const channel = requestUrl.pathname.split("/")[2];
      const isCatalog = requestUrl.pathname.endsWith("/catalog.json");
      const manifest = isCatalog ? catalogs[channel] : manifests[channel];
      return {
        ok: Boolean(manifest),
        status: manifest ? 200 : 404,
        json: async () => manifest,
      };
    },
  };
  vm.runInNewContext(firmwareHelpers, context);
  return {
    check: context.checkFirmwareUpdate,
    getFirmwareCatalog: context.getFirmwareCatalog,
    requested,
  };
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
  assert.doesNotMatch(robotInfo, /Hardware|Accelerometer/);
  assert.doesNotMatch(settings, /renderHardwareDiagnostics|settings-hardware|settings-accelerometer/);
  assert.match(settings, /id="accelerometer-link" href="\/accelerometer"/);
  assert.match(robotInfo, /id="firmware-channel" type="checkbox"/);
  assert.match(robotInfo, /Allow beta versions/);
  assert.match(robotInfo, /id="firmware-version"/);
  assert.match(robotInfo, /id="firmware-check"/);
  assert.match(robotInfo, /id="firmware-action"/);
  assert.doesNotMatch(settings, /id="firmware-update"/);
  assert.doesNotMatch(settings, /<h2>[\s\S]*?Robot name<\/h2>/);
  assert.match(settings, /if\(firmwareState\.isAdmin\)return checkFirmwareUpdates\(\)/);
  assert.match(settings, /downgrade and may make robot data incompatible/);
  assert.match(settings, /\.settings button\s*\{[^}]*background:\s*var\(--control\)/);
  assert.match(settings, /\.settings button\[data-intent="danger"\]/);
});

test("settings save reports synchronization progress and completion", () => {
  const settings = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "settings.html"), "utf8");
  assert.match(settings, /Waiting for robot synchronization/);
  assert.match(settings, /waitForSettingsSync\(syncGeneration\)/);
  assert.match(settings, /settingsSync==="synchronized"/);
  assert.match(settings, /Settings synchronized with the robot/);
  assert.match(settings, /synchronization could not be confirmed/);
});

test("settings sharing creates dashboard invitation codes without email", () => {
  const settings = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "settings.html"), "utf8");
  assert.match(settings, /Create invitation/);
  assert.doesNotMatch(settings, /name="email"/);
  assert.match(settings, /Invitation code: "\+result\.code/);
  assert.match(settings, /data\.invites/);
});

test("dashboard accepts invitation codes without email sharing", () => {
  const cloud = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
  assert.match(cloud, /id="chiko-accept-invitation"/);
  assert.match(cloud, /name="inviteCode"/);
  assert.match(cloud, /invitationsByCode\/\$\{code\}/);
  assert.doesNotMatch(cloud, /invitationsByEmail/);
});

test("motion editor uses a compact ecosystem-style graph", () => {
  const settings = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "actions.html"), "utf8");
  assert.match(settings, /\.motion-editor\{[^}]*border:0/);
  assert.match(settings, /\.motion-editor svg\{[^}]*border:1px solid var\(--border\)/);
  assert.match(settings, /\.motion-editor svg\{[^}]*background:var\(--bg\)/);
  assert.match(settings, /\.motion-editor svg\{[^}]*border-radius:10px/);
  assert.match(settings, /\.motion-editor svg\{[^}]*padding:6px 8px/);
  assert.match(settings, /\.motion-editor svg\{[^}]*width:calc\(100% - 12px\)/);
  assert.match(settings, /\.motion-editor svg\{[^}]*aspect-ratio:4\/1/);
  assert.match(settings, /\.motion-editor svg\{[^}]*grid-column:1\/-1/);
  assert.match(settings, /\.motion-speed-row,.motion-dynamics-row\{[^}]*display:flex/);
  assert.match(settings, /\.motion-speed-range\{[^}]*flex:1 1 90px/);
  assert.match(settings, /title\.textContent="Motion dynamics"/);
  assert.match(settings, /dynamicsRow\.append\(toggle,title,readout\)/);
  assert.match(settings, /svg\.append\(curve,easeInHandle,easeOutHandle,easeInLabel,easeOutLabel\)/);
  assert.doesNotMatch(settings, /const speedHandle=createSvg/);
  assert.match(settings, /toggle\.className="icon-button separator-toggle"/);
  assert.match(settings, /toggle\.setAttribute\("aria-expanded","false"\)/);
  assert.match(settings, /toggle\.replaceChildren\(\)/);
  assert.match(settings, /\.motion-stepper \.command-icon-button\{[^}]*width:30px/);
  assert.match(settings, /\.motion-editor \.separator-toggle\{[^}]*width:30px/);
  assert.match(settings,
    /\.motion-editor \.separator-toggle\{[^}]*display:grid;place-items:center/);
  assert.match(settings,
    /\.motion-editor \.separator-toggle::before\{[^}]*content:attr\(data-motion-sign\)/);
  assert.match(settings, /decrease\.className="icon-button command-icon-button"/);
  assert.match(settings, /increase\.className="icon-button command-icon-button"/);
  assert.match(settings, /\.motion-speed-label\{[^}]*font-size:\.8rem/);
  assert.match(settings, /\.motion-label\{[^}]*font-size:1\.8px/);
  assert.match(settings, /toggle\.dataset\.motionSign="\+"/);
  assert.match(settings, /toggle\.dataset\.motionSign=expanded\?"−":"\+"/);
  assert.match(settings, /easeInLabel\.setAttribute\("text-anchor","end"\)/);
  assert.match(settings, /easeOutLabel\.setAttribute\("text-anchor","start"\)/);
  assert.match(settings, /easeOutLabel\.setAttribute\("y",String\(easeOutY\+6\.2\)\)/);
  assert.match(settings, /editor\.dataset\.expanded="false"/);
  assert.match(settings, /svg\.setAttribute\("viewBox","0 0 100 10"\)/);
  assert.match(settings, /Math\.max\(1,Number\(speedInput\.value\)-5\)/);
  assert.match(settings, /Math\.min\(100,Number\(speedInput\.value\)\+5\)/);
  assert.match(settings, /decrease\.textContent="−"/);
  assert.match(settings, /increase\.textContent="\+"/);
  assert.match(settings,
    /svg\.setAttribute\("viewBox",expanded\?"0 0 100 25":"0 0 100 10"\)/);
  assert.match(settings, /editor\.dataset\.expanded==="true"\s*\?/);
  assert.match(settings,
    /readout\.textContent=`\$\{easeIn\}\/\$\{easeOut\} ease/);
});

test("beta preference selects the newest beta or release manifest", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "beta");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "beta");
  assert.equal(update.versions.length, 2);
  assert.equal(state.requested.length, 4);
});

test("release-only preference never requests beta firmware", async () => {
  const state = setupFirmwareCheck({release: releaseManifest, beta: betaManifest});
  const update = await state.check({firmwareVersion: "r202612090001"}, "release");
  assert.equal(update.available, true);
  assert.equal(update.manifest.channel, "release");
  assert.equal(state.requested.length, 2);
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

test("firmware catalog validates and orders selectable versions newest first", async () => {
  const olderRelease = {...releaseManifest, version: "r202612090001", binary: "r202612090001.bin"};
  const state = setupFirmwareCheck({}, {
    release: {
      target: "chiko_main",
      channel: "release",
      versions: [olderRelease, releaseManifest],
    },
  });
  const versions = await state.getFirmwareCatalog("release");
  assert.deepEqual(Array.from(versions, entry => entry.version), [
    "r202612100001", "r202612090001",
  ]);
  assert.equal(new URL(state.requested[0].url).pathname, "/firmware/release/catalog.json");
  assert.equal(state.requested[0].options.cache, "no-store");
});

test("firmware catalog rejects duplicate versions", async () => {
  const state = setupFirmwareCheck({}, {
    release: {
      target: "chiko_main",
      channel: "release",
      versions: [releaseManifest, releaseManifest],
    },
  });
  await assert.rejects(state.getFirmwareCatalog("release"), /duplicate versions/);
});

test("firmware catalog rejects an invalid version manifest", async () => {
  const invalid = {...releaseManifest, sha256: "not-a-hash"};
  const state = setupFirmwareCheck({}, {
    release: {
      target: "chiko_main",
      channel: "release",
      versions: [invalid],
    },
  });
  await assert.rejects(state.getFirmwareCatalog("release"), /manifest is invalid/);
});

test("OTA reserves the flash buffer before opening its TLS download", () => {
  const ota = fs.readFileSync(
    path.join(__dirname, "..", "lib", "chiko_ota", "chiko_ota.cpp"), "utf8");
  assert.equal((ota.match(/configureOtaTls\(client\);/g) || []).length, 2);
  assert.match(ota, /void configureOtaTls\(ChikoSecureClient& client\)\s*\{[\s\S]*?client\.setInsecure\(\);/);
  assert.doesNotMatch(ota, /xTaskCreatePinnedToCore\(\s*firmwareUpdateTask/);
  const downloadStart = ota.indexOf("bool downloadAndInstall(");
  const downloadEnd = ota.indexOf("\nvoid runFirmwareUpdate(", downloadStart);
  const download = ota.slice(downloadStart, downloadEnd);
  assert.ok(download.indexOf("Update.begin(imageSize, U_FLASH)") <
    download.indexOf("ChikoSecureClient client"));
  assert.match(download, /stream->read\(buffer, chunkSize\)/);
  assert.doesNotMatch(download, /stream->readBytes/);
  assert.match(download, /DOWNLOAD_REPORT_INTERVAL_MS/);
  assert.match(download, /http\.end\(\);\s*Update\.abort\(\);/);

  const firebase = fs.readFileSync(
    path.join(__dirname, "..", "lib", "chiko_firebase", "chiko_firebase.cpp"), "utf8");
  const secureClientStart = firebase.indexOf("ChikoSecureClient::ChikoSecureClient()");
  const secureClientEnd = firebase.indexOf("\nvoid ChikoSecureClient::stop()", secureClientStart);
  const secureClientConstructor = firebase.slice(secureClientStart, secureClientEnd);
  assert.match(secureClientConstructor, /attach_ssl_certificate_bundle/);
  assert.doesNotMatch(secureClientConstructor, /setInsecure\s*\(/);
  const taskStart = firebase.indexOf("void FirebaseTask(void*)");
  assert.equal((firebase.match(/runChikoFirmwareUpdateIfPending\(\)/g) || []).length, 1);
  const activeStart = firebase.indexOf("if (isChikoFirmwareUpdateActive())", taskStart);
  const activeEnd = firebase.indexOf("if (!isChikoFirebaseTlsTimeValid())", activeStart);
  assert.ok(activeStart >= 0 && activeEnd > activeStart);
  assert.doesNotMatch(firebase.slice(activeStart, activeEnd), /publishState\s*\(/);
  const completionStart = firebase.indexOf("void finishPendingCommand(");
  const completionEnd = firebase.indexOf("\nvoid preparePendingCommand(", completionStart);
  const completion = firebase.slice(completionStart, completionEnd);
  assert.ok(completion.indexOf("publishState();") <
    completion.indexOf("commandCompletionHandler(postCommand)"));
});
