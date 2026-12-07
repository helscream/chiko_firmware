const assert = require("node:assert/strict");
const {test} = require("node:test");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const context = {window: {}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname, "..", "WebServer", "public",
  "editor-separators.js"), "utf8"), context);
const {parse, collect, restore} = context.window.ChikoSeparators;

function command() { return {dataset: {}}; }
function separator(text) {
  return {dataset: {separator: "true"}, querySelector: () => ({value: text})};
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
