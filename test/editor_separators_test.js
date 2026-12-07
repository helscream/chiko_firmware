const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {window: {ChikoIcons: {svg: (name) => name}}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public",
  "editor-separators.js"), "utf8"), context);
const {parse, collect, restore, updateGroups, expandLastGroup, groupRows, flowPaths, commentAt, dragHandle, canMove} =
  context.window.ChikoSeparators;

function command(text = "") {
  const classes = new Set();
  return {dataset: {}, open: false, hidden: false, comment: {value: text},
    classList: {add: (name) => classes.add(name), remove: (...names) => names.forEach((name) => classes.delete(name)),
      toggle: (name, enabled) => enabled ? classes.add(name) : classes.delete(name),
      contains: (name) => classes.has(name)},
    querySelector(selector) {
      assert.equal(selector, ".editor-command-comment");
      return this.comment;
    }};
}
function separator(text) {
  const toggle = {attributes: {}, renderCount: 0,
    setAttribute(name, value) { this.attributes[name] = value; },
    getAttribute(name) { return this.attributes[name] || null; },
    set innerHTML(value) { this.renderCount++; }};
  return {dataset: {separator: "true", collapsed: "false"}, toggle,
    querySelector: (selector) => selector === ".separator-toggle" ? toggle : {value: text}};
}

test("separators round-trip in order without consuming commands", () => {
  const root = {children: [separator("Intro"), command(), separator("Middle"),
    separator(""), command(), separator("End")]};
  const value = collect({loop: root});
  const notes = parse(value, {enter: 0, loop: 2, exit: 0});
  const restored = [];
  restore(["first", "second"], notes.loop, (item) => restored.push(item),
    (text) => restored.push(`note:${text}`));
  assert.deepEqual(restored, ["note:Intro", "first", "note:Middle", "note:",
    "second", "note:End"]);
  assert.equal(collect({loop: {children: [command()]}}), "");
});

test("groups hide only their commands, preserving open state and execution order", () => {
  const before = command("before"), first = separator("First"), one = command("one");
  const empty = separator("Empty"), second = separator("Second"), two = command("two");
  const trailing = separator("Trailing");
  one.open = true;
  const root = {children: [before, first, one, empty, second, two, trailing]};
  first.dataset.collapsed = "true";
  second.dataset.collapsed = "true";
  updateGroups(root);
  assert.equal(before.hidden, false);
  assert.equal(one.hidden, true);
  assert.equal(one.inert, true);
  assert.equal(two.hidden, true);
  assert.equal(one.open, true);
  assert.equal(one.classList.contains("editor-sublevel"), true);
  assert.equal(before.classList.contains("editor-sublevel"), false);
  assert.equal(first.toggle.attributes["aria-expanded"], "false");
  updateGroups(root);
  assert.equal(first.toggle.renderCount, 1);
  const savedWhileCollapsed = collect({steps: root});
  first.dataset.collapsed = "false";
  second.dataset.collapsed = "false";
  updateGroups(root);
  assert.equal(one.hidden, false);
  assert.equal(one.inert, false);
  assert.equal(two.hidden, false);
  assert.equal(one.open, true);
  assert.equal(first.toggle.attributes["aria-expanded"], "true");
  assert.equal(collect({steps: root}), savedWhileCollapsed);
  trailing.dataset.collapsed = "true";
  expandLastGroup(root);
  assert.equal(trailing.dataset.collapsed, "false");
  root.children.splice(1, 1);
  updateGroups(root);
  assert.equal(one.classList.contains("editor-sublevel"), false);
});

test("group playback includes hidden rows through the next separator only", () => {
  const first = separator("First"), one = command(), two = command();
  const second = separator("Second"), last = command(), trailing = separator("Empty");
  const root = {children: [first, one, two, second, last, trailing]};
  first.dataset.collapsed = "true";
  updateGroups(root);
  assert.deepEqual(Array.from(groupRows(root, first)), [one, two]);
  assert.deepEqual(Array.from(groupRows(root, second)), [last]);
  assert.deepEqual(Array.from(groupRows(root, trailing)), []);
  assert.deepEqual(Array.from(groupRows(root, one)), []);
});

test("flow connects the last grouped item directly to the next separator", () => {
  const paths = Array.from(flowPaths([
    {point: {x: 28, y: 30}, children: [{x: 47, y: 50}, {x: 47, y: 70, bottom: 80}]},
    {point: {x: 28, y: 100}, children: [{x: 47, y: 120}]},
  ], -20));
  assert.deepEqual(paths, ["M 5 -20 V 30 H 28", "M 21 30 V 70",
    "M 21 50 H 47", "M 21 70 H 47",
    "M 21 70 V 100 H 28", "M 21 100 V 120", "M 21 120 H 47"]);
});

