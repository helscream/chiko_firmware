const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const publicDir = path.join(__dirname, "..", "WebServer", "public");
const actionsPage = fs.readFileSync(path.join(publicDir, "actions.html"), "utf8");
const remotePage = fs.readFileSync(path.join(publicDir, "remote.html"), "utf8");
const cloud = fs.readFileSync(path.join(publicDir, "cloud.js"), "utf8");
const defaultBindings = Array.from({length: 6}, () =>
  ({type: 0, target: "", loopCount: 1}));

test("Playground exposes Actions, Acts, Faces, and built-in defaults for all sensor sides", () => {
  assert.match(remotePage, /Choose what happens when you double-tap each side/);
  assert.match(remotePage, /<model-viewer id="gestureModel"/);
  assert.match(remotePage, /src="\/assets\/bleebloop\.glb"/);
  assert.match(remotePage, /function focusGesturePreview\(index,tap=true\)/);
  assert.match(remotePage, /data-side="top"/);
  assert.match(remotePage, /data-side="bottom"/);
  assert.match(remotePage, /gesture-model-side-target/);
  assert.doesNotMatch(remotePage, /gesture-model-highlight|gesture-side-glow/);
  assert.match(remotePage, /function gestureTargetLabel\(index,value\)/);
  assert.match(remotePage, /function selectGestureAssignment\(index,focus=true\)/);
  assert.match(remotePage, /\.gesture-model-preview model-viewer\{grid-column:1\/-1;grid-row:2/);
  assert.match(remotePage,
    /\.gesture-model-preview \.gesture-model-side\[data-side="front"\]\{grid-column:1;grid-row:1\}/);
  assert.match(remotePage, /row\.hidden=index!==activeGestureIndex/);
  assert.match(remotePage, /camera-orbit="160deg 78deg 105%"/);
  const cameraPresets = remotePage.match(/const gesturePreviewOrbits=\[[\s\S]*?\];/);
  assert.ok(cameraPresets, "3D side-view camera presets are present");
  const cameraContext = {};
  vm.runInNewContext(cameraPresets[0] +
    "\nthis.gesturePreviewOrbits=gesturePreviewOrbits;", cameraContext);
  assert.equal(cameraContext.gesturePreviewOrbits.length, 6);
  for (const orbit of cameraContext.gesturePreviewOrbits) {
    const [, theta, phi] = orbit.match(/^(-?\d+)deg (\d+)deg /);
    const angle = (Number(theta) % 90 + 90) % 90;
    const cardinalOffset = Math.min(angle, 90 - angle);
    assert.ok(cardinalOffset >= 10 && cardinalOffset <= 25,
      `${orbit} should show the selected side with a three-quarter view`);
    assert.ok(Number(phi) >= 10 && Number(phi) <= 170,
      `${orbit} should show a slight three-quarter elevation`);
  }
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
  assert.match(remotePage, /loopInput\.min="1"/);
  assert.match(remotePage, /loopInput\.max="5"/);
  assert.match(remotePage, /loopCount:parsedType===1\|\|parsedType===3/);
  assert.match(remotePage, /saveButton\.className="alarm-entry-save gesture-row-save"/);
  assert.match(remotePage, /grid-template-areas:"side target loops save"/);
  assert.match(remotePage, /\.gesture-row select\{[^}]*height:44px/);
  assert.match(remotePage, /\.gesture-loop-control\{[^}]*grid-template-rows:10px 44px/);
  assert.match(remotePage, /\.gesture-loop-control input\{[^}]*height:44px/);
  assert.match(remotePage, /\.alarm-entry-save\.is-dirty\{[^}]*box-shadow:none/);
  assert.match(remotePage, /box-shadow:var\(--shadow\)\}/);
  assert.doesNotMatch(remotePage, /id="saveGestureAssignments"/);
});

test("Action editor keeps its enable toggle tied to Playground assignments", () => {
  assert.match(actionsPage, /id="doubleTapEnabled"/);
  assert.match(actionsPage, /Assign this Action to a sensor face in Playground/);
  assert.match(actionsPage,
    /gestureEnabled:document\.getElementById\("doubleTapEnabled"\)\.checked\?"1":"0"/);
});

const gestureTargetLabelStart = remotePage.indexOf("function gestureTargetLabel(index,value)");
const gestureTargetLabelEnd = remotePage.indexOf("function updateGestureModelBadge", gestureTargetLabelStart);
assert.ok(gestureTargetLabelStart >= 0 && gestureTargetLabelEnd > gestureTargetLabelStart,
  "3D assignment target label helper is present");
const gestureTargetLabelHelper = remotePage.slice(gestureTargetLabelStart, gestureTargetLabelEnd);

