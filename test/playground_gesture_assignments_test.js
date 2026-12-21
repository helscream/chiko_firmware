const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const publicDir = path.join(__dirname, "..", "WebServer", "public");
const actionsPage = fs.readFileSync(path.join(publicDir, "actions.html"), "utf8");
const remotePage = fs.readFileSync(path.join(publicDir, "remote.html"), "utf8");
const cloud = fs.readFileSync(path.join(publicDir, "cloud.js"), "utf8");
const defaultBindings = Array.from({length: 6}, () => ({type: 0, target: ""}));

test("Playground exposes Actions, Acts, Faces, and built-in defaults for all sensor sides", () => {
  assert.match(remotePage, /Choose what happens when you double-tap each sensor side/);
  assert.match(remotePage, /\.gesture-grid\{[^}]*grid-template-columns:1fr/);
  assert.match(remotePage, /\.gesture-row\{[^}]*grid-template-columns:minmax\(0,.8fr\)/);
  assert.match(remotePage, /info\.className="gesture-info"/);
  assert.match(remotePage, /new Option\(input\.defaultBehavior,"0:"\)/);
  assert.doesNotMatch(remotePage, /new Option\("Built-in default/);
  for (const [sensor, behavior] of [
    ["Top", "Look up"], ["Bottom", "Look down"], ["Left", "Show clock"],
    ["Right", "Show Wi-Fi"], ["Back", "Show robot ID"],
    ["Front", "Start built-in dance"],
  ]) {
    assert.match(remotePage, new RegExp(`name:"${sensor}",defaultBehavior:"${behavior}"`));
  }
  assert.match(remotePage, /actionGroup\.label="Actions"/);
  assert.match(remotePage, /actGroup\.label="Acts"/);
  assert.match(remotePage, /faceGroup\.label="Faces"/);
});

test("Action editor keeps its enable toggle tied to Playground assignments", () => {
  assert.match(actionsPage, /id="doubleTapEnabled"/);
  assert.match(actionsPage, /Assign this Action to a sensor face in Playground/);
  assert.match(actionsPage,
    /gestureEnabled:document\.getElementById\("doubleTapEnabled"\)\.checked\?"1":"0"/);
});

function bindingValue(binding) {
  return binding.type === 1 ? `1:${binding.target}` :
    binding.type === 2 ? `2:${binding.target}` :
    binding.type === 3 ? `3:${binding.target}` : "0:";
}

function setupGestureForm(currentBindings, selectedValues) {
  const selects = selectedValues.map((value, index) => ({
    dataset: {gestureIndex: String(index)},
    value,
  }));
  const form = {
    inert: false,
    addEventListener(type, handler) {
      assert.equal(type, "submit");
      this.submit = handler;
    },
  };
  const status = {};
  const saveButton = {};
  const requests = [];
  const context = {
    gestureAssignmentForm: form,
    gestureAssignments: {querySelectorAll: () => selects},
    gestureAssignmentStatus: status,
    saveGestureAssignments: saveButton,
    gestureData: {supported: true, online: true},
    gestureBindings: currentBindings,
    gestureAssignmentsReady: true,
    gestureBindingValue: bindingValue,
    URLSearchParams,
    fetch: async (url, options) => {
      requests.push({url, options});
      return {ok: true, status: 200, json: async () => ({ok: true})};
    },
    reloadGestureAssignments: async () => {},
    markGestureAssignmentsUnavailable() {},
  };
  const start = remotePage.indexOf('gestureAssignmentForm.addEventListener("submit"');
  const end = remotePage.indexOf("async function runPlaygroundShortcut", start);
  assert.ok(start >= 0 && end > start, "Playground gesture save handler is present");
  vm.runInNewContext(remotePage.slice(start, end), context);
  return {form, status, saveButton, requests};
}

test("Playground saves cross-type targets by sensor side and permits repeated targets", async () => {
  const desired = [
    "1:Wave", "2:Celebrate", "3:2", "0:", "1:Wave", "0:",
  ];
  const state = setupGestureForm(defaultBindings, desired);
  await state.form.submit({preventDefault() {}});
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].url, "/api/playground/gestures");
  assert.equal(state.requests[0].options.method, "POST");
  const body = new URLSearchParams(state.requests[0].options.body);
  assert.deepEqual(JSON.parse(body.get("bindings")), [
    {type: 1, target: "Wave"}, {type: 2, target: "Celebrate"},
    {type: 3, target: 2}, {type: 0, target: ""},
    {type: 1, target: "Wave"}, {type: 0, target: ""},
  ]);
  assert.equal(state.status.textContent, "Double-tap assignments saved.");
  assert.equal(state.form.inert, false);
});

const updateBindingsStart = cloud.indexOf("  async function updateDoubleTapAssignments(form) {");
const updateBindingsEnd = cloud.indexOf("  async function deleteAction(form)", updateBindingsStart);
assert.ok(updateBindingsStart >= 0 && updateBindingsEnd > updateBindingsStart,
  "Double-tap assignment API helper is present");
