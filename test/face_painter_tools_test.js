const test = require("node:test");
const assert = require("node:assert/strict");
const tools = require("../WebServer/public/face-painter-tools.js");
const {fill, brushOffsets, stamp} = tools;

function isOn(bitmap, x, y) {
  return Boolean(bitmap[y * 16 + (x >> 3)] & (1 << (x & 7)));
}

function setPixel(bitmap, x, y) {
  bitmap[y * 16 + (x >> 3)] |= 1 << (x & 7);
}

function box(bitmap, left, top, right, bottom) {
  for (let x = left; x <= right; x++) {
    setPixel(bitmap, x, top);
    setPixel(bitmap, x, bottom);
  }
  for (let y = top; y <= bottom; y++) {
    setPixel(bitmap, left, y);
    setPixel(bitmap, right, y);
  }
}

test("square and rectangular brushes use the selected size and ratio", () => {
  const bitmap = new Uint8Array(1024);
  const square = brushOffsets("square", 3);
  const rectangle = brushOffsets("rectangle", 2);
  assert.equal(square.length, 9);
  assert.equal(rectangle.length, 12);
  assert.equal(Math.max(...rectangle.map(([x]) => x)) - Math.min(...rectangle.map(([x]) => x)) + 1, 6);
  assert.equal(Math.max(...rectangle.map(([, y]) => y)) - Math.min(...rectangle.map(([, y]) => y)) + 1, 2);
  stamp(bitmap, 10, 10, rectangle, true, false, false);
  for (let y = 8; y <= 11; y++) for (let x = 6; x <= 13; x++)
    assert.equal(isOn(bitmap, x, y), x >= 7 && x <= 12 && y >= 9 && y <= 10);
  stamp(bitmap, 10, 10, rectangle, false, false, false);
  assert.equal(bitmap.some(Boolean), false);
});

test("diagonal brushes rasterize both 45-degree directions", () => {
  const forward = brushOffsets("diagonal", 1);
  const reverse = brushOffsets("reverse-diagonal", 1);
  assert.deepEqual(forward, [[-1, -1], [0, 0], [1, 1]]);
  assert.deepEqual(reverse, [[1, -1], [0, 0], [-1, 1]]);
  for (const shape of ["diagonal", "reverse-diagonal"]) {
    const large = brushOffsets(shape, 8);
    assert.ok(large.length > brushOffsets(shape, 1).length);
    const bitmap = new Uint8Array(1024);
    stamp(bitmap, 64, 32, large, true, false, false);
    stamp(bitmap, 64, 32, large, false, false, false);
    assert.equal(bitmap.some(Boolean), false);
  }
  assert.throws(() => brushOffsets("unknown", 1), /Invalid brush/);
  assert.throws(() => brushOffsets("square", 17), /Invalid brush/);
});

test("brushes clip at the canvas edge and mirror their full footprint", () => {
  const bitmap = new Uint8Array(1024);
  const square = brushOffsets("square", 5);
  stamp(bitmap, 0, 0, square, true, true, true);
  for (const [x, y] of [[0, 0], [2, 2], [125, 0], [127, 2], [0, 61], [125, 63]])
    assert.equal(isOn(bitmap, x, y), true);
  assert.equal(isOn(bitmap, 3, 0), false);
  assert.equal(isOn(bitmap, 124, 63), false);
  stamp(bitmap, 0, 0, square, false, true, true);
  assert.equal(bitmap.some(Boolean), false);
});

test("fill affects enclosed regions and leaves lit or outside pixels unchanged", () => {
  const bitmap = new Uint8Array(1024);
  box(bitmap, 10, 10, 20, 20);
  assert.equal(fill(bitmap, 12, 12, false, false), true);
  assert.equal(isOn(bitmap, 19, 19), true);
  assert.equal(isOn(bitmap, 21, 12), false);
  assert.equal(fill(bitmap, 12, 12, false, false), false);
});

