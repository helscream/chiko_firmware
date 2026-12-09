const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const html = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "actions.html"), "utf8");
const start = html.indexOf("function commandDescription(");
const end = html.indexOf("function updateRoutineNumbers(", start);
assert.ok(start >= 0 && end > start);
const context = {};
vm.runInNewContext(html.slice(start, end), context);

test("joint summaries include the current speed and handle empty inputs", () => {
  const fields = [{selectedOptions: [{textContent: "Left foot"}]}, {value: "15"}, {value: "70"}];
  const row = {dataset: {type: "joint"}, querySelectorAll: () => fields};
  assert.equal(context.commandDescription(row), "Left foot · 15° · Speed 70%");
  fields[2].value = "35";
  assert.equal(context.commandDescription(row), "Left foot · 15° · Speed 35%");
  fields[1].value = "";
  fields[2].value = "";
  assert.equal(context.commandDescription(row), "Left foot · unset · Speed unset");
});

test("eye and face summaries do not invent a speed", () => {
  const row = {dataset: {type: "eyes"}, querySelector: () => ({selectedOptions: [{textContent: "Happy"}]})};
  assert.equal(context.commandDescription(row), "Happy eyes");
  row.dataset.type = "face";
  assert.equal(context.commandDescription(row), "Happy face");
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
