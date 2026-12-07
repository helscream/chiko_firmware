const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function editor() {
  let now = 0, nextId = 1;
  const timers = new Map(), animations = new Map(), elements = new Map();
  class Element {
    constructor(tag = "div") {
      this.tag = tag;
      this.children = [];
      this.handlers = {};
      this.style = {};
      this.dataset = {};
      this.value = "";
      this.hidden = false;
      this.scrollLeft = 0;
      this.clientWidth = 320;
      this.attributes = {};
      const classes = new Set();
      this.classList = {
        add: name => classes.add(name),
        remove: name => classes.delete(name),
        contains: name => classes.has(name),
        toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
      };
    }
    addEventListener(type, handler) { this.handlers[type] = handler; }
    fire(type, event = {}) { this.handlers[type]?.(event); }
    appendChild(child) { child.parentElement = this; this.children.push(child); return child; }
    append(...children) { children.forEach(child => this.appendChild(child)); }
    replaceChildren(...children) { this.children = []; this.append(...children); }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    toggleAttribute(name, enabled) {
      if (enabled) this.attributes[name] = "";
      else delete this.attributes[name];
    }
    querySelectorAll(selector) {
      return selector === ".is-playing" ? this.children.filter(child => child.classList.contains("is-playing")) : [];
    }
    getContext() {
      return {createImageData: (w, h) => ({data: new Uint8Array(w * h * 4)}),
        putImageData: image => { this.image = image; }};
    }
    setPointerCapture() {}
    getBoundingClientRect() {
      if (this.tag === "canvas") return {left: 0, top: 0, right: 128, bottom: 64, width: 128, height: 64};
      if (!this.parentElement) return {left: 0, width: parseFloat(this.style.width) || 320};
      const siblings = this.parentElement.children.filter(child => child.className === "timeline-frame");
      const total = siblings.reduce((sum, child) => sum + parseFloat(child.style.flex), 0);
      const width = parseFloat(this.parentElement.style.width) || 320;
      let left = 0;
      for (const child of siblings) {
        const cellWidth = width * parseFloat(child.style.flex) / total;
        if (child === this) return {left, width: cellWidth};
        left += cellWidth;
      }
      return {left: 0, width};
    }
  }
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  get("phase").value = "1";
  get("duration").value = "200";
  get("drawing").tag = "canvas";
  get("brushScale").value = "1";
  const document = {getElementById: get, createElement: tag => new Element(tag), addEventListener() {}};
  const context = {
    document, Uint8Array, URLSearchParams, console,
    window: {ChikoFaceCodec: require("../WebServer/public/face-codec.js"),
      ChikoFacePainterTools: require("../WebServer/public/face-painter-tools.js"), addEventListener() {}},
    fetch: () => new Promise(() => {}),
    performance: {now: () => now},
    setTimeout: (callback, delay) => {
      const id = nextId++; timers.set(id, {callback, time: now + delay}); return id;
    },
    clearTimeout: id => timers.delete(id),
    setInterval() {},
    requestAnimationFrame: callback => { const id = nextId++; animations.set(id, callback); return id; },
    cancelAnimationFrame: id => animations.delete(id),
  };
  vm.runInNewContext(fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "face-painter.js"), "utf8"), context);
  function animate() {
    const callbacks = [...animations.values()];
    animations.clear();
    callbacks.forEach(callback => callback(now));
  }
  function advance(milliseconds) {
    const target = now + milliseconds;
    while (true) {
      const due = [...timers.entries()].sort((a, b) => a[1].time - b[1].time)[0];
      if (!due || due[1].time > target) break;
      now = due[1].time;
      animate();
      timers.delete(due[0]);
      due[1].callback();
    }
    now = target;
    animate();
  }
  function changeDuration(value) {
    get("duration").value = String(value);
    get("duration").fire("change");
  }
  function addFrame(phase, duration) {
    get("phase").value = String(phase);
    get("phase").fire("change");
    get("addFrame").fire("click");
    changeDuration(duration);
  }
  const frames = () => get("timelineTrack").children.filter(child => child.className === "timeline-frame");
  const playhead = () => get("timelineTrack").children.find(child => child.className === "timeline-playhead");
  return {get, advance, changeDuration, addFrame, frames, playhead};
}

