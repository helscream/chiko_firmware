const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class SvgElement {
  constructor(name) {
    this.name = name;
    this.attributes = {};
    this.children = [];
    this.classes = new Set();
    this.classList = {
      add: (value) => this.classes.add(value),
      remove: (value) => this.classes.delete(value),
      contains: (value) => this.classes.has(value),
    };
  }
  setAttribute(name, value) { this.attributes[name] = String(value); }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
}

function loadAvatar(reducedMotion = false) {
  const timers = [];
  const window = {
    setTimeout(callback, delay) {
      timers.push({callback, delay});
      return timers.length;
    },
    clearTimeout() {},
    matchMedia: () => ({matches: reducedMotion}),
  };
  const document = {createElementNS: (_, name) => new SvgElement(name)};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "avatar.js"), "utf8"), {
    window, document, Math,
  });
  return {avatar: window.ChikoAvatar, timers};
}

test("avatar options are normalized and illustrated faces blink periodically", () => {
  const {avatar, timers} = loadAvatar();
  const normalized = avatar.normalize({skinTone: "deep", hairStyle: "<svg>", accessory: "bow"});
  assert.deepEqual({...normalized}, {
    ...avatar.defaults, skinTone: "deep", accessory: "bow",
  });
  const container = new SvgElement("container");
  container.isConnected = true;
  avatar.render(container, normalized);
  const svg = container.children[0];
  assert.equal(svg.name, "svg");
  assert.equal(svg.attributes.role, "img");
  assert.equal(svg.children.some((child) => child.attributes.class === "chiko-avatar-eyes-open"), true);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay >= 3600 && timers[0].delay <= 7800);
  timers[0].callback();
  assert.equal(svg.classList.contains("is-blinking"), true);
  timers[1].callback();
  assert.equal(svg.classList.contains("is-blinking"), false);
  assert.equal(timers.length, 3);
});

test("avatar animation respects reduced-motion preference", () => {
  const {avatar, timers} = loadAvatar(true);
  avatar.render(new SvgElement("container"), avatar.defaults);
  assert.equal(timers.length, 0);
});

test("avatar database rules validate each option at its leaf", () => {
  const rules = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "WebServer", "database.rules.json"), "utf8"));
  const avatarRules = rules.rules.users.$uid.profile.avatar;
  for (const field of ["skinTone", "hairStyle", "hairColor", "eyeColor", "accessory", "background"]) {
    const validation = avatarRules[field][".validate"];
    assert.match(validation, /^newData\.isString\(\)/);
    assert.doesNotMatch(validation, /newData\.child\(/);
  }
});