test("flow keeps a continuous group trunk through empty and collapsed groups", () => {
  const paths = Array.from(flowPaths([
    {point: {x: 28, y: 10}, children: [{x: 47, y: 30}]},
    {point: {x: 28, y: 50}, children: []},
    {point: {x: 28, y: 70}, children: [{x: 47, y: 90}]},
  ], 0));
  assert.deepEqual(paths, ["M 5 0 V 10 H 28", "M 21 10 V 30",
    "M 21 30 H 47", "M 21 30 V 50 H 28", "M 21 50 V 70 H 28",
    "M 21 70 V 90", "M 21 90 H 47"]);
});

test("comments follow reordered and deleted items and restore with separators", () => {
  const one = command("first"), two = command("second"), three = command("third");
  const root = {children: [separator("Group"), one, two, three]};
  root.children = [root.children[0], three, one];
  const value = collect({loop: root});
  const notes = parse(value, {loop: 2});
  const restored = [];
  restore(["third command", "first command"], notes.loop,
    (item, index) => restored.push([item, commentAt(notes, "loop", index)]),
    (text) => restored.push(text));
  assert.deepEqual(restored, ["Group", ["third command", "third"], ["first command", "first"]]);
  assert.equal(commentAt(parse('{"loop":[{"at":0,"text":"Old"}]}', {loop: 1}),
    "loop", 0), "");
});

test("comment metadata rejects invalid positions, text and total size", () => {
  for (const comments of [
    {unknown: []}, {loop: [{at: 1, text: "late"}]},
    {loop: [{at: -1, text: "negative"}]},
    {loop: [{at: 0, text: "a"}, {at: 0, text: "b"}]},
    {loop: [{at: 0, text: "x".repeat(81)}]},
    {loop: [{at: 0, text: "line\nbreak"}]},
    {loop: [{at: 0, text: "a", extra: true}]},
  ]) assert.throws(() => parse(JSON.stringify({comments}), {loop: 1}), /Invalid editor comment/);
  assert.throws(() => collect({loop: {children: Array.from({length: 7},
    () => command("x".repeat(80)))}}), /512/);
});

function dragFixture(source = "command") {
  const first = command("first"), hidden = command("hidden"), last = command("last");
  const group = separator("Collapsed"), next = separator("Next");
  const nodes = [first, group, hidden, next, last];
  const root = {
    children: nodes.slice(),
    getBoundingClientRect: () => ({left: 0, right: 200, top: 0, bottom: 200}),
    get lastElementChild() { return this.children[this.children.length - 1]; },
    insertBefore(row, before) {
      this.children.splice(this.children.indexOf(row), 1);
      this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, row);
    },
  };
  nodes.forEach((row, index) => {
    if (!row.classList) row.classList = command().classList;
    row.getBoundingClientRect = () => ({top: [0, 40, 70, 120, 160][index], height: 20});
    Object.defineProperty(row, "nextElementSibling", {get() {
      return root.children[root.children.indexOf(row) + 1] || null;
    }});
  });
  group.dataset.collapsed = "true";
  hidden.hidden = true;
  const handlers = {};
  const handle = {
    setAttribute() {}, addEventListener(name, fn) { handlers[name] = fn; },
    focus() {}, setPointerCapture() { this.captured = true; },
    hasPointerCapture() { return this.captured; },
    releasePointerCapture() { this.captured = false; },
  };
  context.document = {createElement: () => handle};
  context.window.requestAnimationFrame = () => 1;
  context.window.cancelAnimationFrame = () => {};
  let updates = 0;
  dragHandle(root, source === "separator" ? group : first,
    () => { updates++; updateGroups(root); }, source);
  function event(y, x = 50) {
    return {pointerId: 1, isPrimary: true, button: 0, clientX: x, clientY: y,
      preventDefault() {}, stopPropagation() {}};
  }
  return {root, first, hidden, last, group, next, handlers, event, get updates() { return updates; }};
}

test("dragging across a collapsed group moves the row and its comment", () => {
  const f = dragFixture();
  f.handlers.pointerdown(f.event(10));
  f.handlers.pointermove(f.event(90));
  assert.equal(f.next.classList.contains("editor-drop-before"), true);
  f.handlers.pointerup(f.event(90));
  assert.deepEqual(f.root.children, [f.group, f.hidden, f.first, f.next, f.last]);
  assert.equal(f.group.dataset.collapsed, "false");
  assert.equal(f.first.hidden, false);
  assert.equal(f.next.classList.contains("editor-drop-before"), false);
  assert.equal(f.updates, 1);
  const notes = parse(collect({loop: f.root}), {loop: 3});
  assert.equal(commentAt(notes, "loop", 1), "first");
});

