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
      this.classList = { toggle() {} };
    }
    addEventListener(type, handler) { this.listeners[type] = handler; }
    dispatch(type, event = {}) {
      if (!event.target) event.target = this;
      if (!event.preventDefault) event.preventDefault = () => {};
      return this.listeners[type]?.(event);
    }
    setAttribute() {}
    replaceChildren() { this.children = []; }
    appendChild(child) { this.children.push(child); }
    getContext() {
      return { createImageData: () => ({ data: new Uint8Array(128 * 64 * 4) }),
        putImageData: (image) => { this.image = image; } };
    }
    getBoundingClientRect() { return { left: 0, top: 0, width: 128, height: 64 }; }
    setPointerCapture() {}
  }
  const elements = {};
  const document = new Element();
  document.getElementById = (id) => elements[id] ||= new Element(id);
  document.createElement = () => new Element();
  elements.phase = new Element("phase"); elements.phase.value = "1";
  elements.duration = new Element("duration"); elements.duration.value = "200";
  const window = new Element();
  window.ChikoFaceCodec = codec;
  let faceList = [null, null, null, null, null, null];
  let readHandler = async () => ({ faces: faceList });
  let saveHandler = async () => ({ revision: "new" });
  let loadResult;
  let interval;
  const fetch = async (url) => {
    let result;
    if (url === "/api/faces") result = await readHandler();
    else if (url === "/api/faces/save") result = await saveHandler();
    else if (url === "/api/faces/load") result = loadResult;
    else throw new Error(`Unexpected request: ${url}`);
    return { ok: true, json: async () => result };
  };
  const context = { document, window, fetch, Uint8Array, URLSearchParams, confirm: () => true,
    setInterval: (fn) => { interval = fn; }, setTimeout, clearTimeout };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "../WebServer/public/face-painter.js"), "utf8"), context);
  return { elements, document, window, refresh: () => interval(),
    setFaces: (faces) => { faceList = faces; },
    setRead: (handler) => { readHandler = handler; },
    setSave: (handler) => { saveHandler = handler; },
    setLoad: (result) => { loadResult = result; } };
}

function stroke(drawing, points) {
  drawing.dispatch("pointerdown", { pointerId: 1, button: 0, clientX: points[0][0], clientY: points[0][1] });
  for (const [clientX, clientY] of points.slice(1))
    drawing.dispatch("pointermove", { pointerId: 1, clientX, clientY });
  drawing.dispatch("pointerup", { pointerId: 1 });
}

function pixel(drawing, x, y) { return drawing.image.data[(y * 128 + x) * 4]; }

test("undo and redo group strokes and restore frame edits, names, and selection", () => {
  const { elements: e, document } = editor();
  assert.equal(e.undo.disabled, true);
  stroke(e.drawing, [[1, 1], [3, 1]]);
  assert.equal(pixel(e.drawing, 2, 1), 255);
  e.undo.dispatch("click");
  assert.equal(pixel(e.drawing, 1, 1), 0);
  assert.equal(pixel(e.drawing, 3, 1), 0);
  assert.equal(e.redo.disabled, false);
  stroke(e.drawing, [[1, 1]]);
  e.undo.dispatch("click");
  e.redo.dispatch("click");
  assert.equal(pixel(e.drawing, 1, 1), 255);
  assert.equal(pixel(e.drawing, 3, 1), 0);
  e.undo.dispatch("click");
  e.eraseTool.dispatch("click");
  stroke(e.drawing, [[1, 1]]);
  assert.equal(e.redo.disabled, false);
  e.redo.dispatch("click");
  e.drawTool.dispatch("click");
  e.duplicateFrame.dispatch("click");
  e.duration.value = "500"; e.duration.dispatch("change");
  e.faceName.value = "Happy"; e.faceName.dispatch("input");
  e.undo.dispatch("click");
  assert.equal(e.faceName.value, "");
  e.undo.dispatch("click");
  assert.equal(e.duration.value, "200");
  e.undo.dispatch("click");
  assert.equal(e.frames.children.length, 1);
  e.redo.dispatch("click");
  assert.equal(e.frames.children.length, 2);
  document.dispatch("keydown", { ctrlKey: true, key: "z" });
  assert.equal(e.frames.children.length, 1);
  document.dispatch("keydown", { ctrlKey: true, shiftKey: true, key: "Z" });
  assert.equal(e.frames.children.length, 2);
  e.addFrame.dispatch("click");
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

test("slot list displays each saved face's sync status and refreshes it", async () => {
  const { elements: e, setFaces, refresh } = editor();
  setFaces([{ name: "One", synced: true, canModify: true },
    { name: "Two", synced: false, canModify: true }, null, null, null, null]);
  await refresh();
  assert.match(e.slot.children[0].textContent, /One.*Synced/);
  assert.match(e.slot.children[1].textContent, /Two.*Pending sync/);
  assert.match(e.slot.children[2].textContent, /Empty/);
  e.slot.value = "1"; e.slot.dispatch("change");
  assert.match(e.syncStatus.textContent, /waiting/);
  setFaces([{ name: "One", synced: true, canModify: true },
    { name: "Two", synced: true, canModify: true }, null, null, null, null]);
  await refresh();
  assert.equal(e.slot.value, "1");
  assert.match(e.slot.children[1].textContent, /Synced/);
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
  assert.equal(pixel(e.drawing, 0, 0), 255);
  assert.equal(e.undo.disabled, true);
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
  assert.match(e.syncStatus.textContent, /unavailable/);
  assert.match(e.status.textContent, /Offline/);
});
