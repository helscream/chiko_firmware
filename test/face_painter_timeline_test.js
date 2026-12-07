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
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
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
    focus() {}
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
  get("previousFrames").value = "0";
  get("nextFrames").value = "0";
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
  const frames = () => get("timelineTrack").children.filter(child => child.className === "timeline-frame");
  const selected = () => frames().find(cell => cell.children[0].attributes["aria-pressed"] === "true");
  function changeDuration(value) {
    const input = selected().children[1].children[1];
    input.value = String(value);
    input.fire("change");
  }
  function addFrame(phase, duration = 200) {
    get(["addEnterFrame", "addLoopFrame", "addExitFrame"][phase]).fire("click");
    changeDuration(duration);
  }
  const removeSelected = () => selected().children[1].children[3].fire("click");
  const playhead = () => get("timelineTrack").children.find(child => child.className === "timeline-playhead");
  return {get, advance, changeDuration, addFrame, removeSelected, selected, frames, playhead};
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
  assert.match(ui.frames()[2].attributes["aria-label"], /700 milliseconds/);
  ui.get("previewStart").fire("click");
  assert.equal(ui.playhead().hidden, true);
  assert.equal(ui.get("previewStart").attributes["aria-label"], "Play preview");
  ui.advance(1000);
  assert.equal(ui.playhead().hidden, true);
});

test("enter-only preview holds its final frame until stopped", () => {
  const ui = editor();
  ui.removeSelected();
  ui.addFrame(0, 200);
  ui.get("previewStart").fire("click");
  ui.advance(500);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  assert.equal(ui.playhead().hidden, false);
  ui.get("previewStart").fire("click");
  assert.equal(ui.playhead().hidden, true);
});

test("timeline selection and frame controls edit the selected routine", () => {
  const ui = editor();
  ui.changeDuration(600);
  ui.addFrame(0, 400);
  ui.addFrame(2, 300);
  ui.frames()[0].children[0].fire("click");
  assert.equal(ui.selected().children[1].children[1].value, "400");
  assert.equal(ui.frames()[0].children[0].attributes["aria-pressed"], "true");
  ui.selected().children[1].children[2].fire("click");
  ui.changeDuration(450);
  ui.selected().children[0].fire("keydown", {key: "ArrowLeft", preventDefault() {}});
  assert.deepEqual(ui.frames().slice(0, 2).map(cell => cell.attributes["aria-label"]),
    ["Enter frame 1, 450 milliseconds", "Enter frame 2, 400 milliseconds"]);
  assert.equal(ui.frames()[0].children[0].attributes["aria-pressed"], "true");
  ui.removeSelected();
  assert.match(ui.frames()[0].attributes["aria-label"], /400 milliseconds/);
  ui.frames()[2].children[0].fire("click");
  assert.equal(ui.selected().dataset.phase, "2");
  assert.equal(ui.selected().children[1].children[1].value, "300");
});

test("per-frame controls edit unselected frames and support undo", () => {
  const ui = editor();
  ui.changeDuration(200);
  ui.addFrame(1, 300);
  const controls = cell => cell.children[1].children;
  let [routine, duration, duplicate, remove] = controls(ui.frames()[0]);
  assert.equal(duplicate.attributes["aria-label"], "Duplicate Loop frame 1");
  assert.equal(remove.attributes["aria-label"], "Delete Loop frame 1");
  duration.value = "19"; duration.fire("change");
  assert.equal(duration.value, "200");
  assert.match(ui.get("status").textContent, /Duration must/);
  duration.value = "450"; duration.fire("change");
  ui.advance(0);
  assert.match(ui.frames()[0].attributes["aria-label"], /450 milliseconds/);
  assert.equal(ui.selected().children[1].children[1].value, "300");
  ui.get("undo").fire("click");
  assert.match(ui.frames()[0].attributes["aria-label"], /200 milliseconds/);
  ui.get("redo").fire("click");
  [routine, duration, duplicate, remove] = controls(ui.frames()[0]);
  duplicate.fire("click");
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), [
    "Loop frame 1, 450 milliseconds", "Loop frame 2, 450 milliseconds", "Loop frame 3, 300 milliseconds",
  ]);
  controls(ui.frames()[0])[3].fire("click");
  assert.equal(ui.frames()[0].children[0].attributes["aria-pressed"], "true");
  assert.equal(ui.selected().children[1].children[1].value, "450");
  routine = controls(ui.frames()[1])[0];
  routine.value = "2"; routine.fire("change");
  assert.match(ui.frames()[1].attributes["aria-label"], /Exit frame 1, 300/);
  ui.get("undo").fire("click");
  assert.match(ui.frames()[1].attributes["aria-label"], /Loop frame 2, 300/);
});

