const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const page = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "remote.html"), "utf8");
const helperStart = page.indexOf("function showPlaygroundButtonWaiting");
const helperEnd = page.indexOf("async function move(", helperStart);
const updateStart = page.indexOf("function updatePlaygroundActionButtons()");
const updateEnd = page.indexOf("async function refreshPlaygroundActionStatus()", updateStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart &&
  updateStart >= 0 && updateEnd > updateStart,
"Playground playback button handlers are present");
const playbackHandlers = page.slice(helperStart, helperEnd) +
  page.slice(updateStart, updateEnd);

function button(dataset) {
  return {
    dataset, disabled: false, attributes: {}, title: "", innerHTML: "",
    setAttribute(name, value) { this.attributes[name] = value; },
  };
}

function setup({runningActionIndex = -1, runningActIndex = -1, pendingRoutine = null} = {}) {
  const actionButtons = [button({runIndex: "0", actionName: "Wave"}),
    button({runIndex: "1", actionName: "Dance"})];
  const actButtons = [button({runActIndex: "0", actName: "Greeting"})];
  const faceButtons = [button({faceSlot: "2"})];
  const context = {
    actionButtons: {querySelectorAll: () => actionButtons},
    actButtons: {querySelectorAll: () => actButtons},
    faceList: {querySelectorAll: () => faceButtons},
    document: {getElementById: () => context.faceList},
    window: {ChikoIcons: {svg: action => `<svg>${action}</svg>`}},
    facePlayback: {
      active: (slot, running) => slot === running,
      uncertain: () => false,
    },
    playgroundFaces: [{slot: 2, name: "Happy", synced: true}],
    runningActionIndex, runningActIndex, pendingRoutine,
    runningFaceIndex: -1, pendingFaceIndex: -1, faceStatusFresh: true,
    pendingFaceCommand: null,
  };
  vm.runInNewContext(playbackHandlers, context);
  return {context, actionButtons, actButtons, faceButtons};
}

test("active routines disable other action and Act buttons but leave faces playable", () => {
  const state = setup({runningActionIndex: 0});
  vm.runInNewContext(
    "updatePlaygroundActionButtons(); updatePlaygroundActButtons(); updatePlaygroundFaceButtons();",
    state.context);

  assert.equal(state.actionButtons[0].dataset.action, "stop");
  assert.equal(state.actionButtons[0].disabled, false);
  assert.equal(state.actionButtons[1].disabled, true);
  assert.equal(state.actButtons[0].disabled, true);
  assert.equal(state.faceButtons[0].disabled, false);

  const actState = setup({runningActIndex: 0});
  vm.runInNewContext(
    "updatePlaygroundActionButtons(); updatePlaygroundActButtons(); updatePlaygroundFaceButtons();",
    actState.context);
  assert.equal(actState.actButtons[0].dataset.action, "stop");
  assert.equal(actState.actionButtons[0].disabled, true);
  assert.equal(actState.faceButtons[0].disabled, false);
});

test("routine transitions show a waiting spinner and lock other routines", () => {
  for (const phase of ["start", "stop"]) {
    const state = setup({
      pendingRoutine: {type: "act", index: 0, phase},
      runningActIndex: phase === "stop" ? 0 : -1,
    });
    vm.runInNewContext(
      "updatePlaygroundActionButtons(); updatePlaygroundActButtons();",
      state.context);

    assert.equal(state.actButtons[0].dataset.action, "waiting");
    assert.match(state.actButtons[0].innerHTML, /playground-spinner/);
    assert.match(state.actButtons[0].attributes["aria-label"],
      phase === "stop" ? /Stopping/ : /Starting/);
    assert.equal(state.actButtons[0].disabled, true);
    assert.equal(state.actionButtons[0].disabled, true);
    assert.equal(state.actionButtons[1].disabled, true);
  }
});