test("timeline follows preview frames, loops, and uses the preview snapshot", () => {
  const ui = editor();
  ui.changeDuration(600);
  ui.addFrame(0, 400);
  ui.addFrame(2, 300);
  assert.deepEqual(ui.frames().map(frame => frame.attributes["aria-label"]),
    ["Enter frame 1, 400 milliseconds", "Loop frame 1, 600 milliseconds", "Exit frame 1, 300 milliseconds"]);
  ui.get("previewStart").fire("click");
  ui.advance(200);
  assert.ok(parseFloat(ui.playhead().style.left) > 0);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  ui.advance(400);
  assert.equal(ui.frames()[1].classList.contains("is-playing"), true);
  const beforeLoop = parseFloat(ui.playhead().style.left);
  ui.advance(500);
  assert.ok(parseFloat(ui.playhead().style.left) < beforeLoop);
  ui.changeDuration(700);
  assert.match(ui.frames()[2].attributes["aria-label"], /300 milliseconds/);
  ui.get("previewStop").fire("click");
  assert.equal(ui.frames()[2].classList.contains("is-playing"), true);
  ui.advance(300);
  assert.equal(ui.playhead().hidden, true);
  assert.match(ui.frames()[2].attributes["aria-label"], /700 milliseconds/);
});

test("enter-only preview holds its final frame until exit", () => {
  const ui = editor();
  ui.get("deleteFrame").fire("click");
  ui.addFrame(0, 200);
  ui.get("previewStart").fire("click");
  ui.advance(500);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  assert.equal(ui.playhead().hidden, false);
  ui.get("previewStop").fire("click");
  assert.equal(ui.playhead().hidden, true);
});

test("frame overlays follow timeline order, fade with distance, and stay out of playback", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const draw = x => {
    drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: x + .5, clientY: 1.5, preventDefault() {}});
    drawing.fire("pointerup", {pointerId: 1});
  };
  const color = (canvas, x) => Array.from(canvas.image.data.slice((128 + x) * 4, (128 + x) * 4 + 3));
  draw(10); draw(30);
  ui.addFrame(0, 200); draw(1);
  ui.addFrame(0, 200); draw(2); draw(30); draw(40);
  ui.addFrame(2, 200); draw(3); draw(40);
  ui.addFrame(2, 200); draw(4);
  ui.get("phase").value = "1"; ui.get("phase").fire("change");
  ui.get("previousFrames").value = "2"; ui.get("previousFrames").fire("input");
  ui.get("nextFrames").value = "2"; ui.get("nextFrames").fire("input");
  assert.equal(ui.get("previousFramesValue").textContent, "2");
  assert.equal(ui.get("nextFramesValue").textContent, "2");
  const previous = color(drawing, 2), older = color(drawing, 1);
  const next = color(drawing, 3), later = color(drawing, 4);
  assert.ok(previous[0] > previous[2] && previous[0] > older[0]);
  assert.ok(next[2] > next[0] && next[2] > later[2]);
  assert.deepEqual(color(drawing, 30), [0, 184, 230]);
  assert.ok(color(drawing, 40)[0] > 0 && color(drawing, 40)[2] > previous[2]);

  ui.get("previewStart").fire("click");
  assert.deepEqual(color(ui.get("preview"), 1), [0, 184, 230]);
  assert.deepEqual(color(ui.get("preview"), 2), [0, 0, 0]);
  ui.get("layers").children[0].children[1].fire("click");
  assert.deepEqual(color(drawing, 2), [0, 0, 0]);
  assert.deepEqual(color(drawing, 3), [0, 0, 0]);
});

test("frame overlay counts include the farthest frame without wrapping", () => {
  const ui = editor(), drawing = ui.get("drawing");
  ui.addFrame(0, 200);
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 1.5, clientY: 1.5, preventDefault() {}});
  drawing.fire("pointerup", {pointerId: 1});
  for (let i = 1; i < 8; i++) ui.addFrame(0, 200);
  for (let i = 1; i < 8; i++) ui.addFrame(1, 200);
  for (let i = 0; i < 8; i++) ui.addFrame(2, 200);
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 2.5, clientY: 1.5, preventDefault() {}});
  drawing.fire("pointerup", {pointerId: 1});
  const red = () => drawing.image.data[(128 + 1) * 4];
  ui.get("previousFrames").value = "22"; ui.get("previousFrames").fire("input");
  assert.equal(red(), 0);
  ui.get("previousFrames").value = "23"; ui.get("previousFrames").fire("input");
  assert.ok(red() > 0);
  ui.get("phase").value = "0"; ui.get("phase").fire("change");
  ui.get("nextFrames").value = "0"; ui.get("nextFrames").fire("input");
  assert.equal(drawing.image.data[(128 + 2) * 4], 0);
});