const updateBindingsHelper = cloud.slice(updateBindingsStart, updateBindingsEnd);

function setupBindingsApi({supported = true, owned = true} = {}) {
  const actions = [{name: "Wave", createdBy: owned ? "member" : "other"}];
  const acts = [{name: "Celebrate", createdBy: "member"}];
  const faceMeta = {
    slot2: {name: "Smile", revision: "face-rev", createdBy: "member"},
  };
  const config = {actions, acts, playground: {doubleTapBindings: defaultBindings}};
  const state = {
    doubleTapBindingsVersion: supported ? 1 : 0,
    lastSeen: Date.now(),
    faceStorageVersion: 1,
    faceRevisions: {slot2: "face-rev"},
  };
  const writes = [];
  const context = {
    doubleTapInputCount: 6,
    getAccess: async () => ({role: "member", owner: "owner"}),
    getConfig: async () => config,
    getState: async () => state,
    hasFreshRobotState: (robotState) => {
      const age = Date.now() - Number(robotState?.lastSeen);
      return age >= -45000 && age < 45000;
    },
    getDoubleTapBindings: () => defaultBindings,
    doubleTapTarget(binding) {
      if (binding.type === 1) return actions.find((item) => item.name === binding.target) || null;
      if (binding.type === 2) return acts.find((item) => item.name === binding.target) || null;
      if (binding.type === 3) return faceMeta[`slot${binding.target}`] || null;
      return null;
    },
    canModify(item) {
      return item.createdBy === "member";
    },
    root: {child: () => ({once: async () => ({val: () => faceMeta})})},
    updateRobotData: async (operation, payload) => {
      writes.push({operation, payload});
      return {ok: true};
    },
  };
  vm.runInNewContext(updateBindingsHelper +
    "\nthis.updateDoubleTapAssignments = updateDoubleTapAssignments;", context);
  return {update: context.updateDoubleTapAssignments, writes};
}

test("assignment API accepts every target type and persists the six-face map", async () => {
  const state = setupBindingsApi();
  const bindings = [
    {type: 1, target: "Wave"}, {type: 2, target: "Celebrate"},
    {type: 3, target: 2}, {type: 0}, {type: 0}, {type: 1, target: "Wave"},
  ];
  const result = await state.update({bindings: JSON.stringify(bindings)});
  assert.equal(result.ok, true);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].operation, "setDoubleTapBindings");
  assert.deepEqual(JSON.parse(JSON.stringify(state.writes[0].payload.value)), [
    {type: 1, target: "Wave"}, {type: 2, target: "Celebrate"},
    {type: 3, target: 2}, {type: 0, target: ""},
    {type: 0, target: ""}, {type: 1, target: "Wave"},
  ]);
});

test("assignment API rejects unsupported firmware and content the member cannot edit", async () => {
  const unsupported = setupBindingsApi({supported: false});
  await assert.rejects(unsupported.update({bindings: JSON.stringify(defaultBindings)}),
    /firmware that supports double-tap assignments/);

  const unowned = setupBindingsApi({owned: false});
  const bindings = defaultBindings.map((binding) => ({...binding}));
  bindings[0] = {type: 1, target: "Wave"};
  await assert.rejects(unowned.update({bindings: JSON.stringify(bindings)}),
    /content you created/);
});

const actionSaveStart = cloud.indexOf("  async function updateAction(form) {");
const actionSaveEnd = cloud.indexOf("  async function updateDoubleTapAssignments(form)", actionSaveStart);
assert.ok(actionSaveStart >= 0 && actionSaveEnd > actionSaveStart);
const actionSaveHelper = cloud.slice(actionSaveStart, actionSaveEnd);

test("disabling an Action in its editor clears its Playground target", async () => {
  const bindings = defaultBindings.map((binding) => ({...binding}));
  bindings[2] = {type: 1, target: "Wave"};
  const writes = [];
  const context = {
    configCache: {},
    getConfig: async () => ({
      actions: [{name: "Wave", gestureFace: -1}],
      playground: {doubleTapBindings: bindings},
    }),
    getDoubleTapBindings: (config) => config.playground.doubleTapBindings,
    parseRoutine: () => [],
    getSettings: () => ({jointMaxAngles: [90, 90, 90, 90]}),
    root: {child: () => ({once: async () => ({val: () => ({})})})},
    updateRobotData: async (operation, payload) => {
      writes.push({operation, payload});
      return {ok: true};
    },
    validateAction() {},
    window: {ChikoSeparators: {parse() {}}},
  };
  vm.runInNewContext(actionSaveHelper + "\nthis.updateAction = updateAction;", context);
  await context.updateAction({
    index: "0", name: "Wave", gestureEnabled: "0",
    enter: "[]", loop: "[]", exit: "[]",
  });
  assert.equal(writes[0].operation, "setDoubleTapBindings");
  assert.equal(writes[0].payload.value[2].type, 0);
  assert.equal(writes[1].operation, "putAction");
  assert.equal(writes[1].payload.item.gestureFace, -1);
});