test("cancelled and out-of-bounds drags leave the order unchanged", () => {
  const f = dragFixture();
  const initial = f.root.children.slice();
  f.handlers.pointerdown(f.event(10));
  f.handlers.pointermove(f.event(90));
  f.handlers.pointercancel(f.event(90));
  assert.deepEqual(f.root.children, initial);
  assert.equal(f.next.classList.contains("editor-drop-before"), false);
  f.handlers.pointerdown(f.event(10));
  f.handlers.pointermove(f.event(90, 500));
  f.handlers.pointerup(f.event(90, 500));
  assert.deepEqual(f.root.children, initial);
  assert.equal(f.updates, 0);
});

test("arrow keys reorder from the handle across a collapsed separator", () => {
  const f = dragFixture();
  let prevented = false;
  f.handlers.keydown({key: "ArrowDown", preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.deepEqual(f.root.children, [f.group, f.first, f.hidden, f.next, f.last]);
  assert.equal(f.group.dataset.collapsed, "false");
  assert.equal(f.updates, 1);
});

test("dragging a collapsed separator carries its hidden commands and comments", () => {
  const f = dragFixture("separator");
  f.hidden.open = true;
  f.handlers.pointerdown(f.event(50));
  f.handlers.pointermove(f.event(185));
  f.handlers.pointerup(f.event(185));
  assert.deepEqual(f.root.children, [f.first, f.next, f.last, f.group, f.hidden]);
  assert.equal(f.group.dataset.collapsed, "true");
  assert.equal(f.hidden.hidden, true);
  assert.equal(f.hidden.open, true);
  assert.equal(canMove(f.root, f.group, 1), false);
  const notes = parse(collect({loop: f.root}), {loop: 3});
  assert.equal(commentAt(notes, "loop", 2), "hidden");
  assert.equal(notes.loop[1].at, 2);
});

test("dragging an expanded separator moves only the separator", () => {
  const f = dragFixture("separator");
  f.group.dataset.collapsed = "false";
  updateGroups(f.root);
  f.handlers.pointerdown(f.event(50));
  f.handlers.pointermove(f.event(185));
  f.handlers.pointerup(f.event(185));
  assert.deepEqual(f.root.children, [f.first, f.hidden, f.next, f.last, f.group]);
  assert.equal(f.hidden.hidden, false);
  assert.equal(f.group.dataset.collapsed, "false");
});

test("collapsed empty and consecutive separators can move independently", () => {
  const f = dragFixture("separator");
  f.root.children.splice(f.root.children.indexOf(f.hidden), 1);
  f.handlers.pointerdown(f.event(50));
  f.handlers.pointermove(f.event(185));
  f.handlers.pointerup(f.event(185));
  assert.deepEqual(f.root.children, [f.first, f.next, f.last, f.group]);
  assert.equal(f.group.dataset.collapsed, "true");
  assert.equal(canMove(f.root, f.group, 1), false);
});

test("cancelling a group drag leaves the separator and its commands in place", () => {
  const f = dragFixture("separator");
  const initial = f.root.children.slice();
  f.handlers.pointerdown(f.event(50));
  f.handlers.pointermove(f.event(185));
  f.handlers.pointercancel(f.event(185));
  assert.deepEqual(f.root.children, initial);
  assert.equal(f.hidden.hidden, true);
  assert.equal(f.updates, 0);
});

test("keyboard group moves skip hidden commands of other collapsed groups", () => {
  const f = dragFixture("separator");
  f.next.dataset.collapsed = "true";
  updateGroups(f.root);
  f.handlers.keydown({key: "ArrowDown", preventDefault() {}});
  assert.deepEqual(f.root.children, [f.first, f.next, f.last, f.group, f.hidden]);
  assert.equal(f.next.dataset.collapsed, "true");
  assert.equal(f.group.dataset.collapsed, "true");
  assert.equal(f.last.hidden, true);
  assert.equal(f.hidden.hidden, true);
  f.handlers.keydown({key: "ArrowUp", preventDefault() {}});
  assert.deepEqual(f.root.children, [f.first, f.group, f.hidden, f.next, f.last]);
});

test("invalid positions, content, and oversized comments are rejected", () => {
  for (const value of [
    JSON.stringify({loop: [{at: 2, text: "late"}]}),
    JSON.stringify({loop: [{at: 1, text: "a"}, {at: 0, text: "b"}]}),
    JSON.stringify({unknown: []}),
    JSON.stringify({loop: [{at: 0, text: "x".repeat(81)}]}),
    JSON.stringify({loop: [{at: 0, text: "line\nbreak"}]}),
    JSON.stringify({loop: Array(13).fill({at: 0, text: ""})}),
    "x".repeat(513),
  ]) assert.throws(() => parse(value, {loop: 1}), /Invalid separator/);
  assert.throws(() => collect({loop: {children: Array.from({length: 7},
    () => separator("x".repeat(80)))}}), /too long/);
});
