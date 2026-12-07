const assert = require("node:assert/strict");
const { test } = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const codec = require("../WebServer/public/face-codec.js");

function editor() {
  class Element {
    constructor(id = "") {
      this.id = id; this.value = ""; this.textContent = ""; this.children = [];
      this.disabled = false; this.checked = false; this.listeners = {};
      this.dataset = {}; this.style = {}; this.attributes = {}; this.clientWidth = 320;
      this.classList = { toggle() {}, add() {}, remove() {}, contains() { return false; } };
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    dispatch(type, event = {}) {
      if (!event.target) event.target = this;
      if (!event.preventDefault) event.preventDefault = () => {};
      return this.listeners[type]?.(event);
    }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    toggleAttribute(name, enabled) {
      if (enabled) this.attributes[name] = ""; else delete this.attributes[name];
    }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    append(...children) { children.forEach((child) => this.appendChild(child)); }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    querySelectorAll() { return []; }
    getContext() {
      return { createImageData: () => ({ data: new Uint8Array(128 * 64 * 4) }),
        putImageData: (image) => { this.image = image; } };
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: 128, height: 64 }; }
    setPointerCapture() {}
    focus() {}
  }
  const elements = {};
  const document = new Element();
  document.getElementById = (id) => elements[id] ||= new Element(id);
  document.createElement = () => new Element();
  elements.previousFrames = new Element("previousFrames"); elements.previousFrames.value = "0";
  elements.nextFrames = new Element("nextFrames"); elements.nextFrames.value = "0";
  elements.brushScale = new Element("brushScale"); elements.brushScale.value = "1";
  const window = new Element();
  window.ChikoFaceCodec = codec;
  window.ChikoFacePainterTools = require("../WebServer/public/face-painter-tools.js");
  window.ChikoFaceLayers = require("../WebServer/public/face-layers.js");
  let faceList = [null, null, null, null, null, null];
  let readHandler = async () => ({ faces: faceList });
  let saveHandler = async () => ({ revision: "new" });
  let loadHandler = async () => undefined;
  let interval;
  const fetch = async (url, init) => {
    let result;
    if (url === "/api/faces") result = await readHandler();
    else if (url === "/api/faces/save") result = await saveHandler(init);
    else if (url === "/api/faces/load") result = await loadHandler();
    else throw new Error(`Unexpected request: ${url}`);
    return { ok: true, json: async () => result };
  };
  const context = { document, window, fetch, Uint8Array, URLSearchParams, confirm: () => true,
    setInterval: (fn) => { interval = fn; }, setTimeout, clearTimeout,
    performance: { now: () => 0 }, requestAnimationFrame: () => 1, cancelAnimationFrame() {} };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../WebServer/public/face-painter.js"), "utf8"), context);
  return { elements, document, window, refresh: () => interval(),
    setFaces: (faces) => { faceList = faces; },
    setRead: (handler) => { readHandler = handler; },
    setSave: (handler) => { saveHandler = handler; },
    setLoad: (result) => { loadHandler = async () => result; },
    setLoadHandler: (handler) => { loadHandler = handler; } };
}

function stroke(drawing, points) {
  drawing.dispatch("pointerdown", { pointerId: 1, button: 0, clientX: points[0][0], clientY: points[0][1] });
  for (const [clientX, clientY] of points.slice(1))
    drawing.dispatch("pointermove", { pointerId: 1, clientX, clientY });
  drawing.dispatch("pointerup", { pointerId: 1 });
}

function pixel(drawing, x, y) { return drawing.image.data[(y * 128 + x) * 4 + 1]; }
function selectedFrame(elements) {
  return elements.timelineTrack.children.find((child) =>
    child.className === "timeline-frame" && child.children[0].attributes["aria-pressed"] === "true");
}

test("undo and redo group strokes and restore frame edits, names, and selection", () => {
  const { elements: e, document } = editor();
  assert.equal(e.undo.disabled, true);
  stroke(e.drawing, [[1, 1], [3, 1]]);
  assert.equal(pixel(e.drawing, 2, 1), 184);
  e.undo.dispatch("click");
  assert.equal(pixel(e.drawing, 1, 1), 0);
  assert.equal(pixel(e.drawing, 3, 1), 0);
  assert.equal(e.redo.disabled, false);
  stroke(e.drawing, [[1, 1]]);
  e.undo.dispatch("click");
  e.redo.dispatch("click");
  assert.equal(pixel(e.drawing, 1, 1), 184);
  assert.equal(pixel(e.drawing, 3, 1), 0);
  e.undo.dispatch("click");
  e.eraseTool.dispatch("click");
  stroke(e.drawing, [[1, 1]]);
  assert.equal(e.redo.disabled, false);
  e.redo.dispatch("click");
  e.drawTool.dispatch("click");
  selectedFrame(e).children[1].children[2].dispatch("click");
  let duration = selectedFrame(e).children[1].children[1];
  duration.value = "500"; duration.dispatch("change");
  e.faceName.value = "Happy"; e.faceName.dispatch("input");
  e.undo.dispatch("click");
  assert.equal(e.faceName.value, "");
  e.undo.dispatch("click");
  assert.equal(selectedFrame(e).children[1].children[1].value, "200");
  e.undo.dispatch("click");
  assert.equal(e.timelineTrack.children.filter((child) => child.className === "timeline-frame").length, 1);
  e.redo.dispatch("click");
  assert.equal(e.timelineTrack.children.filter((child) => child.className === "timeline-frame").length, 2);
  document.dispatch("keydown", { ctrlKey: true, key: "z" });
  assert.equal(e.timelineTrack.children.filter((child) => child.className === "timeline-frame").length, 1);
  document.dispatch("keydown", { ctrlKey: true, shiftKey: true, key: "Z" });
  assert.equal(e.timelineTrack.children.filter((child) => child.className === "timeline-frame").length, 2);
  e.addLoopFrame.dispatch("click");
  assert.equal(e.redo.disabled, true);
});

