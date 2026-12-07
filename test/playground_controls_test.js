const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const page = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "remote.html"), "utf8");
const start = page.indexOf('controlSettingsForm.addEventListener("submit"');
const end = page.indexOf("function renderPlaygroundActs()", start);
assert.ok(start >= 0 && end > start, "Playground settings handler is present");
const submitHandler = page.slice(start, end);

function setup(failingPath) {
  const directions = {
    forward: "act:Dance", left: "action:Wave", right: "", backward: "",
  };
  const shortcuts = [
    {label: " Dance ", target: "3:Dance"},
    {label: "Blink", target: "2:7"},
    {label: "Wave", target: "1:Wave"},
  ];
  const rows = shortcuts.map((entry, index) => ({
    querySelector(selector) {
      if (selector === `#shortcutLabel${index}`) return {value: entry.label};
      if (selector === `#shortcutTarget${index}`) return {value: entry.target};
      throw new Error(`Unexpected selector ${selector}`);
    },
  }));
  const saveButton = {};
  const form = {
    querySelector: () => saveButton,
    addEventListener(type, handler) {
      assert.equal(type, "submit");
      this.submit = handler;
    },
  };
  const status = {};
  const requests = [];
  let editing = true;
  const context = {
    controlSettingsForm: form, controlSettingsReady: true,
    editControls: {}, cancelControls: {}, controlSettingsStatus: status,
    directionPadOrder: Object.keys(directions), URLSearchParams,
    document: {getElementById: id => ({value: directions[id.slice("directionAction_".length)]})},
    playgroundShortcuts: {querySelectorAll: () => rows},
    playgroundActions: [], playgroundActs: [],
    saveButtonSettings: async (target, body) => {
      requests.push({target, values: Object.fromEntries(body)});
      if (target === failingPath) throw new Error("Save failed");
    },
    loadDirectionPadSettings: async () => {},
    loadPlaygroundButtonSettings: async () => {},
    setEditingControls: value => { editing = value; },
  };
  vm.runInNewContext(submitHandler, context);
  return {form, requests, status, saveButton, editing: () => editing};
}

test("saving controls preserves direction, Act, action and eye assignments", async () => {
  const state = setup();
  await state.form.submit({preventDefault() {}});
  assert.deepEqual(state.requests.map(request => request.target),
    ["/api/playground/dpad", "/api/playground/buttons"]);
  const [directions, buttons] = state.requests.map(request => request.values);
  assert.equal(directions.type0, "3");
  assert.equal(directions.actionName0, "Dance");
  assert.equal(directions.type1, "1");
  assert.equal(directions.actionName1, "Wave");
  assert.equal(buttons.label0, "Dance");
  assert.equal(buttons.actName0, "Dance");
  assert.equal(buttons.actionName0, "");
  assert.equal(buttons.eyeTarget1, "7");
  assert.equal(buttons.actionName2, "Wave");
  assert.equal(state.editing(), false);
  assert.equal(state.status.textContent, "Button settings saved.");
  assert.equal(state.saveButton.disabled, false);
});

test("a partial save reports the failure and keeps editing open", async () => {
  const state = setup("/api/playground/buttons");
  await state.form.submit({preventDefault() {}});
  assert.match(state.status.textContent, /Direction pad saved, but extra buttons were not: Save failed/);
  assert.equal(state.editing(), true);
  assert.equal(state.saveButton.disabled, false);
});
