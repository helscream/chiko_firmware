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
  let phase = 1, frame = 0, tool = "draw", dirty = false, loadedSlot = -1, editingSlot = -1;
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
  let timelineDropTargets = [], timelineDrag = null, suppressTimelineClick = false;
  let history = [], redoHistory = [], historyCurrent, savedContent, strokeInProgress = false;
  let syncAvailable = false, refreshSequence = 0, storagePending = false;
  let runningFaceIndex = -1, pendingFaceIndex = -1, faceStatusFresh = false, faceStatusChecked = false;
  let playbackStatusMessage = "";
  const facePlayback = new window.ChikoEditorPlayback();
  const overlayCounts = {previousFrames: 0, nextFrames: 0};
  const addFrameButtons = ["addEnterFrame", "addLoopFrame", "addExitFrame"];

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
    updateSaveButton();
  }
  function updateSaveButton() {
    const changed = dirty || Boolean(draft), button = $("saveFace");
    const label = changed ? "Save face (unsaved changes)" : "Save face";
    button.classList.toggle("needs-save", changed);
    button.setAttribute("aria-label", label);
    button.title = label;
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
    $("faceName").value = state.name;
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
    else updateSaveButton();
  }
  function storageBusy(busy) {
    storagePending = busy;
    renderFaces();
  }
  function setStatus(message) { $("status").textContent = message; $("editorStatus").textContent = message; }
  function updatePlaybackStatus() {
    if (facePlayback.message) {
      playbackStatusMessage = facePlayback.message;
      setStatus(playbackStatusMessage);
    } else if (playbackStatusMessage) {
      if ($("status").textContent === playbackStatusMessage) setStatus("");
      playbackStatusMessage = "";
    }
  }
  function overlayColor(index) {
    const hue = index * 6 / 24, sector = Math.floor(hue), fraction = hue - sector;
    const high = 255, low = 64;
    const rising = Math.round(low + (high - low) * fraction);
    const falling = Math.round(high - (high - low) * fraction);
    return [[high, rising, low], [falling, high, low], [low, high, rising],
      [low, falling, high], [rising, low, high], [high, low, falling]][sector];
  }
  function frameOverlay(items, selected, beforeCount, afterCount) {
    const overlay = new Uint8Array(128 * 64);
    for (let distance = 1; distance <= Math.max(beforeCount, afterCount); distance++) {
      for (const direction of [-1, 1]) {
        if (distance > (direction < 0 ? beforeCount : afterCount)) continue;
        const frameIndex = selected + direction * distance, neighbor = items[frameIndex];
        if (!neighbor) continue;
        for (let byte = 0; byte < codec.BYTES; byte++) {
          const bits = neighbor.pixels[byte];
          if (!bits) continue;
          for (let bit = 0; bit < 8; bit++) {
            const index = byte * 8 + bit;
            if ((bits & (1 << bit)) && !overlay[index]) overlay[index] = frameIndex + 1;
          }
        }
      }
    }
    return overlay;
  }
  function paintEditor() {
    const item = current(), context = drawing.getContext("2d");
    const image = context.createImageData(128, 64);
    const pixels = new Uint8Array(128 * 64), extra = new Uint8Array(128 * 64);
    let overlayFrames, selected, colors;
    if (item) {
      const items = phases.flat();
      selected = phases.slice(0, phase).reduce((total, frames) => total + frames.length, 0) + frame;
      overlayFrames = frameOverlay(items, selected, overlayCounts.previousFrames, overlayCounts.nextFrames);
      colors = items.map((_, index) => overlayColor(index));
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
      } else if (item && overlayFrames[i]) {
        const frameIndex = overlayFrames[i] - 1;
        const distance = Math.abs(selected - frameIndex);
        const opacity = (128 - (distance - 1) * 102 / 22) / 255;
        colors[frameIndex].forEach((value, channel) => {
          image.data[index + channel] = Math.round(value * opacity);
        });
      }
      image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    renderOverlay();
  }
  Object.keys(overlayCounts).forEach((id) => {
    function updateOverlay(value) {
      overlayCounts[id] = value;
      $(id).value = String(value);
      $(id + "Decrease").disabled = value === 0;
      $(id + "Increase").disabled = value === 23;
      setStatus(""); paintEditor(); renderTimeline();
    }
    $(id + "Decrease").disabled = true;
    $(id + "Decrease").addEventListener("click", () => updateOverlay(Math.max(0, overlayCounts[id] - 1)));
    $(id + "Increase").addEventListener("click", () => updateOverlay(Math.min(23, overlayCounts[id] + 1)));
    $(id).addEventListener("input", () => {
      const value = Number($(id).value);
      if ($(id).value !== "" && Number.isInteger(value) && value >= 0 && value <= 23) updateOverlay(value);
    });
    $(id).addEventListener("change", () => {
      const value = Number($(id).value);
      if ($(id).value === "" || !Number.isInteger(value) || value < 0 || value > 23) {
        $(id).value = String(overlayCounts[id]);
        setStatus("Frame overlays must be a whole number from 0 to 23.");
      } else setStatus("");
    });
  });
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
    paintEditor();
    renderLayers();
    addFrameButtons.forEach((id, index) => { $(id).disabled = phases[index].length >= 8; });
    updateSize();
    updatePixelCursor();
    renderTimeline();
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
  function moveTimelineFrame(item, destination, position) {
    const source = phases.findIndex((items) => items.includes(item));
    if (source < 0 || !Number.isInteger(destination) || destination < 0 || destination >= phases.length) {
      setStatus("Unable to move the frame. Select a valid routine."); return;
    }
    if (source !== destination && phases[destination].length >= 8) {
      setStatus("That routine already has eight frames.");
      return;
    }
    const sourceIndex = phases[source].indexOf(item);
    let target = Math.max(0, Math.min(position, phases[destination].length));
    if (source === destination && target > sourceIndex) target--;
    commitDraft();
    if (source !== destination || target !== sourceIndex) {
      phases[source].splice(sourceIndex, 1);
      phases[destination].splice(target, 0, item);
      phase = destination; frame = target;
      markDirty(); setStatus(""); render();
    } else {
      phase = source; frame = sourceIndex;
      rememberSelection(); render();
    }
    timelineFrames[phase][frame].children[0].focus();
  }
  function changeFrameRoutine(item, control) {
    const source = phases.findIndex((items) => items.includes(item));
    const destination = Number(control.value);
    if (source < 0) return;
    if (!Number.isInteger(destination) || destination < 0 || destination >= phases.length) {
      control.value = String(source);
      setStatus("Select a valid routine."); return;
    }
    if (destination === source) return;
    if (phases[destination].length >= 8) {
      control.value = String(source);
      setStatus("That routine already has eight frames."); return;
    }
    const position = destination < source ? phases[destination].length : 0;
    moveTimelineFrame(item, destination, position);
  }
  addFrameButtons.forEach((id, destination) => $(id).addEventListener("click", () => {
    if (phases[destination].length >= 8) return;
    commitDraft();
    phase = destination;
    phases[phase].push(newFrame(200));
    frame = phases[phase].length - 1; markDirty(); render();
  }));
  function duplicateTimelineFrame(item) {
    const source = phases.findIndex((items) => items.includes(item));
    if (source < 0 || phases[source].length >= 8) return;
    commitDraft();
    const copy = newFrame(item.duration);
    layers.forEach((layer) => copy.layers[layer.id].set(layerBits(item, layer.id)));
    recompute(copy);
    frame = phases[source].indexOf(item) + 1;
    phases[source].splice(frame, 0, copy);
    phase = source;
    markDirty(); render();
  }
  function deleteTimelineFrame(item) {
    const source = phases.findIndex((items) => items.includes(item));
    if (source < 0) return;
    commitDraft();
    const selected = current(), index = phases[source].indexOf(item);
    phases[source].splice(index, 1);
    if (selected === item) frame = Math.max(0, Math.min(index, phases[source].length - 1));
    else if (source === phase && selected) frame = phases[source].indexOf(selected);
    markDirty(); render();
  }
  function changeFrameDuration(item, control) {
    const duration = Number(control.value);
    if (!item || !Number.isInteger(duration) || duration < 20 || duration > 60000) {
      setStatus("Duration must be a whole number from 20 to 60000 milliseconds.");
      if (item) control.value = String(item.duration);
      return;
    }
    if (item.duration === duration) { setStatus(""); return; }
    commitDraft();
    item.duration = duration; markDirty(); setStatus("");
    const source = phases.findIndex((items) => items.includes(item));
    const index = phases[source].indexOf(item), cell = timelineFrames[source][index];
    const select = cell.children[0];
    const label = timelineLabel(item, source, index);
    cell.setAttribute("aria-label", label);
    select.setAttribute("aria-label", label);
    select.title = `${["Enter", "Loop", "Exit"][source]} ${index + 1}: ${duration} ms (select or drag)`;
    cell.children[1].children[1].value = String(duration);
    cell.style.flex = `${duration} 1 0`;
    updateTimelineWidth();
    updatePlayhead();
  }
  $("faceName").addEventListener("input", markDirty);

  function clearTimelineDrop() {
    timelineDropTargets.forEach(({element}) => {
      element.classList.remove("drop-before", "drop-after");
    });
  }
  function timelineDropAt(event) {
    const bounds = $("timelineScroll").getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) return null;
    let closest = null, closestDistance = Infinity;
    timelineDropTargets.forEach((target) => {
      const rect = target.element.getBoundingClientRect();
      const distance = event.clientX < rect.left ? rect.left - event.clientX :
        event.clientX > rect.right ? event.clientX - rect.right : 0;
      if (distance < closestDistance) { closest = {target, rect}; closestDistance = distance; }
    });
    if (!closest) return null;
    const after = !closest.target.empty && event.clientX >= closest.rect.left + closest.rect.width / 2;
    return {element: closest.target.element, phase: closest.target.phase,
      index: closest.target.index + (after ? 1 : 0), after};
  }
  function startTimelineDrag(event, item, cell) {
    if (event.button > 0 || timelineDrag) return;
    cell.children[0].setPointerCapture(event.pointerId);
    timelineDrag = {pointer: event.pointerId, item, cell, x: event.clientX, y: event.clientY,
      active: false, target: null, scrollDirection: 0, scrollRequest: null};
  }
  function showTimelineDrop(event) {
    clearTimelineDrop();
    timelineDrag.target = timelineDropAt(event);
    if (timelineDrag.target)
      timelineDrag.target.element.classList.add(timelineDrag.target.after ? "drop-after" : "drop-before");
  }
  function scrollTimelineDrag() {
    if (!timelineDrag || !timelineDrag.scrollDirection) return;
    const scroll = $("timelineScroll"), previous = scroll.scrollLeft;
    scroll.scrollLeft += timelineDrag.scrollDirection * 12;
    showTimelineDrop({clientX: timelineDrag.lastX, clientY: timelineDrag.lastY});
    timelineDrag.scrollRequest = scroll.scrollLeft === previous ? null : requestAnimationFrame(scrollTimelineDrag);
  }
  function updateTimelineDrag(event) {
    if (!timelineDrag || event.pointerId !== timelineDrag.pointer) return;
    if (!timelineDrag.active &&
        Math.hypot(event.clientX - timelineDrag.x, event.clientY - timelineDrag.y) < 5) return;
    timelineDrag.active = true;
    timelineDrag.cell.classList.add("dragging");
    const bounds = $("timelineScroll").getBoundingClientRect();
    timelineDrag.lastX = event.clientX; timelineDrag.lastY = event.clientY;
    let direction = 0;
    if (event.clientY >= bounds.top && event.clientY <= bounds.bottom &&
        event.clientX >= bounds.left && event.clientX <= bounds.right) {
      if (event.clientX < bounds.left + 24) direction = -1;
      else if (event.clientX > bounds.right - 24) direction = 1;
    }
    timelineDrag.scrollDirection = direction;
    if (!direction && timelineDrag.scrollRequest !== null) {
      cancelAnimationFrame(timelineDrag.scrollRequest); timelineDrag.scrollRequest = null;
    } else if (direction && timelineDrag.scrollRequest === null) {
      timelineDrag.scrollRequest = requestAnimationFrame(scrollTimelineDrag);
    }
    showTimelineDrop(event);
  }
  function finishTimelineDrag(event, cancelled) {
    if (!timelineDrag || event.pointerId !== timelineDrag.pointer) return;
    const finished = timelineDrag;
    timelineDrag = null;
    if (finished.scrollRequest !== null) cancelAnimationFrame(finished.scrollRequest);
    finished.cell.classList.remove("dragging");
    clearTimelineDrop();
    if (!finished.active) return;
    suppressTimelineClick = true;
    setTimeout(() => { suppressTimelineClick = false; }, 0);
    if (!cancelled) {
      const target = timelineDropAt(event);
      if (target) moveTimelineFrame(finished.item, target.phase, target.index);
    }
  }
  function updateTimelineWidth() {
    const items = phases.flat(), total = items.reduce((sum, item) => sum + item.duration, 0);
    const emptyRoutines = phases.filter((routine) => !routine.length).length;
    const count = items.length + emptyRoutines;
    $("timelineTrack").style.width = `${Math.max(320, items.length * 132 + emptyRoutines * 72 + Math.max(0, count - 1) * 6 + 12, Math.min(3000, total * .08))}px`;
  }
  function timelineLabel(item, phaseIndex, index) {
    const items = phases.flat(), selected = current() ? items.indexOf(current()) : -1;
    const distance = items.indexOf(item) - selected;
    const overlaid = selected >= 0 && distance !== 0 &&
      (distance < 0 ? -distance <= overlayCounts.previousFrames : distance <= overlayCounts.nextFrames);
    return `${["Enter", "Loop", "Exit"][phaseIndex]} frame ${index + 1}, ${item.duration} milliseconds` +
      (overlaid ? `, ${distance < 0 ? "previous" : "next"} overlay` : "");
  }
  function renderTimeline() {
    if (timelineDrag) {
      if (timelineDrag.scrollRequest !== null) cancelAnimationFrame(timelineDrag.scrollRequest);
      timelineDrag = null;
    }
    const track = $("timelineTrack"), names = ["Enter", "Loop", "Exit"];
    const items = phases.flat();
    const selected = current() ? items.indexOf(current()) : -1;
    const beforeCount = overlayCounts.previousFrames, afterCount = overlayCounts.nextFrames;
    let timelineIndex = 0;
    track.replaceChildren();
    timelineDropTargets = [];
    updateTimelineWidth();
    timelineFrames = phases.map((routine, phaseIndex) => {
      if (!routine.length) {
        const empty = document.createElement("span");
        empty.className = "timeline-empty-routine"; empty.dataset.phase = String(phaseIndex);
        empty.textContent = `${names[phaseIndex]} (empty)`;
        track.appendChild(empty);
        timelineDropTargets.push({element: empty, phase: phaseIndex, index: 0, empty: true});
      }
      return routine.map((item, index) => {
        const cell = document.createElement("div"), select = document.createElement("button"), itemIndex = timelineIndex++;
        const distance = itemIndex - selected;
        const overlaid = selected >= 0 && distance !== 0 &&
          (distance < 0 ? -distance <= beforeCount : distance <= afterCount);
        cell.className = "timeline-frame";
        cell.dataset.phase = String(phaseIndex);
        cell.style.flex = `${item.duration} 1 0`;
        const labelText = timelineLabel(item, phaseIndex, index);
        cell.setAttribute("aria-label", labelText);
        select.type = "button"; select.className = "timeline-select";
        select.setAttribute("aria-label", labelText);
        select.setAttribute("aria-pressed", phaseIndex === phase && index === frame ? "true" : "false");
        cell.dataset.selected = phaseIndex === phase && index === frame ? "true" : "false";
        select.title = `${names[phaseIndex]} ${index + 1}: ${item.duration} ms (select or drag)`;
        select.addEventListener("click", (event) => {
          if (suppressTimelineClick) { event.preventDefault(); return; }
          commitDraft(); phase = phaseIndex; frame = index;
          rememberSelection(); render(); timelineFrames[phase][frame].children[0].focus();
        });
        select.setAttribute("aria-keyshortcuts", "ArrowLeft ArrowRight");
        select.addEventListener("keydown", (event) => {
          if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const target = index + (event.key === "ArrowLeft" ? -1 : 1);
          if (target >= 0 && target < phases[phaseIndex].length)
            moveTimelineFrame(item, phaseIndex, event.key === "ArrowLeft" ? target : target + 1);
        });
        select.addEventListener("pointerdown", (event) => startTimelineDrag(event, item, cell));
        select.addEventListener("dragstart", (event) => event.preventDefault());
        cell.addEventListener("pointermove", updateTimelineDrag);
        cell.addEventListener("pointerup", (event) => finishTimelineDrag(event, false));
        cell.addEventListener("pointercancel", (event) => finishTimelineDrag(event, true));
        cell.addEventListener("lostpointercapture", (event) => finishTimelineDrag(event, true));
        const label = document.createElement("span");
        if (overlaid) {
          const swatch = document.createElement("span");
          swatch.className = "overlay-swatch";
          swatch.style.backgroundColor = `rgb(${overlayColor(itemIndex).join(", ")})`;
          swatch.setAttribute("aria-hidden", "true");
          label.appendChild(swatch);
        }
        const text = document.createElement("span");
        text.className = "timeline-label";
        text.textContent = `${names[phaseIndex]} ${index + 1}`;
        label.appendChild(text);
        select.appendChild(label);
        const controls = document.createElement("div");
        controls.className = "timeline-controls";
        const routine = document.createElement("select");
        routine.setAttribute("aria-label", `Routine for ${names[phaseIndex]} frame ${index + 1}`);
        names.forEach((name, value) => {
          const option = document.createElement("option");
          option.value = String(value); option.textContent = name; routine.appendChild(option);
        });
        routine.value = String(phaseIndex);
        routine.addEventListener("change", () => changeFrameRoutine(item, routine));
        const duration = document.createElement("input");
        duration.type = "number"; duration.min = "20"; duration.max = "60000"; duration.step = "1";
        duration.value = String(item.duration);
        duration.setAttribute("aria-label", `Duration in milliseconds for ${names[phaseIndex]} frame ${index + 1}`);
        duration.addEventListener("change", () => changeFrameDuration(item, duration));
        const duplicate = layerButton("copy", `Duplicate ${names[phaseIndex]} frame ${index + 1}`,
          () => {
            duplicateTimelineFrame(item);
            timelineFrames[phase][frame].children[0].focus();
          });
        duplicate.disabled = phases[phaseIndex].length >= 8;
        const remove = layerButton("delete", `Delete ${names[phaseIndex]} frame ${index + 1}`,
          () => {
            deleteTimelineFrame(item);
            if (current()) timelineFrames[phase][frame].children[0].focus();
            else $(addFrameButtons[phase]).focus();
          });
        controls.append(routine, duration, duplicate, remove);
        cell.append(select, controls);
        track.appendChild(cell);
        timelineDropTargets.push({element: cell, phase: phaseIndex, index, empty: false});
        return cell;
      });
    });
    timelinePlayhead = document.createElement("span");
    timelinePlayhead.className = "timeline-playhead";
    timelinePlayhead.hidden = true;
    timelinePlayhead.setAttribute("aria-hidden", "true");
    track.appendChild(timelinePlayhead);
    updatePlayhead();
  }
  function stopPreviewTimer() {
    if (previewTimer !== null) clearTimeout(previewTimer);
    if (previewFrameRequest !== null) cancelAnimationFrame(previewFrameRequest);
    previewTimer = null;
    previewFrameRequest = null;
  }
  function updatePlayhead() {
    if (!previewState || !previewState.current) return;
    const currentPreview = previewState.current;
    const phaseIndex = phases.findIndex((items) => items.includes(currentPreview.source));
    const index = phaseIndex < 0 ? -1 : phases[phaseIndex].indexOf(currentPreview.source);
    const cell = index < 0 ? null : timelineFrames[phaseIndex][index], track = $("timelineTrack");
    track.querySelectorAll(".is-playing").forEach(element => element.classList.remove("is-playing"));
    if (!cell) { timelinePlayhead.hidden = true; return; }
    cell.classList.add("is-playing");
    timelinePlayhead.hidden = false;
    const bounds = cell.getBoundingClientRect(), trackBounds = track.getBoundingClientRect();
    const progress = Math.min(1, Math.max(0, (performance.now() - currentPreview.start) / currentPreview.duration));
    const left = bounds.left - trackBounds.left + bounds.width * progress;
    timelinePlayhead.style.left = `${left}px`;
    const scroll = $("timelineScroll");
    if (left < scroll.scrollLeft || left > scroll.scrollLeft + scroll.clientWidth)
      scroll.scrollLeft = Math.max(0, left - scroll.clientWidth / 2);
  }
  function movePlayhead(item) {
    if (previewFrameRequest !== null) cancelAnimationFrame(previewFrameRequest);
    previewState.current = {source: item.source, duration: item.duration, start: performance.now()};
    function tick() {
      if (!previewState || !previewState.current) return;
      updatePlayhead();
      const elapsed = performance.now() - previewState.current.start;
      previewFrameRequest = elapsed < previewState.current.duration ? requestAnimationFrame(tick) : null;
    }
    tick();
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
        movePlayhead(item);
        previewTimer = setTimeout(previewStep, item.duration);
        return;
      }
      if (state.phase === 0) { state.phase = 1; state.index = 0; }
      else if (state.phase === 1 && items.length) state.index = 0;
      else if (state.phase === 1) return;
      else { stopPreview(); return; }
    }
  }
  function updatePreviewButton() {
    const button = $("previewStart"), playing = Boolean(previewState);
    const label = playing ? "Stop preview" : "Play preview";
    if (window.ChikoIcons) window.ChikoIcons.set(button, playing ? "stop" : "play", label);
    else { button.textContent = label; button.setAttribute("aria-label", label); button.title = label; }
    button.setAttribute("aria-pressed", playing ? "true" : "false");
  }
  function stopPreview() {
    stopPreviewTimer(); previewState = null; updatePreviewButton(); renderTimeline();
  }
  $("previewStart").addEventListener("click", () => {
    if (previewState) { stopPreview(); return; }
    if (!phases[0].length && !phases[1].length) {
      setStatus("Add an Enter or Loop frame to preview."); return;
    }
    stopPreviewTimer();
    commitDraft();
    previewState = { phase: 0, index: 0,
      phases: phases.map((items) => items.map((item) => ({
        duration: item.duration, pixels: item.pixels.slice(), source: item,
      }))) };
    updatePreviewButton();
    previewStep();
  });

  async function api(path, values) {
    const init = values ? { method: "POST", body: new URLSearchParams(values) } : { cache: "no-store" };
    const response = await fetch(path, init);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `HTTP ${response.status}`);
    return result;
  }
  function renderFaces() {
    const active = document.activeElement;
    const focusSlot = active && active.dataset && active.dataset.slot;
    const focusAction = active && active.dataset && active.dataset.action;
    let restoreFocus = null;
    $("faceSyncList").replaceChildren();
    faces.forEach((saved, index) => {
      const row = document.createElement("li"), heading = document.createElement("div");
      row.className = "library-entry";
      heading.className = "library-entry-heading";
      const name = document.createElement("span");
      name.className = "face-slot-name library-entry-title";
      const categoryIcon = document.createElement("span");
      window.ChikoIcons.setContentIcon(categoryIcon, "faces");
      name.append(categoryIcon, document.createTextNode(
        `${index + 1}: ${saved ? saved.name : syncAvailable ? "Empty" : "Unavailable"}`));
      heading.appendChild(name);
      if (saved) {
        const state = !syncAvailable ? "Sync status unavailable" : saved.synced ? "Synced" : "Pending sync";
        const icon = document.createElement("span");
        icon.className = `face-sync-icon ${syncAvailable && saved.synced ? "synced" : ""}`;
        icon.setAttribute("role", "img"); icon.setAttribute("aria-label", state); icon.title = state;
        if (window.ChikoIcons) icon.innerHTML = window.ChikoIcons.svg(
          !syncAvailable ? "syncUnknown" : saved.synced ? "syncSynced" : "syncPending");
        else icon.textContent = state;
        heading.appendChild(icon);
      }
      row.appendChild(heading);
      const actions = document.createElement("div");
      actions.className = "face-slot-actions library-entry-actions";
      function addAction(action, icon, label, handler, disabled) {
        const button = layerButton(icon, `${label} (slot ${index + 1})`, handler);
        if (!window.ChikoIcons) button.textContent = label;
        button.dataset.slot = String(index); button.dataset.action = action;
        button.dataset.hoverIcon = icon;
        button.disabled = storagePending || disabled;
        if (!button.disabled && button.dataset.slot === focusSlot && action === focusAction) restoreFocus = button;
        actions.appendChild(button);
      }
      if (saved) {
        const running = facePlayback.active(index, runningFaceIndex) || index === pendingFaceIndex;
        addAction("playback", running ? "stop" : "run", running ? "Stop face" : "Run face",
          () => runFace(index), !running && (!faceStatusFresh || facePlayback.uncertain() ||
            runningFaceIndex >= 0 || pendingFaceIndex >= 0 || !saved.synced));
        addAction("edit", "edit", "Edit face", () => loadFace(index), false);
        addAction("delete", "delete", "Delete face", () => deleteFace(index), !saved.canModify);
      } else {
        addAction("create", "new", "Create face", () => newFace(index), !syncAvailable);
      }
      row.appendChild(actions); $("faceSyncList").appendChild(row);
    });
    const edited = faces[editingSlot];
    $("saveFace").disabled = storagePending || editingSlot < 0 || Boolean(edited && !edited.canModify);
    if (restoreFocus && !storagePending) restoreFocus.focus();
  }
  function updateRobotFaceState(state) {
    const wasFresh = faceStatusFresh;
    const hasFaceStatus = Boolean(state &&
      Number.isInteger(state.runningFaceIndex) && Number.isInteger(state.pendingFaceIndex));
    faceStatusFresh = Boolean(state && Number(state.lastSeen) > 0 &&
      Date.now() - Number(state.lastSeen) < 45000 && hasFaceStatus);
    if (hasFaceStatus) {
      runningFaceIndex = state.runningFaceIndex;
      pendingFaceIndex = state.pendingFaceIndex;
    }
    if (faceStatusFresh) {
      facePlayback.observe(Number(state.lastSeen), runningFaceIndex, pendingFaceIndex);
    }
    const revisions = state && state.faceRevisions;
    if (revisions && typeof revisions === "object") {
      faces = faces.map((saved, slot) => {
        if (!saved) return saved;
        const synced = revisions[`slot${slot}`] === saved.revision;
        return saved.synced === synced ? saved : {...saved, synced};
      });
    }
    renderFaces();
    if (!facePlayback.message && !faceStatusFresh && (wasFresh || !faceStatusChecked)) {
      playbackStatusMessage = "";
      setStatus("Robot face status is unavailable or stale. Connect a robot with updated firmware to play faces.");
    } else {
      updatePlaybackStatus();
    }
    faceStatusChecked = true;
  }
  async function refreshFaces() {
    const sequence = ++refreshSequence;
    try {
      const result = await api("/api/faces");
      if (sequence !== refreshSequence) return;
      faces = result.faces; syncAvailable = true;
      updateRobotFaceState(result);
    } catch (error) {
      if (sequence !== refreshSequence) return;
      syncAvailable = false; faceStatusFresh = false; renderFaces();
      throw error;
    }
  }
  window.addEventListener("chiko:robot-state", (event) => {
    updateRobotFaceState(event.detail);
  });
  function discardEdits() { return (!dirty && !draft) || confirm("Discard unsaved face changes?"); }
  function newFace(slot) {
    if (!discardEdits()) return;
    if (previewState) stopPreview();
    cancelDraft();
    layers = [{ id: 1, name: "Layer 1", alpha: 1, visible: true }]; activeLayer = 1; nextLayerId = 2;
    phases = [[], [newFrame(200)], []];
    phase = 1; frame = 0; $("faceName").value = "";
    editingSlot = slot; loadedSlot = -1; loadedRevision = null; editGeneration++; resetHistory();
    $("editorSlot").textContent = `Editing slot ${slot + 1}`;
    $("editorLayout").hidden = false; paintCanvas(preview, null); render(); setStatus("New face ready.");
    renderFaces();
    $("editorHeading").focus();
  }
  async function loadFace(slot) {
    if (!discardEdits()) return;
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
      if (previewState) stopPreview();
      cancelDraft();
      activeLayer = layers[layers.length - 1].id; nextLayerId = layers.length + 1;
      phases = next; phase = phases[1].length ? 1 : 0; frame = 0;
      $("faceName").value = meta.name;
      editingSlot = slot; loadedSlot = slot; loadedRevision = meta.revision; editGeneration++; resetHistory();
      $("editorSlot").textContent = `Editing slot ${slot + 1}`;
      $("editorLayout").hidden = false; paintCanvas(preview, null); render(); setStatus("Face loaded.");
      $("editorHeading").focus();
    } catch (error) { setStatus("Unable to load face: " + error.message); }
    finally { storageBusy(false); }
  }
  $("saveFace").addEventListener("click", async () => {
    const slot = editingSlot, name = $("faceName").value.trim();
    if (slot < 0) { setStatus("Create or edit a face before saving."); return; }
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
      updateSaveButton();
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
  async function deleteFace(slot) {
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
  }
  async function runFace(slot) {
    if (facePlayback.active(slot, runningFaceIndex) || slot === pendingFaceIndex) {
      await stopFace(); return;
    }
    if (!faceStatusFresh || facePlayback.uncertain() || runningFaceIndex >= 0 || pendingFaceIndex >= 0 || !faces[slot].synced) {
      setStatus("Check robot status and face synchronization before starting."); return;
    }
    const generation = facePlayback.start(slot);
    renderFaces(); updatePlaybackStatus();
    try { facePlayback.started(generation, await api("/api/faces/run", { slot })); }
    catch (error) { facePlayback.startFailed(generation, error.message); }
    renderFaces(); updatePlaybackStatus();
  }
  async function stopFace() {
    const generation = facePlayback.stop();
    renderFaces(); updatePlaybackStatus();
    try { facePlayback.stopped(generation, await api("/api/faces/stop", {})); }
    catch (error) { facePlayback.stopFailed(generation, error.message); }
    renderFaces(); updatePlaybackStatus();
  }
  window.addEventListener("beforeunload", (event) => {
    if (dirty || draft) { event.preventDefault(); event.returnValue = ""; }
  });
  resetHistory(); render(); paintCanvas(preview, null); renderFaces();
  refreshFaces().catch((error) => setStatus("Unable to load faces: " + error.message));
  setInterval(() => refreshFaces().catch((error) => setStatus("Unable to refresh faces: " + error.message)), 5000);
})();