test("fill rejects blank canvas and regions with a gap to any edge", () => {
  const bitmap = new Uint8Array(1024);
  assert.equal(fill(bitmap, 10, 10, false, false), false);
  assert.equal(bitmap.some(Boolean), false);
  box(bitmap, 10, 10, 20, 20);
  bitmap[10 * 16 + (15 >> 3)] &= ~(1 << (15 & 7));
  const original = bitmap.slice();
  assert.equal(fill(bitmap, 12, 12, false, false), false);
  assert.deepEqual(bitmap, original);
});

test("fill mirrors into separate regions across both axes", () => {
  const bitmap = new Uint8Array(1024);
  for (const left of [10, 107]) for (const top of [10, 43])
    box(bitmap, left, top, left + 10, top + 10);
  assert.equal(fill(bitmap, 12, 12, true, true), true);
  for (const [x, y] of [[12, 12], [115, 12], [12, 51], [115, 51]])
    assert.equal(isOn(bitmap, x, y), true);
});

test("mirror fill skips an open counterpart and does not fill from an open seed", () => {
  const bitmap = new Uint8Array(1024);
  box(bitmap, 10, 10, 20, 20);
  assert.equal(fill(bitmap, 12, 12, true, false), true);
  assert.equal(isOn(bitmap, 115, 12), false);
  const other = new Uint8Array(1024);
  box(other, 107, 10, 117, 20);
  const original = other.slice();
  assert.equal(fill(other, 12, 12, true, false), false);
  assert.deepEqual(other, original);
});

const lit = (points, brush = [[0, 0]]) => {
  const bitmap = new Uint8Array(1024);
  tools.drawPoints(bitmap, points, brush, true, false, false);
  return bitmap;
};

test("line and spline pixels are connected and pass through control points", () => {
  const line = tools.linePoints(2, 3, 12, 8);
  assert.deepEqual([line[0], line.at(-1)], [[2, 3], [12, 8]]);
  line.slice(1).forEach(([x, y], i) =>
    assert.ok(Math.max(Math.abs(x - line[i][0]), Math.abs(y - line[i][1])) === 1));
  const controls = [{x: 5, y: 40}, {x: 30, y: 10}, {x: 60, y: 40}];
  const spline = tools.splinePoints(controls);
  for (const {x, y} of controls) assert.ok(spline.some(([px, py]) => px === x && py === y));
  assert.ok(spline.some(([, y]) => y < 20));
  assert.deepEqual(tools.splinePoints(controls.slice(0, 2)).at(-1), [30, 10]);
});

test("ellipse is closed, oval, and rotates", () => {
  const flat = tools.ellipsePoints(64, 32, 20, 8, 0);
  assert.ok(flat.some(([x, y]) => x === 84 && y === 32));
  assert.ok(flat.some(([x, y]) => x === 64 && y === 40));
  assert.equal(flat.some(([x, y]) => x === 64 && y === 50), false);
  const turned = tools.ellipsePoints(64, 32, 20, 8, Math.PI / 2);
  assert.ok(turned.some(([x, y]) => x === 64 && y === 52));
  assert.ok(turned.some(([x, y]) => x === 56 && y === 32));
});

test("lift removes pixels and place scales and moves them", () => {
  const bitmap = lit([[10, 10], [11, 11]]);
  const selection = tools.lift(bitmap, {x: 9, y: 9, w: 4, h: 4});
  assert.equal(bitmap.some(Boolean), false);
  assert.equal(selection.w, 4);
  tools.place(bitmap, selection, 20, 20, 8, 8);
  for (const [x, y] of [[22, 22], [23, 23], [24, 24], [25, 25]]) assert.equal(isOn(bitmap, x, y), true);
  assert.equal(isOn(bitmap, 20, 20), false);
  assert.equal(tools.lift(bitmap, {x: 200, y: 0, w: 5, h: 5}), null);
});

test("flatten combines layer bitmaps", () => {
  const merged = tools.flatten([lit([[1, 1]]), lit([[100, 60]])]);
  assert.equal(isOn(merged, 1, 1) && isOn(merged, 100, 60), true);
  assert.equal(isOn(merged, 2, 2), false);
});