test("3D sensor labels show the assigned target type and built-in behavior", () => {
  const inputs = [
    {name: "Top", defaultBehavior: "Look up"},
    {name: "Bottom", defaultBehavior: "Look down"},
    {name: "Back", defaultBehavior: "Show robot ID"},
  ];
  const context = {
    gestureData: {
      actions: [{name: "Wave"}], acts: [{name: "Celebrate"}],
      faces: [{name: "Smile", slot: 2}],
    },
    gestureInputValues: () => inputs,
  };
  vm.runInNewContext(gestureTargetLabelHelper +
    "\nthis.gestureTargetLabel = gestureTargetLabel;", context);
  assert.equal(context.gestureTargetLabel(0, "1:Wave"), "Action · Wave");
  assert.equal(context.gestureTargetLabel(0, "2:Celebrate"), "Act · Celebrate");
  assert.equal(context.gestureTargetLabel(1, "3:2"), "Face · Smile");
  assert.equal(context.gestureTargetLabel(2, "0:"), "Show robot ID");
  assert.equal(context.gestureTargetLabel(0, "3:99"), "Unavailable face");
});

function bindingValue(binding) {
  return binding.type === 1 ? `1:${binding.target}` :
    binding.type === 2 ? `2:${binding.target}` :
    binding.type === 3 ? `3:${binding.target}` : "0:";
}

const assignmentHelpersStart = remotePage.indexOf("function gestureBindingValue(binding)");
const assignmentHelpersEnd = remotePage.indexOf("function renderGestureAssignments()", assignmentHelpersStart);
const assignmentSaveStart = remotePage.indexOf("async function saveGestureAssignment(index)");
const assignmentSaveEnd = remotePage.indexOf("async function runPlaygroundShortcut", assignmentSaveStart);
assert.ok(assignmentHelpersStart >= 0 && assignmentHelpersEnd > assignmentHelpersStart &&
  assignmentSaveStart >= 0 && assignmentSaveEnd > assignmentSaveStart,
"Playground per-row save helpers are present");
const assignmentHelpers = remotePage.slice(assignmentHelpersStart, assignmentHelpersEnd) +
  remotePage.slice(assignmentSaveStart, assignmentSaveEnd);

function setupGestureForm(currentBindings, selectedValues, loopCounts) {
  const selects = selectedValues.map((value, index) => ({
    dataset: {gestureIndex: String(index)},
    value,
  }));
  const loopInputs = loopCounts.map((value, index) => ({
    dataset: {gestureIndex: String(index)},
    value: String(value),
  }));
  const statuses = selectedValues.map(() => ({textContent: ""}));
  const saveButtons = selectedValues.map(() => ({
    disabled: false, title: "", setAttribute() {},
    classList: {toggle() {}},
  }));
  const rows = selectedValues.map((value, index) => ({
    querySelector(selector) {
      if (selector.startsWith("select")) return selects[index];
      if (selector.startsWith("input")) return loopInputs[index];
      if (selector === ".gesture-row-status") return statuses[index];
      if (selector === ".gesture-row-save") return saveButtons[index];
      if (selector === ".gesture-loop-control") return {setAttribute() {}};
      throw new Error(`Unexpected selector ${selector}`);
    },
  }));
  const assignments = {
    querySelectorAll(selector) {
      if (selector === ".gesture-row") return rows;
      if (selector.startsWith("select")) return selects;
      if (selector.startsWith("input")) return loopInputs;
      return [];
    },
  };
  const form = {inert: false};
  const requests = [];
  let context;
  context = {
    gestureAssignmentPanel: form,
    gestureAssignments: assignments,
    gestureAssignmentStatus: {textContent: ""},
    gestureData: {supported: true, online: true,
      inputs: selectedValues.map((_, index) => ({name: `Sensor ${index}`}))},
    gestureBindings: currentBindings.map((binding) => ({...binding})),
    gestureAssignmentsReady: true,
    gestureInputValues: data => data.inputs,
    URLSearchParams,
    fetch: async (url, options) => {
      const body = new URLSearchParams(options.body);
      requests.push({url, options, body});
      const saved = context.gestureBindings.map((binding) => ({...binding}));
      saved[Number(body.get("index"))] = JSON.parse(body.get("binding"));
      return {ok: true, status: 200,
        json: async () => ({ok: true, bindings: saved})};
    },
    reloadGestureAssignments: async () => {},
    markGestureAssignmentsUnavailable() {},
  };
  vm.runInNewContext(assignmentHelpers +
    "\nthis.saveGestureAssignment = saveGestureAssignment;", context);
  return {form, statuses, saveButtons, requests, context,
    save: context.saveGestureAssignment};
}

