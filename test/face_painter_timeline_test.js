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
  const document = {getElementById: get, createElement: tag => new Element(tag)};
  const context = {
    document, Uint8Array, URLSearchParams, console,
    window: {ChikoFaceCodec: {BYTES: 1024, encode: () => []},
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
