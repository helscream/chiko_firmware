const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Element {
  constructor(textContent = "") {
    this.textContent = textContent;
    this.attributes = {};
    const classes = new Set();
    this.classList = {
      add: (value) => classes.add(value),
      remove: (value) => classes.delete(value),
      contains: (value) => classes.has(value),
    };
  }
  contains(element) { return element === this; }
  setAttribute(name, value) { this.attributes[name] = value; }
  get offsetWidth() { return 1; }
}

test("shared status library mirrors messages and pulses the navigation strip", () => {
  const observers = [];
  class MutationObserver {
    constructor(callback) {
      this.callback = callback;
      this.target = null;
      observers.push(this);
    }
    observe(target) { this.target = target; }
    disconnect() { this.disconnected = true; }
  }
  const window = {};
  const script = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-status.js"), "utf8");
  vm.runInNewContext(script, {window, MutationObserver, Array, WeakMap});
  const strip = new Element();
  const message = new Element();
  const source = new Element("Loading shop access…");
  const stop = window.ChikoStatus.observe(strip, message, [source]);

  assert.equal(message.textContent, "Loading shop access…");
  assert.equal(source.attributes["aria-live"], "off");
  assert.equal(message.attributes["aria-live"], "polite");
  source.textContent = "Inventory saved.";
  observers.find((observer) => observer.target === source)
    .callback([{target: source}]);
  assert.equal(message.textContent, "Inventory saved.");
  observers.find((observer) => observer.target === message).callback();
  assert.equal(message.classList.contains("chiko-status-appearing"), true);
  assert.equal(strip.classList.contains("chiko-status-pulse"), true);

  source.textContent = "";
  observers.find((observer) => observer.target === source)
    .callback([{target: source}]);
  observers.find((observer) => observer.target === message).callback();
  assert.equal(message.textContent, "");
  assert.equal(strip.classList.contains("chiko-status-pulse"), false);
  stop();
  assert.ok(observers.every((observer) => observer.disconnected));
});
