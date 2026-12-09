const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {window: {}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public",
  "editor-playback.js"), "utf8"), context);
const Playback = context.window.ChikoEditorPlayback;
const snapshot = context.window.ChikoEditorSnapshot;

test("editor snapshots detect changed values and order but ignore collapsed state", () => {
  const field = {type: "text", value: "Walk"};
  const first = {dataset: {type: "joint"}, querySelectorAll: () => [{type: "number", value: "20"}]};
  const second = {dataset: {separator: "true", collapsed: "false"},
    querySelectorAll: () => [{type: "text", value: "Group"}]};
  const root = {children: [first, second]};
  const baseline = snapshot([field], [root]);
  second.dataset.collapsed = "true";
  assert.equal(snapshot([field], [root]), baseline);
  root.children.reverse();
  assert.notEqual(snapshot([field], [root]), baseline);
  root.children.reverse();
  field.value = "Changed";
  assert.notEqual(snapshot([field], [root]), baseline);
});

test("unconfirmed starts remain stoppable despite stale idle status", () => {
  const playback = new Playback();
  const generation = playback.start(2);
  playback.observe(1000, -1, -1);
  assert.equal(playback.active(2, -1), true);
  playback.startFailed(generation, "timeout");
  playback.observe(2000, -1, -1);
  assert.equal(playback.active(2, -1), true);
  assert.match(playback.message, /may be moving/);
});

test("stop remains pending until newer robot status confirms idle", () => {
  const playback = new Playback();
  const start = playback.start(1);
  const stop = playback.stop();
  playback.started(start, {completedAt: 1000});
  assert.equal(playback.stopping, true);
  playback.stopped(stop, {completedAt: 2000});
  playback.observe(2000, -1, -1);
  assert.equal(playback.uncertain(), true);
  playback.observe(3000, 1, -1);
  assert.equal(playback.uncertain(), true);
  playback.observe(4000, -1, -1);
  assert.equal(playback.uncertain(), false);
});

test("face playback settles from a later status in the same second", () => {
  const playback = new Playback();
  let generation = playback.start(2);
  playback.started(generation, {completedAt: 1000});
  playback.observe(1001, 2, -1);
  assert.equal(playback.message, "");

  generation = playback.stop();
  playback.stopped(generation, {completedAt: 2000});
  playback.observe(2001, 2, -1);
  assert.match(playback.message, /waiting for the Exit routine/);
  playback.observe(2002, -1, -1);
  assert.equal(playback.message, "");
});

test("failed stop stays available even when idle was last reported", () => {
  const playback = new Playback();
  const stop = playback.stop();
  playback.stopFailed(stop, "offline");
  playback.observe(5000, -1, -1);
  assert.equal(playback.stopping, true);
  assert.match(playback.message, /physical power button/);
});

test("reset remains uncertain until newer idle state and cannot overwrite a later stop", () => {
  const playback = new Playback();
  const reset = playback.reset();
  playback.resetAccepted(reset, {completedAt: 1000});
  playback.observe(1000, -1, -1);
  assert.equal(playback.uncertain(), true);
  const stop = playback.stop();
  playback.resetFailed(reset, "late failure");
  assert.match(playback.message, /Sending Stop/);
  playback.stopped(stop, {completedAt: 2000});
  playback.observe(3000, -1, -1);
  assert.equal(playback.uncertain(), false);
});
