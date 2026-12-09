const assert = require("node:assert/strict");
const codec = require("../WebServer/public/face-codec.js");

const blank = new Uint8Array(codec.BYTES);
assert.equal(codec.encode(blank).length, 16);
assert.deepEqual(codec.decode(codec.encode(blank)), blank);

const edges = blank.slice();
edges[0] = 1;
edges[1023] = 128;
assert.deepEqual(Array.from(codec.encode(edges)),
  [0, 1, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 255, 0, 253, 0, 0, 128]);

const noise = Uint8Array.from({ length: codec.BYTES }, (_, i) => (i * 73) & 255);
assert.equal(codec.encode(noise).length, codec.MAX_ENCODED);
assert.deepEqual(codec.decode(codec.fromBase64(codec.toBase64(codec.encode(noise)))), noise);

const mixed = Uint8Array.from({ length: codec.BYTES }, (_, i) =>
  i % 53 < 31 ? 0 : (i * 11) & 255);
assert.deepEqual(codec.decode(codec.encode(mixed)), mixed);
assert.throws(() => codec.decode(Uint8Array.of(255)));
assert.throws(() => codec.decode(Uint8Array.of(0, 3)));
assert.throws(() => codec.decode(Uint8Array.of(1, 3)));
