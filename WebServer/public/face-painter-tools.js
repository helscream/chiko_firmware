(function (root) {
  "use strict";

  function brushOffsets(shape, size) {
    if (!["square", "rectangle", "diagonal", "reverse-diagonal"].includes(shape) ||
        !Number.isInteger(size) || size < 1 || size > 16)
      throw new Error("Invalid brush shape or size.");
    const offsets = [];
    if (shape === "square" || shape === "rectangle") {
      const width = shape === "square" ? size : size * 3;
      for (let y = -Math.floor(size / 2); y < size - Math.floor(size / 2); y++)
        for (let x = -Math.floor(width / 2); x < width - Math.floor(width / 2); x++)
          offsets.push([x, y]);
    } else {
      const radius = Math.ceil(2 * size / Math.SQRT2);
      for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) {
        const along = (x + (shape === "diagonal" ? y : -y)) / Math.SQRT2;
        const across = (x - (shape === "diagonal" ? y : -y)) / Math.SQRT2;
        if (Math.abs(along) < size * 1.5 && Math.abs(across) < size / 2)
          offsets.push([x, y]);
      }
    }
    return offsets;
  }

  function stamp(bitmap, x, y, offsets, on, mirrorX, mirrorY) {
    for (const [dx, dy] of offsets) {
      const px = x + dx, py = y + dy;
      if (px < 0 || px >= 128 || py < 0 || py >= 64) continue;
      const xs = mirrorX ? [px, 127 - px] : [px];
      const ys = mirrorY ? [py, 63 - py] : [py];
      xs.forEach(cx => ys.forEach(cy => {
        const index = cy * 16 + (cx >> 3), mask = 1 << (cx & 7);
        if (on) bitmap[index] |= mask;
        else bitmap[index] &= ~mask;
      }));
    }
  }

  function fill(bitmap, x, y, mirrorX, mirrorY) {
    const original = bitmap.slice(), seen = new Uint8Array(128 * 64);
    const xs = mirrorX ? [x, 127 - x] : [x];
    const ys = mirrorY ? [y, 63 - y] : [y];
    const seeds = [];
    xs.forEach(px => ys.forEach(py => seeds.push(py * 128 + px)));
    let changed = false;
    for (const [seedIndex, seed] of seeds.entries()) {
      const sx = seed % 128, sy = Math.floor(seed / 128);
      if (original[sy * 16 + (sx >> 3)] & (1 << (sx & 7))) {
        if (seedIndex === 0) return false;
        continue;
      }
      if (seen[seed]) continue;
      const stack = [seed], area = [];
      let enclosed = true;
      while (stack.length) {
        const position = stack.pop(), px = position % 128, py = Math.floor(position / 128);
        if (seen[position]) continue;
        seen[position] = 1;
        const index = py * 16 + (px >> 3), mask = 1 << (px & 7);
        if (original[index] & mask) continue;
        area.push(position);
        if (px === 0 || px === 127 || py === 0 || py === 63) enclosed = false;
        if (px > 0) stack.push(position - 1);
        if (px < 127) stack.push(position + 1);
        if (py > 0) stack.push(position - 128);
        if (py < 63) stack.push(position + 128);
      }
      if (!enclosed) {
        if (seedIndex === 0) return false;
        continue;
      }
      for (const position of area) {
        const px = position % 128, py = Math.floor(position / 128);
        bitmap[py * 16 + (px >> 3)] |= 1 << (px & 7);
      }
      changed = true;
    }
    return changed;
  }

  if (typeof module !== "undefined" && module.exports) module.exports = {fill, brushOffsets, stamp};
  else root.ChikoFacePainterTools = {fill, brushOffsets, stamp};
})(globalThis);