test("per-frame controls enforce routine limits", () => {
  const ui = editor();
  for (let i = 1; i < 8; i++) ui.addFrame(1, 200 + i);
  assert.equal(ui.get("addLoopFrame").disabled, true);
  assert.equal(ui.get("addEnterFrame").disabled, false);
  assert.equal(ui.get("addExitFrame").disabled, false);
  ui.addFrame(0, 350);
  const enterControls = ui.frames()[0].children[1].children;
  assert.equal(ui.frames()[1].children[1].children[2].disabled, true);
  enterControls[0].value = "1"; enterControls[0].fire("change");
  assert.equal(enterControls[0].value, "0");
  assert.match(ui.get("status").textContent, /eight frames/);
  assert.equal(ui.frames().length, 9);
});

test("routine add buttons select the new frame and support undo", () => {
  const ui = editor();
  ui.addFrame(0); ui.addFrame(2);
  assert.deepEqual(ui.frames().map(cell => cell.dataset.phase), ["0", "1", "2"]);
  assert.equal(ui.selected().dataset.phase, "2");
  ui.get("undo").fire("click");
  assert.deepEqual(ui.frames().map(cell => cell.dataset.phase), ["0", "1"]);
  ui.get("redo").fire("click");
  assert.equal(ui.selected().dataset.phase, "2");
});

test("overlay number controls enforce bounds and retain the last valid value", () => {
  const ui = editor(), previous = ui.get("previousFrames");
  assert.equal(ui.get("previousFramesDecrease").disabled, true);
  ui.get("previousFramesIncrease").fire("click");
  assert.equal(previous.value, "1");
  assert.equal(ui.get("previousFramesDecrease").disabled, false);
  previous.value = "23"; previous.fire("input");
  assert.equal(ui.get("previousFramesIncrease").disabled, true);
  previous.value = "24"; previous.fire("input"); previous.fire("change");
  assert.equal(previous.value, "23");
  assert.match(ui.get("status").textContent, /whole number from 0 to 23/);
  previous.value = ""; previous.fire("input"); previous.fire("change");
  assert.equal(previous.value, "23");
  ui.get("previousFramesDecrease").fire("click");
  assert.equal(previous.value, "22");
  assert.equal(ui.get("previousFramesIncrease").disabled, false);
  ui.get("nextFramesIncrease").fire("click");
  assert.equal(ui.get("nextFrames").value, "1");
});

test("arrow keys reorder an unselected frame without crossing routine boundaries", () => {
  const ui = editor();
  ui.changeDuration(100); ui.addFrame(1, 200); ui.addFrame(1, 300);
  ui.frames()[0].children[0].fire("keydown", {key: "ArrowRight", preventDefault() {}});
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), [
    "Loop frame 1, 200 milliseconds", "Loop frame 2, 100 milliseconds", "Loop frame 3, 300 milliseconds",
  ]);
  assert.match(ui.selected().attributes["aria-label"], /100 milliseconds/);
  ui.get("undo").fire("click");
  assert.match(ui.frames()[0].attributes["aria-label"], /100 milliseconds/);
  ui.frames()[0].children[0].fire("keydown", {key: "ArrowLeft", preventDefault() {}});
  assert.match(ui.frames()[0].attributes["aria-label"], /100 milliseconds/);
});

test("changing a frame routine moves it to the nearest boundary and supports undo", () => {
  const ui = editor();
  ui.changeDuration(200);
  ui.addFrame(1, 201); ui.addFrame(1, 202);
  ui.addFrame(0, 310); ui.addFrame(0, 320);
  ui.addFrame(2, 400); ui.addFrame(2, 410);
  ui.frames()[3].children[0].fire("click");
  let routine = ui.selected().children[1].children[0];
  routine.value = "0"; routine.fire("change");
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), [
    "Enter frame 1, 310 milliseconds", "Enter frame 2, 320 milliseconds", "Enter frame 3, 201 milliseconds",
    "Loop frame 1, 200 milliseconds", "Loop frame 2, 202 milliseconds",
    "Exit frame 1, 400 milliseconds", "Exit frame 2, 410 milliseconds",
  ]);
  assert.equal(ui.selected().dataset.phase, "0");
  assert.equal(ui.selected().children[1].children[1].value, "201");
  ui.get("undo").fire("click");
  assert.match(ui.frames()[3].attributes["aria-label"], /Loop frame 2, 201/);
  ui.get("redo").fire("click");
  assert.match(ui.frames()[2].attributes["aria-label"], /Enter frame 3, 201/);
  ui.frames()[3].children[0].fire("click");
  routine = ui.selected().children[1].children[0];
  routine.value = "2"; routine.fire("change");
  assert.match(ui.frames()[4].attributes["aria-label"], /Exit frame 1, 200/);
  assert.match(ui.frames()[5].attributes["aria-label"], /Exit frame 2, 400/);
});