test("brush icon selection updates pressed state and draws the selected shape", () => {
  const ui = editor();
  ui.get("brush-shape-diagonal").fire("click");
  assert.equal(ui.get("brush-shape-diagonal").attributes["aria-pressed"], "true");
  for (const shape of ["square", "rectangle", "reverse-diagonal"])
    assert.equal(ui.get("brush-shape-" + shape).attributes["aria-pressed"], "false");
  const drawing = ui.get("drawing");
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 10.5, clientY: 10.5, preventDefault() {}});
  const pixels = drawing.image.data;
  const green = (x, y) => pixels[(y * 128 + x) * 4 + 1];
  assert.equal(green(9, 9), 184);
  assert.equal(green(11, 11), 184);
  assert.equal(green(11, 9), 0);
});

test("cursor follows the snapped pencil and eraser footprint and selected size", () => {
  const ui = editor(), drawing = ui.get("drawing"), cursor = ui.get("pixelCursor");
  const tools = require("../WebServer/public/face-painter-tools.js");
  const footprint = (shape, size) => tools.brushOffsets(shape, size)
    .map(([x, y]) => `M${x} ${y}h1v1h-1z`).join("");
  drawing.fire("pointermove", {clientX: 10.9, clientY: 20.1, pointerType: "mouse"});
  assert.equal("hidden" in cursor.attributes, false);
  assert.equal(ui.get("canvasWrap").classList.contains("brush-cursor"), true);
  assert.equal(ui.get("pixelCursorBrush").attributes.transform, "translate(10 20)");
  assert.equal(ui.get("pixelCursorPath").attributes.d, footprint("square", 1));

  ui.get("brushScale").value = "3";
  ui.get("brushScale").fire("input");
  for (const shape of ["square", "rectangle", "diagonal", "reverse-diagonal"]) {
    ui.get("brush-shape-" + shape).fire("click");
    assert.equal(ui.get("pixelCursorPath").attributes.d, footprint(shape, 3));
    assert.equal(ui.get("pixelCursorHalo").attributes.d, ui.get("pixelCursorOutline").attributes.d);
  }
  ui.get("eraseTool").fire("click");
  assert.equal(ui.get("pixelCursorPath").attributes.d, footprint("reverse-diagonal", 3));
  assert.equal(ui.get("canvasWrap").classList.contains("brush-cursor"), true);
  ui.get("fillTool").fire("click");
  assert.equal(ui.get("pixelCursorPath").attributes.d, footprint("square", 1));
  assert.equal(ui.get("canvasWrap").classList.contains("brush-cursor"), false);
  drawing.fire("pointerleave");
  assert.equal("hidden" in cursor.attributes, true);
});

test("cursor keeps the active stroke size, then hides on touch release or an empty frame", () => {
  const ui = editor(), drawing = ui.get("drawing");
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 0, clientY: 0,
    pointerType: "touch", preventDefault() {}});
  const initial = ui.get("pixelCursorPath").attributes.d;
  assert.equal(ui.get("pixelCursorBrush").attributes.transform, "translate(0 0)");
  ui.get("brushScale").value = "4";
  ui.get("brushScale").fire("input");
  assert.equal(ui.get("pixelCursorPath").attributes.d, initial);
  drawing.fire("pointerup", {pointerId: 1, pointerType: "touch"});
  assert.equal("hidden" in ui.get("pixelCursor").attributes, true);
  drawing.fire("pointermove", {clientX: 127.9, clientY: 63.9, pointerType: "mouse"});
  assert.notEqual(ui.get("pixelCursorPath").attributes.d, initial);
  assert.equal(ui.get("pixelCursorBrush").attributes.transform, "translate(127 63)");
  ui.get("deleteFrame").fire("click");
  assert.equal("hidden" in ui.get("pixelCursor").attributes, true);
  assert.equal(ui.get("canvasWrap").classList.contains("brush-cursor"), false);
});