test("history preserves saved state and edits made while saving", async () => {
  const { elements: e, window, setSave } = editor();
  e.faceName.value = "Face"; e.faceName.dispatch("input");
  let finishSave;
  setSave(() => new Promise((resolve) => { finishSave = resolve; }));
  const saving = e.saveFace.dispatch("click");
  stroke(e.drawing, [[4, 4]]);
  finishSave({ revision: "r1" });
  await saving;
  assert.match(e.status.textContent, /newer edits/);
  e.undo.dispatch("click");
  const cleanEvent = { preventDefault() { this.prevented = true; } };
  window.dispatch("beforeunload", cleanEvent);
  assert.equal(cleanEvent.prevented, undefined);
  e.redo.dispatch("click");
  const dirtyEvent = { preventDefault() { this.prevented = true; } };
  window.dispatch("beforeunload", dirtyEvent);
  assert.equal(dirtyEvent.prevented, true);
  e.newFace.dispatch("click");
  assert.equal(e.undo.disabled, true);
  assert.equal(e.redo.disabled, true);
});

test("reverting an edit while saving leaves the saved version clean", async () => {
  const { elements: e, window, setSave } = editor();
  e.faceName.value = "Face"; e.faceName.dispatch("input");
  let finishSave;
  setSave(() => new Promise((resolve) => { finishSave = resolve; }));
  const saving = e.saveFace.dispatch("click");
  stroke(e.drawing, [[4, 4]]);
  e.undo.dispatch("click");
  finishSave({ revision: "r1" });
  await saving;
  const event = { preventDefault() { this.prevented = true; } };
  window.dispatch("beforeunload", event);
  assert.equal(event.prevented, undefined);
  assert.doesNotMatch(e.status.textContent, /newer edits/);
});

test("frame overlays are editor-only and do not change saved frames or dirty state", async () => {
  const { elements: e, window, setSave } = editor();
  e.faceName.value = "Face"; e.faceName.dispatch("input");
  stroke(e.drawing, [[5, 5]]);
  e.addLoopFrame.dispatch("click");
  e.previousFrames.value = "1"; e.previousFrames.dispatch("input");
  assert.ok(e.drawing.image.data[(5 * 128 + 5) * 4] > 0);
  let savedFace;
  setSave(async (init) => {
    savedFace = JSON.parse(init.body.get("face"));
    return {revision: "r1"};
  });
  await e.saveFace.dispatch("click");
  assert.equal(codec.decode(codec.fromBase64(savedFace.frames[1])).some(Boolean), false);
  e.previousFrames.value = "0"; e.previousFrames.dispatch("input");
  const event = { preventDefault() { this.prevented = true; } };
  window.dispatch("beforeunload", event);
  assert.equal(event.prevented, undefined);
});

test("reassigned frame is saved in its new routine with its pixels and duration", async () => {
  const { elements: e, setSave } = editor();
  e.faceName.value = "Face"; e.faceName.dispatch("input");
  stroke(e.drawing, [[5, 5]]);
  const duration = selectedFrame(e).children[1].children[1];
  duration.value = "350"; duration.dispatch("change");
  const routine = selectedFrame(e).children[1].children[0];
  routine.value = "0"; routine.dispatch("change");
  let savedFace;
  setSave(async (init) => {
    savedFace = JSON.parse(init.body.get("face"));
    return {revision: "r1"};
  });
  await e.saveFace.dispatch("click");
  assert.deepEqual(savedFace.counts, [1, 0, 0]);
  assert.deepEqual(savedFace.durations, [350]);
  const pixels = codec.decode(codec.fromBase64(savedFace.frames[0]));
  assert.ok(pixels[5 * 16] & (1 << 5));
});

