const test = require("node:test");
const assert = require("node:assert/strict");
const codec = require("../WebServer/public/face-codec.js");
const layers = require("../WebServer/public/face-layers.js");
const tools = require("../WebServer/public/face-painter-tools.js");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function sample() {
  const stack = [{name: "Eyes", alpha: 0.5, visible: true}, {name: "Hidden", alpha: 1, visible: false}];
  const a = new Uint8Array(1024), b = new Uint8Array(1024);
  tools.drawPoints(a, [[5, 5]], [[0, 0]], true, false, false);
  tools.drawPoints(b, [[90, 40]], [[0, 0]], true, false, false);
  return {stack, bitmaps: [a, b]};
}

test("generated face data rules retain layered face support", () => {
  const webServer = path.join(__dirname, "..", "WebServer");
  let generated;
  vm.runInNewContext(fs.readFileSync(path.join(webServer, "generate-database-rules.js"), "utf8"), {
    __dirname: webServer,
    require: (name) => name === "node:fs" ? {writeFileSync: (_, data) => { generated = JSON.parse(data); }} : require(name),
  });
  const deployed = JSON.parse(fs.readFileSync(path.join(webServer, "database.rules.json"), "utf8"));
  assert.deepEqual(generated.rules.robots.$robotId.faceData, deployed.rules.robots.$robotId.faceData);
});

test("layer metadata and frames round-trip", () => {
  const {stack, bitmaps} = sample();
  assert.deepEqual(layers.decodeMeta(layers.encodeMeta(stack)), stack);
  const decoded = layers.decodeFrame(codec, layers.encodeFrame(codec, bitmaps), 2);
  assert.deepEqual(decoded, bitmaps);
});

test("hidden layers are excluded and mismatched flattened frames are rejected", () => {
  const {stack, bitmaps} = sample();
  const flat = layers.flatten(stack, bitmaps);
  assert.equal(flat[5 * 16] & (1 << 5), 1 << 5);
  assert.equal(flat[40 * 16 + (90 >> 3)] & (1 << (90 & 7)), 0);
  const meta = layers.encodeMeta(stack), frame = layers.encodeFrame(codec, bitmaps);
  const encodedFlat = codec.toBase64(codec.encode(flat));
  layers.validate(codec, meta, [frame], [encodedFlat]);
  assert.throws(() => layers.validate(codec, meta, [frame], [codec.toBase64(codec.encode(bitmaps[1]))]), /do not match/);
});

test("invalid layer data is rejected", () => {
  assert.throws(() => layers.decodeMeta("nope"), /Invalid layer/);
  assert.throws(() => layers.decodeMeta("[]"), /Invalid layer/);
  assert.throws(() => layers.decodeMeta(JSON.stringify([{n: "x", a: 2, v: 1}])), /Invalid layer/);
  assert.throws(() => layers.decodeMeta(JSON.stringify(Array(7).fill({n: "x", a: 1, v: 1}))), /Invalid layer/);
  assert.throws(() => layers.decodeFrame(codec, "[\"AAAA\"]", 2), /Invalid layer/);
});