test("line tool commits on apply and layers hide, reorder-safe and stay out of the flat frame", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const green = (x, y) => drawing.image.data[(y * 128 + x) * 4 + 1];
  ui.get("lineTool").fire("click");
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 10.5, clientY: 10.5, preventDefault() {}});
  drawing.fire("pointermove", {pointerId: 1, clientX: 30.5, clientY: 10.5});
  drawing.fire("pointerup", {pointerId: 1});
  assert.equal(ui.get("shapeActions").hidden, false);
  assert.equal(green(20, 10), 245);
  ui.get("applyShape").fire("click");
  assert.equal(ui.get("shapeActions").hidden, true);
  assert.equal(green(20, 10), 184);

  ui.get("addLayer").fire("click");
  assert.equal(ui.get("layers").children.length, 2);
  ui.get("drawTool").fire("click");
  drawing.fire("pointerdown", {button: 0, pointerId: 2, clientX: 50.5, clientY: 50.5, preventDefault() {}});
  drawing.fire("pointerup", {pointerId: 2});
  assert.equal(green(50, 50), 184);
  assert.equal(ui.get("layers").children[0].children.length, 3);
  ui.get("layers").children[0].children[1].fire("click");
  assert.equal(green(50, 50), 0);
  assert.equal(green(20, 10), 184);
  ui.get("deleteLayer").fire("click");
  assert.equal(ui.get("layers").children.length, 1);
  assert.equal(green(50, 50), 0);
});

test("selection lifts pixels and cancel restores them", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const green = (x, y) => drawing.image.data[(y * 128 + x) * 4 + 1];
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 20.5, clientY: 20.5, preventDefault() {}});
  drawing.fire("pointerup", {pointerId: 1});
  ui.get("selectTool").fire("click");
  drawing.fire("pointerdown", {button: 0, pointerId: 2, clientX: 2.5, clientY: 2.5, preventDefault() {}});
  drawing.fire("pointermove", {pointerId: 2, clientX: 42.5, clientY: 42.5});
  drawing.fire("pointerup", {pointerId: 2});
  assert.equal(green(20, 20), 245);
  drawing.fire("pointerdown", {button: 0, pointerId: 3, clientX: 20.5, clientY: 20.5, preventDefault() {}});
  drawing.fire("pointermove", {pointerId: 3, clientX: 60.5, clientY: 40.5});
  drawing.fire("pointerup", {pointerId: 3});
  assert.equal(green(20, 20), 0);
  ui.get("applyShape").fire("click");
  assert.equal(green(60, 40), 184);
  assert.equal(green(20, 20), 0);
});

test("undo and redo restore shapes and layered pixels", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const green = (x, y) => drawing.image.data[(y * 128 + x) * 4 + 1];
  ui.get("addLayer").fire("click");
  ui.get("lineTool").fire("click");
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 10.5, clientY: 10.5, preventDefault() {}});
  drawing.fire("pointermove", {pointerId: 1, clientX: 30.5, clientY: 10.5});
  drawing.fire("pointerup", {pointerId: 1});
  ui.get("applyShape").fire("click");
  assert.equal(green(20, 10), 184);
  ui.get("undo").fire("click");
  assert.equal(green(20, 10), 0);
  assert.equal(ui.get("layers").children.length, 2);
  ui.get("redo").fire("click");
  assert.equal(green(20, 10), 184);
  ui.get("layers").children[0].children[1].fire("click");
  assert.equal(green(20, 10), 0);
  ui.get("undo").fire("click");
  assert.equal(green(20, 10), 184);
  ui.get("undo").fire("click");
  ui.get("undo").fire("click");
  assert.equal(ui.get("layers").children.length, 1);
  ui.get("redo").fire("click");
  ui.get("redo").fire("click");
  assert.equal(green(20, 10), 184);
});

test("undo commits and reverses an editable shape without losing redo", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const green = (x, y) => drawing.image.data[(y * 128 + x) * 4 + 1];
  ui.get("lineTool").fire("click");
  drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: 10.5, clientY: 10.5, preventDefault() {}});
  drawing.fire("pointermove", {pointerId: 1, clientX: 30.5, clientY: 10.5});
  drawing.fire("pointerup", {pointerId: 1});
  assert.equal(ui.get("undo").disabled, false);
  ui.get("undo").fire("click");
  assert.equal(green(20, 10), 0);
  assert.equal(ui.get("redo").disabled, false);
  ui.get("redo").fire("click");
  assert.equal(green(20, 10), 184);
});