test("slot list displays each saved face's sync status and refreshes it", async () => {
  const { elements: e, setFaces, refresh } = editor();
  setFaces([{ name: "One", synced: true, canModify: true },
    { name: "Two", synced: false, canModify: true }, null, null, null, null]);
  await refresh();
  assert.match(e.slot.children[0].textContent, /One.*Synced/);
  assert.match(e.slot.children[1].textContent, /Two.*Pending sync/);
  assert.match(e.slot.children[2].textContent, /Empty/);
  assert.equal(e.faceSyncList.children.length, 2);
  assert.equal(e.faceSyncList.children[0].children[1].attributes["aria-label"], "Synced");
  assert.equal(e.faceSyncList.children[1].children[1].attributes["aria-label"], "Pending sync");
  e.faceSyncList.children[1].children[0].dispatch("click");
  assert.equal(e.slot.value, "1");
  e.slot.value = "1"; e.slot.dispatch("change");
  assert.match(e.syncStatus.textContent, /waiting/);
  setFaces([{ name: "One", synced: true, canModify: true },
    { name: "Two", synced: true, canModify: true }, null, null, null, null]);
  await refresh();
  assert.equal(e.slot.value, "1");
  assert.match(e.slot.children[1].textContent, /Synced/);
  assert.equal(e.faceSyncList.children[1].children[1].attributes["aria-label"], "Synced");
  assert.match(e.syncStatus.textContent, /offline playback/);
});

test("loading a face clears undo history", async () => {
  const { elements: e, setLoad } = editor();
  stroke(e.drawing, [[1, 1]]);
  const pixels = new Uint8Array(codec.BYTES);
  pixels[0] = 1;
  setLoad({ meta: { name: "Loaded", counts: [0, 1, 0], durations: [200], revision: "r1" },
    frames: { frame0: codec.toBase64(codec.encode(pixels)) } });
  await e.loadFace.dispatch("click");
  assert.equal(e.faceName.value, "Loaded");
  assert.equal(pixel(e.drawing, 0, 0), 184);
  assert.equal(e.undo.disabled, true);
});

test("loading does not overwrite a shape started while the request is pending", async () => {
  const { elements: e, setLoadHandler } = editor();
  let finishLoad;
  setLoadHandler(() => new Promise((resolve) => { finishLoad = resolve; }));
  const loading = e.loadFace.dispatch("click");
  e.lineTool.dispatch("click");
  stroke(e.drawing, [[10, 10], [20, 10]]);
  const pixels = new Uint8Array(codec.BYTES);
  finishLoad({ meta: { name: "Loaded", counts: [0, 1, 0], durations: [200], revision: "r1" },
    frames: { frame0: codec.toBase64(codec.encode(pixels)) } });
  await loading;
  assert.match(e.status.textContent, /editor changed while loading/);
  assert.equal(e.shapeActions.hidden, false);
  e.applyShape.dispatch("click");
  assert.equal(pixel(e.drawing, 15, 10), 184);
});

test("sync refresh does not display stale or out-of-order results", async () => {
  const { elements: e, setRead, refresh } = editor();
  await refresh();
  let finishOld;
  setRead(() => new Promise((resolve) => { finishOld = resolve; }));
  const oldRefresh = refresh();
  setRead(async () => ({ faces: [{ name: "Latest", synced: true, canModify: true }, null, null, null, null, null] }));
  await refresh();
  finishOld({ faces: [{ name: "Old", synced: false }, null, null, null, null, null] });
  await oldRefresh;
  assert.match(e.slot.children[0].textContent, /Latest.*Synced/);
  setRead(async () => { throw new Error("Offline"); });
  await refresh();
  assert.match(e.slot.children[0].textContent, /Sync status unavailable/);
  assert.equal(e.faceSyncList.children[0].children[1].attributes["aria-label"], "Sync status unavailable");
  assert.match(e.syncStatus.textContent, /unavailable/);
  assert.match(e.status.textContent, /Offline/);
});

test("legacy layer opacity is ignored and saved layers remain opaque", async () => {
  const { elements: e, setLoad, setSave } = editor();
  const bits = new Uint8Array(codec.BYTES);
  bits[0] = 1;
  const layerCodec = require("../WebServer/public/face-layers.js");
  setLoad({ meta: { name: "Old", counts: [0, 1, 0], durations: [200], revision: "r1" },
    frames: { frame0: codec.toBase64(codec.encode(bits)),
      layerMeta: layerCodec.encodeMeta([{ name: "Old layer", alpha: 0.1, visible: true }]),
      layers0: layerCodec.encodeFrame(codec, [bits]) } });
  await e.loadFace.dispatch("click");
  assert.equal(pixel(e.drawing, 0, 0), 184);
  assert.equal(e.layers.children[0].children.length, 3);
  let savedFace;
  setSave(async (init) => {
    savedFace = JSON.parse(init.body.get("face"));
    return { revision: "r2" };
  });
  await e.saveFace.dispatch("click");
  assert.equal(layerCodec.decodeMeta(savedFace.layerMeta)[0].alpha, 1);
});