function dragTimeline(ui, source, target, after = false, cancelled = false) {
  const cells = ui.get("timelineTrack").children.filter(child =>
    child.className === "timeline-frame" || child.className === "timeline-empty-routine");
  const scroll = ui.get("timelineScroll");
  scroll.getBoundingClientRect = () => ({left: 0, right: cells.length * 80, top: 0, bottom: 54, width: cells.length * 80});
  cells.forEach((cell, index) => {
    cell.getBoundingClientRect = () => ({left: index * 80, right: (index + 1) * 80, top: 0, bottom: 54, width: 80});
  });
  const start = cells.indexOf(source) * 80 + 40;
  const end = cells.indexOf(target) * 80 + (after ? 60 : 20);
  source.children[0].fire("pointerdown", {button: 0, pointerId: 7, clientX: start, clientY: 20});
  source.fire("pointermove", {pointerId: 7, clientX: end, clientY: 20});
  source.fire(cancelled ? "pointercancel" : "pointerup", {pointerId: 7, clientX: end, clientY: 20});
  ui.advance(0);
}

test("dragging reorders frames and moves them across empty routines", () => {
  const ui = editor();
  ui.changeDuration(100);
  ui.addFrame(1, 200); ui.addFrame(1, 300);
  dragTimeline(ui, ui.frames()[2], ui.frames()[0]);
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), [
    "Loop frame 1, 300 milliseconds", "Loop frame 2, 100 milliseconds", "Loop frame 3, 200 milliseconds",
  ]);
  ui.get("undo").fire("click");
  assert.match(ui.frames()[2].attributes["aria-label"], /300 milliseconds/);
  const enter = ui.get("timelineTrack").children.find(cell => cell.className === "timeline-empty-routine" && cell.dataset.phase === "0");
  dragTimeline(ui, ui.frames()[2], enter);
  assert.match(ui.frames()[0].attributes["aria-label"], /Enter frame 1, 300/);
  assert.equal(ui.selected().dataset.phase, "0");
  const exit = ui.get("timelineTrack").children.find(cell => cell.className === "timeline-empty-routine" && cell.dataset.phase === "2");
  dragTimeline(ui, ui.frames()[0], exit);
  assert.match(ui.frames()[2].attributes["aria-label"], /Exit frame 1, 300/);
  ui.get("undo").fire("click");
  assert.match(ui.frames()[0].attributes["aria-label"], /Enter frame 1, 300/);
  const before = ui.frames().map(cell => cell.attributes["aria-label"]);
  dragTimeline(ui, ui.frames()[0], ui.frames()[2], true, true);
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), before);
});

test("dropping within a wide frame uses that frame as the target", () => {
  const ui = editor();
  ui.changeDuration(200); ui.addFrame(1, 40000); ui.addFrame(1, 300);
  const cells = ui.get("timelineTrack").children.filter(child =>
    child.className === "timeline-frame" || child.className === "timeline-empty-routine");
  const widths = [72, 72, 300, 72, 72];
  let left = 0;
  cells.forEach((cell, index) => {
    const start = left, width = widths[index]; left += width;
    cell.getBoundingClientRect = () => ({left: start, right: start + width, width, top: 0, bottom: 54});
  });
  ui.get("timelineScroll").getBoundingClientRect = () => ({left: 0, right: 588, width: 588, top: 0, bottom: 54});
  const source = ui.frames()[2];
  source.children[0].fire("pointerdown", {button: 0, pointerId: 7, clientX: 480, clientY: 20});
  source.fire("pointermove", {pointerId: 7, clientX: 155, clientY: 20});
  source.fire("pointerup", {pointerId: 7, clientX: 155, clientY: 20});
  assert.deepEqual(ui.frames().map(cell => cell.attributes["aria-label"]), [
    "Loop frame 1, 200 milliseconds", "Loop frame 2, 300 milliseconds", "Loop frame 3, 40000 milliseconds",
  ]);
});

test("committing a duration during pointer down does not interrupt dragging", () => {
  const ui = editor();
  ui.addFrame(1);
  const cells = ui.get("timelineTrack").children.filter(child =>
    child.className === "timeline-frame" || child.className === "timeline-empty-routine");
  cells.forEach((cell, index) => {
    cell.getBoundingClientRect = () => ({left: index * 80, right: (index + 1) * 80, width: 80, top: 0, bottom: 54});
  });
  ui.get("timelineScroll").getBoundingClientRect = () => ({left: 0, right: 320, width: 320, top: 0, bottom: 54});
  const source = ui.frames()[1];
  source.children[0].fire("pointerdown", {button: 0, pointerId: 7, clientX: 200, clientY: 20});
  ui.changeDuration(300);
  source.fire("pointermove", {pointerId: 7, clientX: 20, clientY: 20});
  source.fire("pointerup", {pointerId: 7, clientX: 20, clientY: 20});
  assert.match(ui.frames()[0].attributes["aria-label"], /Enter frame 1, 300 milliseconds/);
  assert.equal(ui.selected().dataset.phase, "0");
});

