const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "actions.html"), "utf8");
const cloud = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "cloud.js"), "utf8");
const start = html.indexOf("function commandDescription(");
const end = html.indexOf("function updateRoutineNumbers(", start);
assert.ok(start >= 0 && end > start);
const context = {};
vm.runInNewContext(html.slice(start, end), context);

test("joint summaries include speed and ease handles and handle empty inputs", () => {
  const fields = [{selectedOptions: [{textContent: "Left foot"}]}, {value: "15"},
    {value: "70"}, {value: "40"}, {value: "55"}];
  const row = {dataset: {type: "joint"}, querySelectorAll: () => fields};
  assert.equal(context.commandDescription(row),
    "Left foot · 15° · Speed 70% · Ease 40% / 55%");
  fields[2].value = "35";
  assert.equal(context.commandDescription(row),
    "Left foot · 15° · Speed 35% · Ease 40% / 55%");
  fields[1].value = "";
  fields[2].value = "";
  assert.equal(context.commandDescription(row),
    "Left foot · unset · Speed unset · Ease 40% / 55%");
});

test("eye and face summaries do not invent a speed", () => {
  const row = {dataset: {type: "eyes"}, querySelector: () => ({selectedOptions: [{textContent: "Happy"}]})};
  assert.equal(context.commandDescription(row), "Happy eyes");
  row.dataset.type = "face";
  assert.equal(context.commandDescription(row), "Happy face");
});

test("routine parsing accepts smooth joint commands and legacy commands", () => {
  const start = cloud.indexOf("function parseRoutine(value)");
  const end = cloud.indexOf("function validateImportedAction", start);
  assert.ok(start >= 0 && end > start);
  const scope = {};
  vm.runInNewContext(cloud.slice(start, end), scope);
  assert.equal(JSON.stringify(scope.parseRoutine("j:0:20:50:75:60:1")),
    JSON.stringify([{type: "joint", target: 0, angle: 20, speed: 50,
      easeIn: 75, easeOut: 60, blocking: true}]));
  assert.equal(JSON.stringify(scope.parseRoutine("j:0:20:50:75:1")),
    JSON.stringify([{type: "joint", target: 0, angle: 20, speed: 50,
      easeIn: 75, easeOut: 75, blocking: true}]));
  assert.equal(JSON.stringify(scope.parseRoutine("j:0:20:50:1")),
    JSON.stringify([{type: "joint", target: 0, angle: 20, speed: 50,
      easeIn: 0, easeOut: 0, blocking: true}]));
});

test("motion curve has zero velocity at full ease and linear velocity at zero ease", () => {
  const helperStart = html.indexOf("function motionControlValues");
  const helperEnd = html.indexOf("function makeMotionEditor", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart);
  const scope = {};
  vm.runInNewContext(html.slice(helperStart, helperEnd), scope);
  assert.equal(scope.motionDerivative(0, 100, 100), 0);
  assert.equal(scope.motionDerivative(1, 100, 100), 0);
  assert.equal(scope.motionDerivative(0, 100, 0), 0);
  assert.ok(Math.abs(scope.motionDerivative(1, 100, 0) - 1) < 1e-12);
  assert.ok(Math.abs(scope.motionDerivative(0, 0, 100) - 1) < 1e-12);
  assert.equal(scope.motionDerivative(1, 0, 100), 0);
  assert.ok(Math.abs(scope.motionDerivative(0, 0, 0) - 1) < 1e-12);
  assert.ok(Math.abs(scope.motionDerivative(1, 0, 0) - 1) < 1e-12);
  assert.equal(scope.motionProgress(0.5, 0, 0), 0.5);
  assert.equal(scope.motionProgress(0.5, 100, 100), 0.5);
});

test("routine bulk controls affect only the selected routine, including groups", () => {
  const from = html.indexOf("function setRoutineExpanded(");
  const to = html.indexOf("function initializeRoutines(", from);
  assert.ok(from >= 0 && to > from);
  const enter = {children: [{dataset: {separator: "true", collapsed: "false"}},
    {dataset: {}, open: true}]};
  const loop = {children: [{dataset: {separator: "true", collapsed: "false"}},
    {dataset: {}, open: true}]};
  const updates = [];
  const scope = {
    document: {querySelector: (selector) => selector.includes('"enter"') ? enter : loop},
    updateRoutineNumbers: (name) => updates.push(name),
    window: {ChikoSeparators: {setDetailsExpanded: (row, expanded) => { row.open = expanded; }}},
  };
  vm.runInNewContext(html.slice(from, to), scope);
  scope.setRoutineExpanded("enter", false);
  assert.equal(enter.children[0].dataset.collapsed, "true");
  assert.equal(enter.children[1].open, false);
  assert.equal(loop.children[0].dataset.collapsed, "false");
  assert.equal(loop.children[1].open, true);
  scope.setRoutineExpanded("enter", true);
  assert.equal(enter.children[0].dataset.collapsed, "false");
  assert.equal(enter.children[1].open, true);
  assert.deepEqual(updates, ["enter", "enter"]);
});
