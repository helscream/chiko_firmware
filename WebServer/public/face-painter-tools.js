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

  function linePoints(x0, y0, x1, y1) {
    const points = [];
    let x = Math.round(x0), y = Math.round(y0);
    const tx = Math.round(x1), ty = Math.round(y1);
    const dx = Math.abs(tx - x), sx = x < tx ? 1 : -1;
    const dy = -Math.abs(ty - y), sy = y < ty ? 1 : -1;
    let error = dx + dy;
    for (;;) {
      points.push([x, y]);
      if (x === tx && y === ty) return points;
      const twice = 2 * error;
      if (twice >= dy) { error += dy; x += sx; }
      if (twice <= dx) { error += dx; y += sy; }
    }
  }

  function connect(samples, closed) {
    const points = [];
    const count = closed ? samples.length : samples.length - 1;
    for (let i = 0; i < count; i++) {
      const a = samples[i], b = samples[(i + 1) % samples.length];
      points.push(...linePoints(a[0], a[1], b[0], b[1]));
    }
    return points.length ? points : samples.map(([x, y]) => [Math.round(x), Math.round(y)]);
  }

  function splinePoints(controls) {
    if (controls.length < 2) return controls.map(({x, y}) => [x, y]);
    const samples = [];
    for (let i = 0; i < controls.length - 1; i++) {
      const p0 = controls[Math.max(0, i - 1)], p1 = controls[i];
      const p2 = controls[i + 1], p3 = controls[Math.min(controls.length - 1, i + 2)];
      const steps = Math.max(8, Math.ceil(Math.hypot(p2.x - p1.x, p2.y - p1.y)));
      for (let step = 0; step < steps; step++) {
        const t = step / steps, t2 = t * t, t3 = t2 * t;
        const at = (a, b, c, d) => .5 * (2 * b + (c - a) * t +
          (2 * a - 5 * b + 4 * c - d) * t2 + (3 * b - 3 * c + d - a) * t3);
        samples.push([at(p0.x, p1.x, p2.x, p3.x), at(p0.y, p1.y, p2.y, p3.y)]);
      }
    }
    const last = controls[controls.length - 1];
    samples.push([last.x, last.y]);
    return connect(samples, false);
  }

  function ellipsePoints(cx, cy, rx, ry, angle) {
    const steps = Math.max(32, Math.ceil(Math.PI * 4 * Math.max(rx, ry)));
    const cos = Math.cos(angle), sin = Math.sin(angle), samples = [];
    for (let i = 0; i < steps; i++) {
      const t = i * 2 * Math.PI / steps, ex = rx * Math.cos(t), ey = ry * Math.sin(t);
      samples.push([cx + ex * cos - ey * sin, cy + ex * sin + ey * cos]);
    }
    return connect(samples, true);
  }

  function drawPoints(bitmap, points, offsets, on, mirrorX, mirrorY) {
    for (const [x, y] of points) stamp(bitmap, x, y, offsets, on, mirrorX, mirrorY);
  }

  function flatten(bitmaps) {
    const result = new Uint8Array(1024);
    for (const bitmap of bitmaps) for (let i = 0; i < 1024; i++) result[i] |= bitmap[i];
    return result;
  }

  function lift(bitmap, rect) {
    const x0 = Math.max(0, rect.x), y0 = Math.max(0, rect.y);
    const x1 = Math.min(128, rect.x + rect.w), y1 = Math.min(64, rect.y + rect.h);
    const w = x1 - x0, h = y1 - y0;
    if (w <= 0 || h <= 0) return null;
    const cells = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const index = (y0 + y) * 16 + ((x0 + x) >> 3), mask = 1 << ((x0 + x) & 7);
      if (bitmap[index] & mask) { cells[y * w + x] = 1; bitmap[index] &= ~mask; }
    }
    return {x: x0, y: y0, w, h, cells};
  }

  function place(bitmap, selection, x, y, width, height) {
    for (let dy = 0; dy < height; dy++) for (let dx = 0; dx < width; dx++) {
      const sx = Math.floor(dx * selection.w / width), sy = Math.floor(dy * selection.h / height);
      const px = x + dx, py = y + dy;
      if (!selection.cells[sy * selection.w + sx] || px < 0 || px >= 128 || py < 0 || py >= 64) continue;
      bitmap[py * 16 + (px >> 3)] |= 1 << (px & 7);
    }
  }

  const api = {fill, brushOffsets, stamp, linePoints, splinePoints, ellipsePoints,
    drawPoints, flatten, lift, place};
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ChikoFacePainterTools = api;
})(globalThis);