test("routine changes and cross-routine drops reject a full destination", () => {
  const ui = editor();
  for (let i = 1; i < 8; i++) ui.addFrame(1, 200 + i);
  ui.addFrame(0, 350);
  const routine = ui.selected().children[1].children[0];
  routine.value = "1"; routine.fire("change");
  assert.match(ui.get("status").textContent, /eight frames/);
  assert.equal(routine.value, "0");
  assert.match(ui.frames()[0].attributes["aria-label"], /Enter frame 1, 350/);
  dragTimeline(ui, ui.frames()[0], ui.frames()[1]);
  assert.match(ui.get("status").textContent, /eight frames/);
  assert.equal(ui.frames().length, 9);
  assert.match(ui.frames()[0].attributes["aria-label"], /Enter frame 1, 350/);
});

test("preview remains a snapshot while the editable timeline changes", () => {
  const ui = editor();
  ui.changeDuration(600);
  ui.addFrame(0, 400);
  ui.get("previewStart").fire("click");
  assert.equal(ui.get("previewStart").attributes["aria-label"], "Stop preview");
  ui.frames()[1].children[0].fire("click");
  ui.addFrame(1);
  assert.equal(ui.frames().length, 3);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  ui.frames()[0].children[0].fire("click");
  ui.removeSelected();
  assert.equal(ui.playhead().hidden, true);
  ui.advance(400);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  ui.advance(600);
  assert.equal(ui.frames()[0].classList.contains("is-playing"), true);
  ui.get("previewStart").fire("click");
  assert.equal(ui.playhead().hidden, true);
  assert.equal(ui.get("previewStart").attributes["aria-pressed"], "false");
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
  ui.frames()[2].children[0].fire("click");
  ui.get("previousFrames").value = "2"; ui.get("previousFrames").fire("input");
  ui.get("nextFrames").value = "2"; ui.get("nextFrames").fire("input");
  assert.equal(ui.get("previousFrames").value, "2");
  assert.equal(ui.get("nextFrames").value, "2");
  const previous = color(drawing, 2), older = color(drawing, 1);
  const next = color(drawing, 3), later = color(drawing, 4);
  assert.notDeepEqual(previous, older);
  assert.notDeepEqual(next, later);
  assert.notDeepEqual(previous, next);
  assert.ok(Math.max(...previous) > Math.max(...older));
  assert.ok(Math.max(...next) > Math.max(...later));
  assert.deepEqual(color(drawing, 30), [0, 184, 230]);
  assert.deepEqual(color(drawing, 40), previous);

  ui.get("previewStart").fire("click");
  assert.deepEqual(color(ui.get("preview"), 1), [0, 184, 230]);
  assert.deepEqual(color(ui.get("preview"), 2), [0, 0, 0]);
  ui.get("layers").children[0].children[1].fire("click");
  assert.deepEqual(color(drawing, 2), [0, 0, 0]);
  assert.deepEqual(color(drawing, 3), [0, 0, 0]);
});

test("frame overlay counts include the farthest frame without wrapping", () => {
  const ui = editor(), drawing = ui.get("drawing");
  const draw = x => {
    drawing.fire("pointerdown", {button: 0, pointerId: 1, clientX: x + .5, clientY: 1.5, preventDefault() {}});
    drawing.fire("pointerup", {pointerId: 1});
  };
  draw(9);
  ui.addFrame(0, 200);
  draw(1);
  for (let i = 1; i < 8; i++) { ui.addFrame(0, 200); draw(i + 1); }
  for (let i = 1; i < 8; i++) { ui.addFrame(1, 200); draw(i + 9); }
  for (let i = 0; i < 8; i++) { ui.addFrame(2, 200); draw(i + 17); }
  const red = () => drawing.image.data[(128 + 1) * 4];
  ui.get("previousFrames").value = "22"; ui.get("previousFrames").fire("input");
  assert.equal(red(), 0);
  ui.get("previousFrames").value = "23"; ui.get("previousFrames").fire("input");
  assert.ok(red() > 0);
  const colors = new Set();
  for (let x = 1; x <= 23; x++)
    colors.add(Array.from(drawing.image.data.slice((128 + x) * 4, (128 + x) * 4 + 3)).join(","));
  assert.equal(colors.size, 23);
  const swatches = ui.frames().slice(0, 23).map(cell => cell.children[0].children[0].children[0].style.backgroundColor);
  assert.equal(new Set(swatches).size, 23);
  ui.frames()[0].children[0].fire("click");
  ui.get("nextFrames").value = "0"; ui.get("nextFrames").fire("input");
  assert.equal(drawing.image.data[(128 + 24) * 4], 0);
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
  ui.removeSelected();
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