test("Playground saves cross-type targets by sensor side and permits repeated targets", async () => {
  const desired = [
    "1:Wave", "2:Celebrate", "3:2", "0:", "1:Wave", "0:",
  ];
  const state = setupGestureForm(defaultBindings, desired, [2, 1, 4, 1, 3, 1]);
  await state.save(0);
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].url, "/api/playground/gestures");
  assert.equal(state.requests[0].options.method, "POST");
  assert.equal(state.requests[0].body.get("index"), "0");
  assert.deepEqual(JSON.parse(state.requests[0].body.get("binding")),
    {type: 1, target: "Wave", loopCount: 2});
  assert.deepEqual(JSON.parse(JSON.stringify(state.context.gestureBindings)), [
    {type: 1, target: "Wave", loopCount: 2},
    ...defaultBindings.slice(1).map((binding) => ({...binding})),
  ]);
  assert.equal(state.statuses[0].textContent, "Saved.");
  assert.equal(state.form.inert, false);
  await state.save(2);
  assert.equal(state.requests.length, 2);
  assert.equal(state.requests[1].body.get("index"), "2");
  assert.deepEqual(JSON.parse(state.requests[1].body.get("binding")),
    {type: 3, target: 2, loopCount: 4});
});

test("changing only an Action's loop count is saved", async () => {
  const current = defaultBindings.map((binding) => ({...binding}));
  current[0] = {type: 1, target: "Wave", loopCount: 1};
  const state = setupGestureForm(current,
    ["1:Wave", "0:", "0:", "0:", "0:", "0:"], [3, 1, 1, 1, 1, 1]);
  await state.save(0);
  assert.equal(state.requests.length, 1);
  assert.equal(JSON.parse(state.requests[0].body.get("binding")).loopCount, 3);
});

const updateBindingsStart = cloud.indexOf("  async function updateDoubleTapAssignments(form) {");
const updateBindingsEnd = cloud.indexOf("  async function deleteAction(form)", updateBindingsStart);
assert.ok(updateBindingsStart >= 0 && updateBindingsEnd > updateBindingsStart,
  "Double-tap assignment API helper is present");
const updateBindingsHelper = cloud.slice(updateBindingsStart, updateBindingsEnd);

function setupBindingsApi({
  supported = true, owned = true, currentBindings = defaultBindings,
} = {}) {
  const actions = [{name: "Wave", createdBy: owned ? "member" : "other"}];
  const acts = [{name: "Celebrate", createdBy: "member"}];
  const faceMeta = {
    slot2: {name: "Smile", revision: "face-rev", createdBy: "member"},
  };
  const config = {actions, acts, playground: {doubleTapBindings: currentBindings}};
  const state = {
    doubleTapBindingsVersion: supported ? 2 : 0,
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
    getDoubleTapBindings: () => currentBindings,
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
    {type: 1, target: "Wave", loopCount: 2},
    {type: 2, target: "Celebrate", loopCount: 5},
    {type: 3, target: 2, loopCount: 4}, {type: 0},
    {type: 0}, {type: 1, target: "Wave", loopCount: 3},
  ];
  const result = await state.update({bindings: JSON.stringify(bindings)});
  assert.equal(result.ok, true);
  assert.equal(state.writes.length, 1);
  assert.equal(state.writes[0].operation, "setDoubleTapBindings");
  assert.deepEqual(JSON.parse(JSON.stringify(state.writes[0].payload.value)), [
    {type: 1, target: "Wave", loopCount: 2},
    {type: 2, target: "Celebrate", loopCount: 1},
    {type: 3, target: 2, loopCount: 4}, {type: 0, target: "", loopCount: 1},
    {type: 0, target: "", loopCount: 1},
    {type: 1, target: "Wave", loopCount: 3},
  ]);
});

test("assignment API merges a single sensor save with the current assignments", async () => {
  const currentBindings = defaultBindings.map((binding) => ({...binding}));
  currentBindings[1] = {type: 2, target: "Celebrate", loopCount: 1};
  currentBindings[2] = {type: 3, target: 2, loopCount: 2};
  const state = setupBindingsApi({currentBindings});
  const result = await state.update({
    index: "0",
    binding: JSON.stringify({type: 1, target: "Wave", loopCount: 3}),
  });
  assert.equal(result.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(state.writes[0].payload.value)), [
    {type: 1, target: "Wave", loopCount: 3},
    {type: 2, target: "Celebrate", loopCount: 1},
    {type: 3, target: 2, loopCount: 2},
    ...defaultBindings.slice(3).map((binding) => ({...binding})),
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

test("assignment API rejects out-of-range Action and Face loop counts", async () => {
  const state = setupBindingsApi();
  const bindings = defaultBindings.map((binding) => ({...binding}));
  bindings[0] = {type: 1, target: "Wave", loopCount: 0};
  await assert.rejects(state.update({bindings: JSON.stringify(bindings)}),
    /loop count from 1 to 5/);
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
