(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const codec = window.ChikoFaceCodec;
  const drawing = $("drawing"), preview = $("preview");
  const toolsApi = window.ChikoFacePainterTools;
  const MAX_LAYERS = 6, shapeTools = ["line", "spline", "ellipse"];
  const allTools = ["draw", "erase", "fill", "line", "spline", "ellipse", "select"];
  let layers = [{ id: 1, name: "Layer 1", alpha: 1, visible: true }], activeLayer = 1, nextLayerId = 2;
  let draft = null, drag = null, layerDrag = null, onionUrl = null;
  let phases = [[], [newFrame(200)], []];
  let phase = 1, frame = 0, tool = "draw", dirty = false, loadedSlot = -1;
  let loadedRevision = null;
  let editGeneration = 0;
  let faces = Array(6).fill(null), drawingPointer = null, lastPoint = null;
  let activeBrush = null;
  let brushShape = "square";
  let brushKey = "", brushOffsets = [];
  let cursorPosition = null, cursorOffsets = null;
  const fillCursorOffsets = [[0, 0]];
  let previewTimer = null, previewState = null;
  let previewFrameRequest = null, timelineFrames = [], timelinePlayhead = null;
  let history = [], redoHistory = [], historyCurrent, savedContent, strokeInProgress = false;
  let syncAvailable = false, refreshSequence = 0;

  function snapshot() {
    return {
      layers: layers.map((layer) => ({...layer})), activeLayer, nextLayerId, phase, frame,
      name: $("faceName").value,
      phases: phases.map((items) => items.map((item) => ({
        duration: item.duration,
        layers: layers.map((layer) => codec.toBase64(layerBits(item, layer.id))),
      }))),
    };
  }
  function contentKey(state) {
    return JSON.stringify([state.layers, state.name, state.phases]);
  }
  function updateHistoryButtons() {
    $("undo").disabled = !history.length && !draft;
    $("redo").disabled = !redoHistory.length;
  }
  function resetHistory() {
    history = []; redoHistory = [];
    historyCurrent = snapshot(); savedContent = contentKey(historyCurrent);
    dirty = false; updateHistoryButtons();
  }
  function recordHistory() {
    const next = snapshot();
    if (contentKey(next) !== contentKey(historyCurrent)) {
      history.push(historyCurrent);
      if (history.length > 100) history.shift();
      redoHistory = [];
    }
    historyCurrent = next;
    dirty = contentKey(next) !== savedContent;
    updateHistoryButtons();
  }
  function rememberSelection() {
    historyCurrent = snapshot();
  }
  function restoreHistory(state) {
    cancelDraft();
    drawingPointer = null; lastPoint = null; activeBrush = null; strokeInProgress = false;
    layers = state.layers.map((layer) => ({...layer}));
    activeLayer = state.activeLayer; nextLayerId = state.nextLayerId;
    phase = state.phase; frame = state.frame;
    phases = state.phases.map((items) => items.map((saved) => {
      const item = newFrame(saved.duration);
      saved.layers.forEach((bits, index) => { item.layers[layers[index].id] = codec.fromBase64(bits); });
      recompute(item);
      return item;
    }));
    $("phase").value = String(phase); $("faceName").value = state.name;
    historyCurrent = snapshot(); dirty = contentKey(historyCurrent) !== savedContent;
    editGeneration++; updateHistoryButtons(); render();
  }
  function travelHistory(redo) {
    if (strokeInProgress) return;
    commitDraft();
    const from = redo ? redoHistory : history, to = redo ? history : redoHistory;
    if (!from.length) return;
    to.push(snapshot());
    restoreHistory(from.pop());
  }
  $("undo").addEventListener("click", () => travelHistory(false));
  $("redo").addEventListener("click", () => travelHistory(true));
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey ||
        /^(INPUT|SELECT|TEXTAREA)$/.test(event.target && event.target.tagName) ||
        (event.target && event.target.isContentEditable)) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    travelHistory(key === "y" || event.shiftKey);
  });

  function newFrame(duration) {
    const item = { duration, layers: {}, pixels: new Uint8Array(codec.BYTES) };
    layers.forEach((layer) => { item.layers[layer.id] = new Uint8Array(codec.BYTES); });
    return item;
  }
  function layerBits(item, id) {
    if (!item.layers[id]) item.layers[id] = new Uint8Array(codec.BYTES);
    return item.layers[id];
  }
  function recompute(item) {
    item.pixels = toolsApi.flatten(layers.filter((layer) => layer.visible)
      .map((layer) => layerBits(item, layer.id)));
  }
  function recomputeAll() { phases.flat().forEach(recompute); }
  function activeLayerInfo() { return layers.find((layer) => layer.id === activeLayer); }
  function current() { return phases[phase][frame] || null; }
  function target() { return layerBits(current(), activeLayer); }
  function markDirty() {
    dirty = true; editGeneration++; updateSize();
    if (!strokeInProgress) recordHistory();
  }
  function storageBusy(busy) {
    ["slot", "newFace", "loadFace", "saveFace", "deleteFace"].forEach((id) => {
      $(id).disabled = busy;
    });
    if (!busy) updateSyncStatus();
  }
  function setStatus(message) { $("status").textContent = message; }
  function frameOverlay(items, selected, direction, count) {
    const opacity = new Uint8Array(128 * 64);
    for (let distance = 1; distance <= count; distance++) {
      const neighbor = items[selected + direction * distance];
      if (!neighbor) break;
      const strength = Math.round(128 - (distance - 1) * 102 / 22);
      for (let byte = 0; byte < codec.BYTES; byte++) {
        const bits = neighbor.pixels[byte];
        if (!bits) continue;
        for (let bit = 0; bit < 8; bit++) {
          const index = byte * 8 + bit;
          if ((bits & (1 << bit)) && !opacity[index]) opacity[index] = strength;
        }
      }
    }
    return opacity;
  }
  function paintEditor() {
    const item = current(), context = drawing.getContext("2d");
    const image = context.createImageData(128, 64);
    const pixels = new Uint8Array(128 * 64), extra = new Uint8Array(128 * 64);
    let previous, next;
    if (item) {
      const items = phases.flat();
      const selected = phases.slice(0, phase).reduce((total, frames) => total + frames.length, 0) + frame;
      previous = frameOverlay(items, selected, -1, Number($("previousFrames").value));
      next = frameOverlay(items, selected, 1, Number($("nextFrames").value));
      layers.forEach((layer) => {
        if (!layer.visible) return;
        const bits = layerBits(item, layer.id);
        for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++)
          if (bits[y * 16 + (x >> 3)] & (1 << (x & 7)))
            pixels[y * 128 + x] = 1;
      });
      const overlay = draftBits();
      if (overlay) for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++)
        if (overlay[y * 16 + (x >> 3)] & (1 << (x & 7))) extra[y * 128 + x] = 1;
    }
    for (let i = 0; i < 128 * 64; i++) {
      const index = i * 4;
      if (extra[i]) {
        image.data[index] = 190; image.data[index + 1] = 245; image.data[index + 2] = 255;
      } else if (pixels[i]) {
        image.data[index + 1] = 184; image.data[index + 2] = 230;
      } else if (item && (previous[i] || next[i])) {
        const before = previous[i] / 255, after = next[i] / 255;
        image.data[index] = Math.min(255, Math.round(255 * before + 160 * after));
        image.data[index + 1] = Math.min(255, Math.round(96 * (before + after)));
        image.data[index + 2] = Math.min(255, Math.round(24 * before + 255 * after));
      }
      image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    renderOverlay();
  }
  ["previousFrames", "nextFrames"].forEach((id) => $(id).addEventListener("input", () => {
    $(id + "Value").textContent = $(id).value;
    paintEditor();
  }));
  function paintCanvas(canvas, pixels) {
    const context = canvas.getContext("2d");
    const image = context.createImageData(128, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      const on = pixels && (pixels[y * 16 + (x >> 3)] & (1 << (x & 7)));
      const index = (y * 128 + x) * 4;
      image.data[index] = 0;
      image.data[index + 1] = on ? 184 : 0;
      image.data[index + 2] = on ? 230 : 0;
      image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }
  function updateSize() {
    const bytes = phases.flat().reduce((total, item) => total + codec.encode(item.pixels).length, 0);
    $("size").textContent = `${phases.flat().length} frames · ${bytes} compressed bitmap bytes (plus metadata).`;
  }
  function render() {
    commitDraft();
    const item = current();
    paintEditor();
    renderLayers();
    $("frames").replaceChildren();
    phases[phase].forEach((_, index) => {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = String(index + 1);
      button.classList.toggle("selected", index === frame);
      button.setAttribute("aria-label", `Frame ${index + 1}`);
      button.setAttribute("aria-pressed", index === frame ? "true" : "false");
      button.addEventListener("click", () => { commitDraft(); frame = index; rememberSelection(); render(); });
      $("frames").appendChild(button);
    });
    $("duration").disabled = !item;
    $("duration").value = item ? String(item.duration) : "";
    $("duplicateFrame").disabled = !item || phases[phase].length >= 8;
    $("deleteFrame").disabled = !item;
    $("moveEarlier").disabled = !item || frame === 0;
    $("moveLater").disabled = !item || frame >= phases[phase].length - 1;
    $("addFrame").disabled = phases[phase].length >= 8;
    updateSize();
    updatePixelCursor();
    if (!previewState) renderTimeline(phases);
  }
  function layerButton(icon, label, handler) {
    const button = document.createElement("button");
    button.type = "button";
    if (window.ChikoIcons) window.ChikoIcons.set(button, icon, label);
    else button.setAttribute("aria-label", label);
    button.addEventListener("click", handler);
    return button;
  }
  function selectLayer(id) {
    commitDraft(); activeLayer = id;
    rememberSelection();
    [...$("layers").children].forEach((row) => {
      const active = Number(row.dataset.id) === id;
      row.classList.toggle("active", active);
      row.setAttribute("aria-current", active ? "true" : "false");
    });
    updatePixelCursor();
  }
  function renderLayers() {
    const list = $("layers");
    list.replaceChildren();
    [...layers].reverse().forEach((layer) => {
      const row = document.createElement("li");
      row.className = "layer-row" + (layer.id === activeLayer ? " active" : "");
      row.dataset.id = String(layer.id);
      row.setAttribute("aria-current", layer.id === activeLayer ? "true" : "false");
      const handle = document.createElement("button");
      handle.type = "button"; handle.className = "layer-handle";
      if (window.ChikoIcons) window.ChikoIcons.set(handle, "drag", "Reorder layer (drag, or use the up and down arrow keys)");
      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        layerDrag = { pointer: event.pointerId, row };
        row.classList.add("dragging");
      });
      handle.addEventListener("pointermove", (event) => {
        if (!layerDrag || event.pointerId !== layerDrag.pointer) return;
        const rows = [...list.children].filter((other) => other !== row);
        const before = rows.find((other) => {
          const bounds = other.getBoundingClientRect();
          return event.clientY < bounds.top + bounds.height / 2;
        });
        if (before) list.insertBefore(row, before); else list.appendChild(row);
      });
      const finish = (event) => {
        if (!layerDrag || event.pointerId !== layerDrag.pointer) return;
        layerDrag = null;
        row.classList.remove("dragging");
        const order = [...list.children].map((item) => Number(item.dataset.id)).reverse();
        if (order.join() !== layers.map((item) => item.id).join()) {
          commitDraft();
          layers = order.map((id) => layers.find((item) => item.id === id));
          recomputeAll(); markDirty();
        }
        renderLayers(); paintEditor();
      };
      handle.addEventListener("pointerup", finish);
      handle.addEventListener("pointercancel", finish);
      handle.addEventListener("keydown", (event) => {
        const delta = event.key === "ArrowUp" ? 1 : event.key === "ArrowDown" ? -1 : 0;
        const index = layers.indexOf(layer), target = index + delta;
        if (!delta || target < 0 || target >= layers.length) return;
        event.preventDefault();
        commitDraft();
        [layers[index], layers[target]] = [layers[target], layers[index]];
        recomputeAll(); markDirty(); renderLayers(); paintEditor();
        const buttons = list.querySelectorAll(".layer-handle");
        if (buttons[layers.length - 1 - target]) buttons[layers.length - 1 - target].focus();
      });
      const visible = layerButton(layer.visible ? "visible" : "hidden",
        layer.visible ? "Hide layer" : "Show layer", () => {
          commitDraft(); layer.visible = !layer.visible;
          recomputeAll(); markDirty(); renderLayers(); paintEditor();
        });
      visible.setAttribute("aria-pressed", layer.visible ? "true" : "false");
      const name = document.createElement("input");
      name.type = "text"; name.className = "layer-name"; name.maxLength = 24; name.value = layer.name;
      name.setAttribute("aria-label", "Layer name");
      name.addEventListener("focus", () => { if (layer.id !== activeLayer) selectLayer(layer.id); });
      name.addEventListener("change", () => {
        const next = name.value.trim();
        if (!next) { name.value = layer.name; return; }
        layer.name = next.slice(0, 24); markDirty();
      });
      row.addEventListener("pointerdown", (event) => {
        if (event.target === row && layer.id !== activeLayer) selectLayer(layer.id);
      });
      row.append(handle, visible, name);
      list.appendChild(row);
    });
    $("addLayer").disabled = layers.length >= MAX_LAYERS;
    $("duplicateLayer").disabled = layers.length >= MAX_LAYERS;
    $("deleteLayer").disabled = layers.length <= 1;
  }
  $("addLayer").addEventListener("click", () => {
    if (layers.length >= MAX_LAYERS) return;
    commitDraft();
    const layer = { id: nextLayerId++, name: `Layer ${layers.length + 1}`, alpha: 1, visible: true };
    layers.push(layer); activeLayer = layer.id; phases.flat().forEach((item) => layerBits(item, layer.id));
    markDirty(); renderLayers();
  });
  $("duplicateLayer").addEventListener("click", () => {
    if (layers.length >= MAX_LAYERS) return;
    commitDraft();
    const source = activeLayerInfo();
    const layer = { id: nextLayerId++, name: `${source.name} copy`.slice(0, 24), alpha: 1, visible: source.visible };
    layers.splice(layers.indexOf(source) + 1, 0, layer);
    phases.flat().forEach((item) => layerBits(item, layer.id).set(layerBits(item, source.id)));
    activeLayer = layer.id; recomputeAll(); markDirty(); renderLayers(); paintEditor();
  });
  $("deleteLayer").addEventListener("click", () => {
    if (layers.length <= 1) return;
    commitDraft();
    const index = layers.indexOf(activeLayerInfo());
    phases.flat().forEach((item) => { delete item.layers[activeLayer]; });
    layers.splice(index, 1);
    activeLayer = layers[Math.min(index, layers.length - 1)].id;
    recomputeAll(); markDirty(); renderLayers(); paintEditor();
  });

  function applyOnion() {
    const image = $("onionImage");
    image.style.opacity = String(Number($("onionOpacity").value) / 100);
    image.style.transform = `translate(${$("onionX").value}%, ${$("onionY").value}%) scale(${Number($("onionScale").value) / 100})`;
    image.hidden = !onionUrl || !$("onionShow").checked;
  }
  $("onionFile").addEventListener("change", () => {
    const file = $("onionFile").files && $("onionFile").files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) { setStatus("Choose an image file for the onion layer."); return; }
    if (onionUrl) URL.revokeObjectURL(onionUrl);
    onionUrl = URL.createObjectURL(file);
    $("onionImage").src = onionUrl;
    $("onionShow").checked = true;
    $("onionControls").hidden = false;
    applyOnion();
  });
  ["onionOpacity", "onionScale", "onionX", "onionY"].forEach((id) => $(id).addEventListener("input", applyOnion));
  $("onionShow").addEventListener("change", applyOnion);
  $("onionRemove").addEventListener("click", () => {
    if (onionUrl) URL.revokeObjectURL(onionUrl);
    onionUrl = null; $("onionImage").removeAttribute("src"); $("onionFile").value = "";
    $("onionControls").hidden = true; applyOnion();
  });

  function selectedBrush() {
    const shape = brushShape, size = Number($("brushScale").value);
    const key = `${shape}:${size}`;
    if (key !== brushKey) {
      brushOffsets = window.ChikoFacePainterTools.brushOffsets(shape, size);
      brushKey = key;
    }
    return brushOffsets;
  }
  function stroke(from, to) {
    let x = from.x, y = from.y;
    const dx = Math.abs(to.x - x), sx = x < to.x ? 1 : -1;
    const dy = -Math.abs(to.y - y), sy = y < to.y ? 1 : -1;
    let error = dx + dy;
    for (;;) {
      window.ChikoFacePainterTools.stamp(target(), x, y,
        activeBrush, tool === "draw",
        $("mirrorX").checked, $("mirrorY").checked);
      if (x === to.x && y === to.y) break;
      const twice = 2 * error;
      if (twice >= dy) { error += dy; x += sx; }
      if (twice <= dx) { error += dx; y += sy; }
    }
    recompute(current());
    paintEditor();
    markDirty();
  }
  function point(event) {
    const bounds = drawing.getBoundingClientRect();
    return { x: Math.max(0, Math.min(127, Math.floor((event.clientX - bounds.left) * 128 / bounds.width))),
      y: Math.max(0, Math.min(63, Math.floor((event.clientY - bounds.top) * 64 / bounds.height))) };
  }
  function plainCursor() { return tool === "fill" || tool === "select"; }
  function updatePixelCursor() {
    const bounds = drawing.getBoundingClientRect();
    const cursor = $("pixelCursor");
    const hidden = !cursorPosition || !current() ||
      cursorPosition.clientX < bounds.left || cursorPosition.clientX >= bounds.right ||
      cursorPosition.clientY < bounds.top || cursorPosition.clientY >= bounds.bottom;
    cursor.toggleAttribute("hidden", hidden);
    $("canvasWrap").classList.toggle("brush-cursor", !hidden &&
      !plainCursor() && cursorPosition.pointerType !== "touch");
    if (hidden) return;
    const selected = point(cursorPosition);
    const offsets = plainCursor() ? fillCursorOffsets : (activeBrush || selectedBrush());
    $("pixelCursorBrush").setAttribute("transform", `translate(${selected.x} ${selected.y})`);
    if (cursorOffsets !== offsets) {
      cursorOffsets = offsets;
      const cells = new Set(offsets.map(([x, y]) => `${x},${y}`));
      const outline = [];
      offsets.forEach(([x, y]) => {
        if (!cells.has(`${x},${y - 1}`)) outline.push(`M${x} ${y}h1`);
        if (!cells.has(`${x + 1},${y}`)) outline.push(`M${x + 1} ${y}v1`);
        if (!cells.has(`${x},${y + 1}`)) outline.push(`M${x} ${y + 1}h1`);
        if (!cells.has(`${x - 1},${y}`)) outline.push(`M${x} ${y}v1`);
      });
      $("pixelCursorPath").setAttribute("d", offsets.map(([x, y]) =>
        `M${x} ${y}h1v1h-1z`).join(""));
      $("pixelCursorHalo").setAttribute("d", outline.join(""));
      $("pixelCursorOutline").setAttribute("d", outline.join(""));
    }
  }
  function showPixelCursor(event) {
    cursorPosition = {clientX: event.clientX, clientY: event.clientY,
      pointerType: event.pointerType};
    updatePixelCursor();
  }
  function fill(start) {
    const item = current(), merged = item.pixels.slice();
    if (toolsApi.fill(merged, start.x, start.y, $("mirrorX").checked, $("mirrorY").checked)) {
      const bits = target();
      merged.forEach((value, index) => { bits[index] |= value; });
      recompute(item); paintEditor(); markDirty(); setStatus("");
    } else setStatus("Select an enclosed, unlit area to fill.");
  }
  function pointF(event) {
    const bounds = drawing.getBoundingClientRect();
    return { x: Math.max(0, Math.min(128, (event.clientX - bounds.left) * 128 / bounds.width)),
      y: Math.max(0, Math.min(64, (event.clientY - bounds.top) * 64 / bounds.height)),
      unit: 128 / bounds.width };
  }
  function pointsOf(d) {
    return d.type === "ellipse" ? toolsApi.ellipsePoints(d.cx, d.cy, d.rx, d.ry, d.angle)
      : toolsApi.splinePoints(d.points);
  }
  function draftBits() {
    if (!draft) return null;
    const bits = new Uint8Array(codec.BYTES);
    if (draft.type === "select") {
      if (draft.sel) toolsApi.place(bits, draft.sel, draft.x, draft.y, draft.w, draft.h);
    } else toolsApi.drawPoints(bits, pointsOf(draft), selectedBrush(), true,
      $("mirrorX").checked, $("mirrorY").checked);
    return bits;
  }
  function draftHandles() {
    if (!draft) return [];
    if (draft.points) return draft.points.map((p, index) => ({ kind: "point", index, x: p.x + .5, y: p.y + .5 }));
    if (draft.type === "ellipse") {
      const cos = Math.cos(draft.angle), sin = Math.sin(draft.angle);
      const at = (x, y) => ({ x: draft.cx + .5 + x * cos - y * sin, y: draft.cy + .5 + x * sin + y * cos });
      return [{ kind: "center", ...at(0, 0) }, { kind: "rx", ...at(draft.rx, 0) },
        { kind: "ry", ...at(0, draft.ry) }, { kind: "rot", ...at(0, -draft.ry - 5) }];
    }
    if (draft.sel) return [[0, 0], [1, 0], [0, 1], [1, 1]].map(([cx, cy]) =>
      ({ kind: "corner", cx, cy, x: draft.x + cx * draft.w, y: draft.y + cy * draft.h }));
    return [];
  }
  function hitHandle(u) {
    const radius = Math.max(3, 14 * u.unit);
    let best = null, bestDistance = radius;
    draftHandles().forEach((handle) => {
      const distance = Math.hypot(handle.x - u.x, handle.y - u.y);
      if (distance <= bestDistance) { best = handle; bestDistance = distance; }
    });
    return best;
  }
  function renderOverlay() {
    let html = "";
    if (draft) {
      const dot = (x, y, kind) => `<circle class="${kind}" cx="${x}" cy="${y}" r="2"/>`;
      if (draft.type === "select") {
        const x0 = draft.sel ? draft.x : Math.min(draft.x0, draft.x1);
        const y0 = draft.sel ? draft.y : Math.min(draft.y0, draft.y1);
        const w = draft.sel ? draft.w : Math.abs(draft.x1 - draft.x0) + 1;
        const h = draft.sel ? draft.h : Math.abs(draft.y1 - draft.y0) + 1;
        html += `<rect class="marquee" x="${x0}" y="${y0}" width="${w}" height="${h}"/>`;
      }
      if (draft.type === "ellipse") {
        const [center, rx, ry, rot] = draftHandles();
        html += `<path class="guide" d="M${center.x} ${center.y}L${rx.x} ${rx.y}M${center.x} ${center.y}L${ry.x} ${ry.y}M${ry.x} ${ry.y}`
          + `L${center.x * 2 - ry.x} ${center.y * 2 - ry.y}L${rot.x} ${rot.y}"/>`;
      }
      draftHandles().forEach((handle) => { html += dot(handle.x, handle.y, "handle " + handle.kind); });
    }
    const overlay = $("shapeOverlay");
    if (overlay.dataset.html !== html) { overlay.innerHTML = html; overlay.dataset.html = html; }
    $("shapeActions").hidden = !draft;
    updateHistoryButtons();
  }
  function commitDraft() {
    if (!draft) return;
    const d = draft;
    draft = null; drag = null;
    if (d.item) {
      if (d.type === "select") toolsApi.place(d.bits, d.sel, d.x, d.y, d.w, d.h);
      else toolsApi.drawPoints(d.bits, pointsOf(d), selectedBrush(), true,
        $("mirrorX").checked, $("mirrorY").checked);
      recompute(d.item); markDirty();
    }
    paintEditor();
  }
  function cancelDraft() {
    if (!draft) return;
    const d = draft;
    draft = null; drag = null;
    if (d.type === "select" && d.sel) { d.bits.set(d.snapshot); recompute(d.item); }
    paintEditor();
  }
  function draftDown(event) {
    editGeneration++;
    const u = pointF(event), cell = point(event), item = current();
    const hit = draft && draft.type === tool ? hitHandle(u) : null;
    if (tool === "select") {
      if (draft && draft.sel) {
        if (hit) {
          drag = { kind: "corner", hit, rect: { x: draft.x, y: draft.y, w: draft.w, h: draft.h } };
          return;
        }
        if (u.x >= draft.x && u.x <= draft.x + draft.w && u.y >= draft.y && u.y <= draft.y + draft.h) {
          drag = { kind: "move", dx: u.x - draft.x, dy: u.y - draft.y };
          return;
        }
        commitDraft();
      }
      draft = { type: "select", x0: cell.x, y0: cell.y, x1: cell.x, y1: cell.y, sel: null };
      drag = { kind: "marquee" };
    } else if (tool === "ellipse") {
      if (hit) {
        drag = { kind: hit.kind, dx: u.x - .5 - draft.cx, dy: u.y - .5 - draft.cy };
      } else {
        commitDraft();
        draft = { type: "ellipse", item, bits: target(), cx: u.x - .5, cy: u.y - .5, rx: 1, ry: 1, angle: 0 };
        drag = { kind: "create", sx: u.x - .5, sy: u.y - .5 };
      }
    } else {
      if (hit) drag = { kind: "point", index: hit.index };
      else {
        if (draft && (tool === "line" || draft.points.length >= 16)) commitDraft();
        if (!draft) draft = { type: tool, item, bits: target(), points: tool === "line" ? [cell] : [] };
        draft.points.push(cell);
        drag = { kind: "point", index: draft.points.length - 1 };
      }
    }
    paintEditor();
  }
  function dragMove(event) {
    editGeneration++;
    const u = pointF(event), cell = point(event), cx = u.x - .5, cy = u.y - .5;
    if (drag.kind === "point") draft.points[drag.index] = cell;
    else if (drag.kind === "marquee") { draft.x1 = cell.x; draft.y1 = cell.y; }
    else if (drag.kind === "create") {
      draft.cx = (cx + drag.sx) / 2; draft.cy = (cy + drag.sy) / 2;
      draft.rx = Math.max(1, Math.abs(cx - drag.sx) / 2); draft.ry = Math.max(1, Math.abs(cy - drag.sy) / 2);
    } else if (drag.kind === "center") { draft.cx = cx - drag.dx; draft.cy = cy - drag.dy; }
    else if (drag.kind === "rx")
      draft.rx = Math.max(1, (cx - draft.cx) * Math.cos(draft.angle) + (cy - draft.cy) * Math.sin(draft.angle));
    else if (drag.kind === "ry")
      draft.ry = Math.max(1, -(cx - draft.cx) * Math.sin(draft.angle) + (cy - draft.cy) * Math.cos(draft.angle));
    else if (drag.kind === "rot")
      draft.angle = Math.atan2(cy - draft.cy, cx - draft.cx) + Math.PI / 2;
    else if (drag.kind === "move") {
      draft.x = Math.max(1 - draft.w, Math.min(127, Math.round(u.x - drag.dx)));
      draft.y = Math.max(1 - draft.h, Math.min(63, Math.round(u.y - drag.dy)));
    } else if (drag.kind === "corner") {
      const { rect, hit } = drag, nx = Math.round(u.x), ny = Math.round(u.y);
      const ax = hit.cx ? rect.x : rect.x + rect.w, ay = hit.cy ? rect.y : rect.y + rect.h;
      draft.x = Math.min(ax, nx); draft.w = Math.max(1, Math.abs(nx - ax));
      draft.y = Math.min(ay, ny); draft.h = Math.max(1, Math.abs(ny - ay));
    }
    paintEditor();
  }
  function finishDrag() {
    const finished = drag;
    drag = null;
    if (!finished || finished.kind !== "marquee" || !draft) return;
    const rect = { x: Math.min(draft.x0, draft.x1), y: Math.min(draft.y0, draft.y1),
      w: Math.abs(draft.x1 - draft.x0) + 1, h: Math.abs(draft.y1 - draft.y0) + 1 };
    const item = current(), bits = target(), snapshot = bits.slice();
    const sel = toolsApi.lift(bits, rect);
    if (!sel || !sel.cells.some(Boolean)) { bits.set(snapshot); draft = null; }
    else {
      draft = { type: "select", item, bits, snapshot, sel, x: sel.x, y: sel.y, w: sel.w, h: sel.h };
      recompute(item);
    }
    paintEditor();
  }
  drawing.addEventListener("pointerdown", (event) => {
    if (!current() || drawingPointer !== null || event.button > 0) return;
    event.preventDefault();
    showPixelCursor(event);
    if (!activeLayerInfo().visible) { setStatus("Show the active layer before editing it."); return; }
    if (tool === "fill") { fill(point(event)); return; }
    setStatus("");
    drawingPointer = event.pointerId;
    drawing.setPointerCapture(event.pointerId);
    if (shapeTools.includes(tool) || tool === "select") { draftDown(event); return; }
    strokeInProgress = true;
    activeBrush = selectedBrush();
    lastPoint = point(event); stroke(lastPoint, lastPoint);
  });
  drawing.addEventListener("pointermove", (event) => {
    showPixelCursor(event);
    if (event.pointerId !== drawingPointer) return;
    if (drag) { dragMove(event); return; }
    if (!lastPoint) return;
    const next = point(event); stroke(lastPoint, next); lastPoint = next;
  });
  function endStroke(event) {
    if (event.pointerId === drawingPointer) {
      finishDrag(); drawingPointer = null; lastPoint = null; activeBrush = null;
      if (strokeInProgress) { strokeInProgress = false; recordHistory(); }
    }
    if (event.pointerType === "touch" || event.type === "pointercancel") cursorPosition = null;
    updatePixelCursor();
  }
  drawing.addEventListener("pointerleave", () => { cursorPosition = null; updatePixelCursor(); });
  drawing.addEventListener("pointerup", endStroke);
  drawing.addEventListener("pointercancel", endStroke);
  drawing.addEventListener("lostpointercapture", endStroke);
  allTools.forEach((name) => $(name + "Tool").addEventListener("click", () => {
    if (tool !== name) commitDraft();
    tool = name;
    $("brushSize").hidden = name === "fill" || name === "select";
    allTools.forEach(selected =>
      $(selected + "Tool").setAttribute("aria-pressed", selected === name ? "true" : "false"));
    updatePixelCursor();
  }));
  $("applyShape").addEventListener("click", commitDraft);
  $("cancelShape").addEventListener("click", cancelDraft);
  window.addEventListener("keydown", (event) => {
    if (!draft || /^(INPUT|SELECT|TEXTAREA)$/.test(event.target && event.target.tagName)) return;
    if (event.key === "Enter") { event.preventDefault(); commitDraft(); }
    else if (event.key === "Escape") { event.preventDefault(); cancelDraft(); }
  });
  const brushShapes = ["square", "rectangle", "diagonal", "reverse-diagonal"];
  brushShapes.forEach(shape => $("brush-shape-" + shape).addEventListener("click", () => {
    brushShape = shape;
    brushShapes.forEach(selected => $("brush-shape-" + selected)
      .setAttribute("aria-pressed", selected === shape ? "true" : "false"));
    updatePixelCursor();
    if (draft) paintEditor();
  }));
  $("brushScale").addEventListener("input", () => {
    $("brushSizeValue").textContent = $("brushScale").value;
    updatePixelCursor();
    if (draft) paintEditor();
  });
  ["X", "Y"].forEach(axis => $("mirror" + axis).addEventListener("change", () => {
    $("canvasWrap").classList.toggle("mirror-" + axis.toLowerCase(), $("mirror" + axis).checked);
    if (draft) paintEditor();
  }));
  $("clearFrame").addEventListener("click", () => {
    commitDraft();
    if (current()) {
      Object.values(current().layers).forEach((bits) => bits.fill(0));
      markDirty(); recompute(current()); render();
    }
  });
  $("phase").addEventListener("change", () => {
    commitDraft(); phase = Number($("phase").value); frame = 0; rememberSelection(); render();
  });
  $("addFrame").addEventListener("click", () => {
    if (phases[phase].length >= 8) return;
    commitDraft();
    phases[phase].push(newFrame(200));
    frame = phases[phase].length - 1; markDirty(); render();
  });
  $("duplicateFrame").addEventListener("click", () => {
    if (!current() || phases[phase].length >= 8) return;
    commitDraft();
    const item = current(), copy = newFrame(item.duration);
    layers.forEach((layer) => copy.layers[layer.id].set(layerBits(item, layer.id)));
    recompute(copy);
    phases[phase].splice(frame + 1, 0, copy);
    frame++; markDirty(); render();
  });
  $("deleteFrame").addEventListener("click", () => {
    if (!current()) return;
    commitDraft();
    phases[phase].splice(frame, 1); frame = Math.max(0, Math.min(frame, phases[phase].length - 1));
    markDirty(); render();
  });
  function move(delta) {
    const target = frame + delta;
    if (target < 0 || target >= phases[phase].length) return;
    commitDraft();
    [phases[phase][frame], phases[phase][target]] = [phases[phase][target], phases[phase][frame]];
    frame = target; markDirty(); render();
  }
  $("moveEarlier").addEventListener("click", () => move(-1));
  $("moveLater").addEventListener("click", () => move(1));
  $("duration").addEventListener("change", () => {
    const duration = Number($("duration").value);
    if (!current() || !Number.isInteger(duration) || duration < 20 || duration > 60000) {
      setStatus("Duration must be a whole number from 20 to 60000 milliseconds.");
      if (current()) $("duration").value = String(current().duration);
      return;
    }
    current().duration = duration; markDirty(); setStatus("");
    if (!previewState) renderTimeline(phases);
  });
  $("faceName").addEventListener("input", markDirty);

  function renderTimeline(source) {
    const track = $("timelineTrack"), names = ["Enter", "Loop", "Exit"];
    const total = source.flat().reduce((sum, item) => sum + item.duration, 0);
    track.replaceChildren();
    track.style.width = `${Math.min(3000, Math.max(320, total * .08))}px`;
    timelineFrames = source.map((items, phaseIndex) => items.map((item, index) => {
      const cell = document.createElement("div");
      cell.className = "timeline-frame";
      cell.dataset.phase = String(phaseIndex);
      cell.style.flex = `${item.duration} 1 0`;
      cell.setAttribute("role", "listitem");
      cell.setAttribute("aria-label", `${names[phaseIndex]} frame ${index + 1}, ${item.duration} milliseconds`);
      cell.title = `${names[phaseIndex]} ${index + 1}: ${item.duration} ms`;
      const label = document.createElement("span");
      label.textContent = `${names[phaseIndex]} ${index + 1}`;
      const duration = document.createElement("span");
      duration.textContent = `${item.duration} ms`;
      cell.append(label, duration);
      track.appendChild(cell);
      return cell;
    }));
    if (!total) {
      const empty = document.createElement("span");
      empty.className = "timeline-empty";
      empty.textContent = "No frames yet.";
      track.appendChild(empty);
    }
    timelinePlayhead = document.createElement("span");
    timelinePlayhead.className = "timeline-playhead";
    timelinePlayhead.hidden = true;
    timelinePlayhead.setAttribute("aria-hidden", "true");
    track.appendChild(timelinePlayhead);
  }
  function stopPreviewTimer() {
    if (previewTimer !== null) clearTimeout(previewTimer);
    if (previewFrameRequest !== null) cancelAnimationFrame(previewFrameRequest);
    previewTimer = null;
    previewFrameRequest = null;
  }
  function movePlayhead(phaseIndex, index, duration) {
    if (previewFrameRequest !== null) cancelAnimationFrame(previewFrameRequest);
    const cell = timelineFrames[phaseIndex][index], track = $("timelineTrack");
    track.querySelectorAll(".is-playing").forEach(element => element.classList.remove("is-playing"));
    cell.classList.add("is-playing");
    timelinePlayhead.hidden = false;
    const start = performance.now();
    function tick(now) {
      const bounds = cell.getBoundingClientRect(), trackBounds = track.getBoundingClientRect();
      const progress = Math.min(1, Math.max(0, (now - start) / duration));
      const left = bounds.left - trackBounds.left + bounds.width * progress;
      timelinePlayhead.style.left = `${left}px`;
      const scroll = $("timelineScroll");
      if (left < scroll.scrollLeft || left > scroll.scrollLeft + scroll.clientWidth)
        scroll.scrollLeft = Math.max(0, left - scroll.clientWidth / 2);
      previewFrameRequest = progress < 1 ? requestAnimationFrame(tick) : null;
    }
    tick(start);
  }
  function previewStep() {
    if (!previewState) return;
    previewTimer = null;
    const state = previewState;
    for (let attempts = 0; attempts < 3; attempts++) {
      const items = state.phases[state.phase];
      if (state.index < items.length) {
        const index = state.index++, item = items[index];
        paintCanvas(preview, item.pixels);
        movePlayhead(state.phase, index, item.duration);
        previewTimer = setTimeout(previewStep, item.duration);
        return;
      }
      if (state.phase === 0) { state.phase = 1; state.index = 0; }
      else if (state.phase === 1 && items.length) state.index = 0;
      else if (state.phase === 1) return;
      else { stopPreviewTimer(); previewState = null; renderTimeline(phases); return; }
    }
  }
  $("previewStart").addEventListener("click", () => {
    if (!phases[0].length && !phases[1].length) {
      setStatus("Add an Enter or Loop frame to preview."); return;
    }
    stopPreviewTimer();
    commitDraft();
    previewState = { phase: 0, index: 0,
      phases: phases.map((items) => items.map((item) => ({ duration: item.duration, pixels: item.pixels.slice() }))) };
    renderTimeline(previewState.phases);
    previewStep();
  });
  $("previewStop").addEventListener("click", () => {
    if (!previewState) return;
    stopPreviewTimer(); previewState.phase = 2; previewState.index = 0; previewStep();
  });

  async function api(path, values) {
    const init = values ? { method: "POST", body: new URLSearchParams(values) } : { cache: "no-store" };
    const response = await fetch(path, init);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  }
  function updateSyncStatus() {
    const saved = faces[Number($("slot").value)];
    $("saveFace").disabled = Boolean(saved && !saved.canModify);
    $("deleteFace").disabled = !saved || !saved.canModify;
    $("syncStatus").textContent = !syncAvailable ? "Sync status unavailable." : saved
      ? (saved.synced ? "Robot has this version for offline playback." : "Saved in cloud; waiting for robot synchronization.")
      : "This slot is empty.";
  }
  function renderFaces() {
    const selected = $("slot").value || "0";
    $("slot").replaceChildren();
    $("faceSyncList").replaceChildren();
    faces.forEach((saved, index) => {
      const state = !syncAvailable ? "Sync status unavailable" : saved && saved.synced ? "Synced" : "Pending sync";
      const option = document.createElement("option"); option.value = String(index);
      option.textContent = `${index + 1}: ${saved ? `${saved.name} — ${state}` : "Empty"}`;
      $("slot").appendChild(option);
      if (!saved) return;
      const row = document.createElement("li"), button = document.createElement("button");
      button.type = "button"; button.textContent = `${index + 1}: ${saved.name}`;
      button.addEventListener("click", () => { $("slot").value = String(index); updateSyncStatus(); });
      const icon = document.createElement("span");
      icon.className = `face-sync-icon ${syncAvailable && saved.synced ? "synced" : ""}`;
      icon.setAttribute("role", "img"); icon.setAttribute("aria-label", state); icon.title = state;
      if (window.ChikoIcons) icon.innerHTML = window.ChikoIcons.svg(
        !syncAvailable ? "syncUnknown" : saved.synced ? "syncSynced" : "syncPending");
      else icon.textContent = state;
      row.append(button, icon); $("faceSyncList").appendChild(row);
    });
    $("slot").value = selected; updateSyncStatus();
  }
  async function refreshFaces() {
    const sequence = ++refreshSequence;
    try {
      const result = await api("/api/faces");
      if (sequence !== refreshSequence) return;
      faces = result.faces; syncAvailable = true; renderFaces();
    } catch (error) {
      if (sequence !== refreshSequence) return;
      syncAvailable = false; renderFaces();
      throw error;
    }
  }
  $("slot").addEventListener("change", updateSyncStatus);
  function discardEdits() { return (!dirty && !draft) || confirm("Discard unsaved face changes?"); }
  $("newFace").addEventListener("click", () => {
    if (!discardEdits()) return;
    cancelDraft();
    layers = [{ id: 1, name: "Layer 1", alpha: 1, visible: true }]; activeLayer = 1; nextLayerId = 2;
    phases = [[], [newFrame(200)], []];
    phase = 1; frame = 0; $("phase").value = "1"; $("faceName").value = "";
    loadedSlot = -1; loadedRevision = null; editGeneration++; resetHistory(); render(); setStatus("New face ready.");
  });
  $("loadFace").addEventListener("click", async () => {
    if (!discardEdits()) return;
    const slot = Number($("slot").value);
    const generation = editGeneration;
    storageBusy(true);
    try {
      const { meta, frames } = await api("/api/faces/load", { slot });
      if (typeof meta.name !== "string" || !meta.name.trim() || meta.name.length > 24 ||
          !Array.isArray(meta.counts) || meta.counts.length !== 3 ||
          meta.counts.some((count) => !Number.isInteger(count) || count < 0 || count > 8) ||
          !Array.isArray(meta.durations) ||
          meta.durations.length !== meta.counts.reduce((sum, count) => sum + count, 0))
        throw new Error("Face metadata is invalid.");
      let index = 0;
      let nextLayers = [{ id: 1, name: "Layer 1", alpha: 1, visible: true }];
      const layerApi = window.ChikoFaceLayers;
      if (frames.layerMeta !== undefined) {
        if (!layerApi) throw new Error("Layer support is unavailable.");
        nextLayers = layerApi.decodeMeta(frames.layerMeta)
          .map((layer, position) => ({ id: position + 1, ...layer, alpha: 1 }));
      }
      const previousLayers = layers;
      layers = nextLayers;
      let next;
      try {
        next = meta.counts.map((count) => Array.from({ length: count }, () => {
          const duration = meta.durations[index], encoded = frames[`frame${index}`];
          if (!Number.isInteger(duration) || duration < 20 || duration > 60000)
            throw new Error("Invalid frame duration.");
          const item = newFrame(duration);
          if (frames.layerMeta !== undefined)
            layerApi.decodeFrame(codec, frames[`layers${index}`], layers.length)
              .forEach((bits, position) => { item.layers[position + 1] = bits; });
          else item.layers[1] = codec.decode(codec.fromBase64(encoded));
          recompute(item);
          index++;
          return item;
        }));
      } catch (error) { layers = previousLayers; throw error; }
      if (editGeneration !== generation) {
        layers = previousLayers;
        throw new Error("The editor changed while loading; your edits were retained.");
      }
      cancelDraft();
      activeLayer = layers[layers.length - 1].id; nextLayerId = layers.length + 1;
      phases = next; phase = phases[1].length ? 1 : 0; frame = 0;
      $("phase").value = String(phase); $("faceName").value = meta.name;
      loadedSlot = slot; loadedRevision = meta.revision; editGeneration++; resetHistory(); render(); setStatus("Face loaded.");
    } catch (error) { setStatus("Unable to load face: " + error.message); }
    finally { storageBusy(false); }
  });
  $("saveFace").addEventListener("click", async () => {
    const slot = Number($("slot").value), name = $("faceName").value.trim();
    if (!name || name.length > 24) { setStatus("Enter a face name (up to 24 characters)."); return; }
    if (!phases[0].length && !phases[1].length) { setStatus("Add an Enter or Loop frame."); return; }
    if (faces[slot] && loadedSlot !== slot && !confirm("Replace the saved face in this slot?")) return;
    commitDraft();
    const items = phases.flat();
    const face = { slot, name, counts: phases.map((items) => items.length),
      durations: items.map((item) => item.duration),
      frames: items.map((item) => codec.toBase64(codec.encode(item.pixels))) };
    if (window.ChikoFaceLayers) {
      face.layerMeta = window.ChikoFaceLayers.encodeMeta(layers);
      face.layerFrames = items.map((item) => window.ChikoFaceLayers.encodeFrame(codec,
        layers.map((layer) => layerBits(item, layer.id))));
    }
    const savedSnapshot = contentKey(snapshot());
    storageBusy(true);
    try {
      const expectedRevision = loadedSlot === slot ? loadedRevision : faces[slot]?.revision || "";
      const result = await api("/api/faces/save", { face: JSON.stringify(face), expectedRevision });
      loadedSlot = slot; loadedRevision = result.revision;
      savedContent = savedSnapshot;
      dirty = Boolean(draft) || contentKey(snapshot()) !== savedContent;
      try { await refreshFaces(); }
      catch (error) {
        setStatus("Saved to cloud, but unable to refresh face status: " + error.message);
        return;
      }
      setStatus(dirty ? "Saved to cloud; newer edits are not saved." :
        "Saved to cloud. The robot will synchronize this version.");
    } catch (error) { setStatus("Unable to save face: " + error.message); }
    finally { storageBusy(false); }
  });
  $("deleteFace").addEventListener("click", async () => {
    const slot = Number($("slot").value);
    if (!faces[slot] || !confirm("Delete this saved face from the cloud and robot?")) return;
    storageBusy(true);
    try {
      await api("/api/faces/delete", { slot, expectedRevision: faces[slot].revision });
      if (loadedSlot === slot) { loadedSlot = -1; loadedRevision = null; savedContent = null; markDirty(); }
      try { await refreshFaces(); }
      catch (error) {
        setStatus("Deleted from cloud, but unable to refresh face status: " + error.message);
        return;
      }
      setStatus("Deleted from cloud; the robot will remove its offline copy after synchronization.");
    } catch (error) { setStatus("Unable to delete face: " + error.message); }
    finally { storageBusy(false); }
  });
  $("runFace").addEventListener("click", async () => {
    try { await api("/api/faces/run", { slot: $("slot").value }); setStatus("Face started on robot."); }
    catch (error) { setStatus("Unable to play face: " + error.message); }
  });
  $("stopFace").addEventListener("click", async () => {
    try { await api("/api/faces/stop", {}); setStatus("Robot is playing the Exit routine."); }
    catch (error) { setStatus("Unable to stop face: " + error.message); }
  });
  window.addEventListener("beforeunload", (event) => {
    if (dirty || draft) { event.preventDefault(); event.returnValue = ""; }
  });
  resetHistory(); render(); paintCanvas(preview, null);
  refreshFaces().catch((error) => setStatus("Unable to load faces: " + error.message));
  setInterval(() => refreshFaces().catch((error) => setStatus("Unable to refresh faces: " + error.message)), 15000);
})();
