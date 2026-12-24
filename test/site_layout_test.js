const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Element {
  constructor() {
    this.hidden = false;
    this.offsetHeight = 60;
    const classes = new Set();
    this.classList = {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      toggle: (value, force) => force ? classes.add(value) : classes.delete(value),
      contains: (value) => classes.has(value),
    };
  }
  getBoundingClientRect() { return {top: 0, bottom: 60}; }
}

test("shared layout library fits, docks, and measures common navigation strips", () => {
  const observed = [];
  const unobserved = [];
  let resizeCallback;
  class ResizeObserver {
    constructor(callback) { resizeCallback = callback; }
    observe(target) { observed.push(target); }
    unobserve(target) { unobserved.push(target); }
  }
  const handlers = {};
  let frame;
  const documentStyle = {};
  const window = {
    addEventListener: (type, callback) => { handlers[type] = callback; },
    requestAnimationFrame: (callback) => { frame = callback; },
  };
  const document = {documentElement: {style: {
    setProperty: (name, value) => { documentStyle[name] = value; },
  }}};
  const source = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-layout.js"), "utf8");
  vm.runInNewContext(source, {window, document, ResizeObserver, Map, Number});

  const strip = new Element();
  const heading = new Element();
  const visibilityTarget = new Element();
  const unbind = window.ChikoLayout.bind(strip, {visibilityTarget, accountHeading: heading});
  assert.deepEqual(observed, [strip, heading]);
  frame();
  assert.equal(strip.classList.contains("is-docked"), true);
  assert.equal(documentStyle["--chiko-strip-height"], "60px");
  assert.equal(documentStyle["--chiko-sync-indicator-top"], "68px");

  strip.offsetHeight = 72;
  resizeCallback([{target: strip}]);
  frame();
  assert.equal(documentStyle["--chiko-strip-height"], "72px");

  visibilityTarget.hidden = true;
  window.ChikoLayout.refresh();
  frame();
  assert.equal(strip.classList.contains("is-docked"), false);
  assert.equal(documentStyle["--chiko-strip-height"], "0px");
  unbind();
  assert.deepEqual(unobserved, [strip, heading]);
  assert.equal(typeof handlers.scroll, "function");
  assert.equal(typeof handlers.resize, "function");
});
