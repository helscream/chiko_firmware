(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  const codec = window.ChikoFaceCodec;
  const drawing = $("drawing"), preview = $("preview");
  let phases = [[], [{ duration: 200, pixels: new Uint8Array(codec.BYTES) }], []];
  let phase = 1, frame = 0, tool = "draw", dirty = false, loadedSlot = -1;
  let loadedRevision = null;
  let editGeneration = 0;
  let faces = Array(6).fill(null), drawingPointer = null, lastPoint = null;
  let previewTimer = null, previewState = null;
  let undoStack = [], redoStack = [], strokeStart = null, strokeChanged = false;
  let observedName = $("faceName").value, cleanState = null;
  let syncKnown = false, refreshSequence = 0, storageIsBusy = false;

  function current() { return phases[phase][frame] || null; }
  function markDirty() { dirty = true; editGeneration++; updateSize(); }
  function snapshot(name = $("faceName").value) {
    return { name, phase, frame, phases: phases.map((items) =>
      items.map((item) => ({ duration: item.duration, pixels: item.pixels.slice() }))) };
  }
  function stateKey(state) {
    return JSON.stringify([state.name, state.phases.map((items) =>
      items.map((item) => [item.duration, codec.toBase64(item.pixels)]))]);
  }
  function updateHistory() {
    $("undo").disabled = !undoStack.length || drawingPointer !== null;
    $("redo").disabled = !redoStack.length || drawingPointer !== null;
  }
  function remember(state) {
    undoStack.push(state);
    if (undoStack.length > 100) undoStack.shift();
    redoStack = [];
    updateHistory();
  }
  function resetHistory() {
    undoStack = []; redoStack = [];
    observedName = $("faceName").value;
    cleanState = stateKey(snapshot());
    updateHistory();
  }
  function restore(source, destination) {
    if (!source.length || drawingPointer !== null) return;
    destination.push(snapshot());
    const state = source.pop();
    phases = state.phases; phase = state.phase; frame = state.frame;
    $("phase").value = String(phase);
    $("faceName").value = observedName = state.name;
    editGeneration++;
    dirty = cleanState === null || stateKey(state) !== cleanState;
    render(); updateHistory();
  }
  $("undo").addEventListener("click", () => restore(undoStack, redoStack));
  $("redo").addEventListener("click", () => restore(redoStack, undoStack));
  document.addEventListener("keydown", (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const target = event.target;
    if (target && (target.isContentEditable ||
        (target.tagName === "INPUT" && target.id !== "faceName") || target.tagName === "TEXTAREA")) return;
    const key = event.key.toLowerCase();
    if (key === "z" || (key === "y" && !event.shiftKey)) {
      event.preventDefault();
      if (key === "y" || event.shiftKey) restore(redoStack, undoStack);
      else restore(undoStack, redoStack);
    }
  });
  function storageBusy(busy) {
    storageIsBusy = busy;
    ["slot", "newFace", "loadFace", "saveFace", "deleteFace"].forEach((id) => {
      $(id).disabled = busy;
    });
    if (!busy) updateSyncStatus();
  }
  function setStatus(message) { $("status").textContent = message; }
  function paintCanvas(canvas, pixels) {
    const context = canvas.getContext("2d");
    const image = context.createImageData(128, 64);
    for (let y = 0; y < 64; y++) for (let x = 0; x < 128; x++) {
      const on = pixels && (pixels[y * 16 + (x >> 3)] & (1 << (x & 7)));
      const index = (y * 128 + x) * 4;
      image.data[index] = image.data[index + 1] = image.data[index + 2] = on ? 255 : 0;
      image.data[index + 3] = 255;
    }
    context.putImageData(image, 0, 0);
  }
  function updateSize() {
    const bytes = phases.flat().reduce((total, item) => total + codec.encode(item.pixels).length, 0);
    $("size").textContent = `${phases.flat().length} frames · ${bytes} compressed bitmap bytes (plus metadata).`;
  }
  function render() {
    const item = current();
    paintCanvas(drawing, item && item.pixels);
    $("frames").replaceChildren();
    phases[phase].forEach((_, index) => {
      const button = document.createElement("button");
      button.type = "button"; button.textContent = String(index + 1);
      button.classList.toggle("selected", index === frame);
      button.setAttribute("aria-label", `Frame ${index + 1}`);
      button.setAttribute("aria-pressed", index === frame ? "true" : "false");
      button.addEventListener("click", () => { frame = index; render(); });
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
  }
  function pixel(x, y, on) {
    const item = current();
    if (!item || x < 0 || y < 0 || x >= 128 || y >= 64) return false;
    const index = y * 16 + (x >> 3), mask = 1 << (x & 7);
    if (Boolean(item.pixels[index] & mask) === on) return false;
    if (on) item.pixels[index] |= mask;
    else item.pixels[index] &= ~mask;
    return true;
  }
  function mirroredPixel(x, y) {
    const xs = $("mirrorX").checked ? [x, 127 - x] : [x];
    const ys = $("mirrorY").checked ? [y, 63 - y] : [y];
    let changed = false;
    xs.forEach((px) => ys.forEach((py) => { if (pixel(px, py, tool === "draw")) changed = true; }));
    return changed;
  }
  function stroke(from, to) {
    let x = from.x, y = from.y;
    const dx = Math.abs(to.x - x), sx = x < to.x ? 1 : -1;
    const dy = -Math.abs(to.y - y), sy = y < to.y ? 1 : -1;
    let error = dx + dy, changed = false;
    for (;;) {
      if (mirroredPixel(x, y)) changed = true;
      if (x === to.x && y === to.y) break;
      const twice = 2 * error;
      if (twice >= dy) { error += dy; x += sx; }
      if (twice <= dx) { error += dx; y += sy; }
    }
    if (changed) {
      if (!strokeChanged) { remember(strokeStart); strokeChanged = true; }
      paintCanvas(drawing, current().pixels);
      markDirty();
    }
  }
  function point(event) {
    const bounds = drawing.getBoundingClientRect();
    return { x: Math.max(0, Math.min(127, Math.floor((event.clientX - bounds.left) * 128 / bounds.width))),
      y: Math.max(0, Math.min(63, Math.floor((event.clientY - bounds.top) * 64 / bounds.height))) };
  }
  drawing.addEventListener("pointerdown", (event) => {
    if (!current() || drawingPointer !== null || event.button > 0) return;
    event.preventDefault(); strokeStart = snapshot(); strokeChanged = false; drawingPointer = event.pointerId;
    updateHistory();
    drawing.setPointerCapture(event.pointerId);
    lastPoint = point(event); stroke(lastPoint, lastPoint);
  });
  drawing.addEventListener("pointermove", (event) => {
    if (event.pointerId !== drawingPointer) return;
    const next = point(event); stroke(lastPoint, next); lastPoint = next;
  });
  function endStroke(event) {
    if (event.pointerId === drawingPointer) {
      drawingPointer = null; lastPoint = null; strokeStart = null; updateHistory();
    }
  }
  drawing.addEventListener("pointerup", endStroke);
  drawing.addEventListener("pointercancel", endStroke);
  drawing.addEventListener("lostpointercapture", endStroke);
  ["draw", "erase"].forEach((name) => $(name + "Tool").addEventListener("click", () => {
    tool = name;
    $("drawTool").setAttribute("aria-pressed", name === "draw" ? "true" : "false");
    $("eraseTool").setAttribute("aria-pressed", name === "erase" ? "true" : "false");
  }));
  $("showGrid").addEventListener("change", () => $("canvasWrap").classList.toggle("grid", $("showGrid").checked));
  $("clearFrame").addEventListener("click", () => {
    if (current() && current().pixels.some((value) => value !== 0)) {
      remember(snapshot()); current().pixels.fill(0); markDirty(); render();
    }
  });
  $("phase").addEventListener("change", () => { phase = Number($("phase").value); frame = 0; render(); });
  $("addFrame").addEventListener("click", () => {
    if (phases[phase].length >= 8) return;
    remember(snapshot());
    phases[phase].push({ duration: 200, pixels: new Uint8Array(codec.BYTES) });
    frame = phases[phase].length - 1; markDirty(); render();
  });
  $("duplicateFrame").addEventListener("click", () => {
    if (!current() || phases[phase].length >= 8) return;
    remember(snapshot());
    const item = current();
    phases[phase].splice(frame + 1, 0, { duration: item.duration, pixels: item.pixels.slice() });
    frame++; markDirty(); render();
  });
  $("deleteFrame").addEventListener("click", () => {
    if (!current()) return;
    remember(snapshot());
    phases[phase].splice(frame, 1); frame = Math.max(0, Math.min(frame, phases[phase].length - 1));
    markDirty(); render();
  });
  function move(delta) {
    const target = frame + delta;
    if (target < 0 || target >= phases[phase].length) return;
    remember(snapshot());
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
    if (current().duration !== duration) {
      remember(snapshot()); current().duration = duration; markDirty();
    }
    setStatus("");
  });
  $("faceName").addEventListener("input", () => {
    if ($("faceName").value === observedName) return;
    remember(snapshot(observedName)); observedName = $("faceName").value; markDirty();
  });

  function stopPreviewTimer() { if (previewTimer !== null) clearTimeout(previewTimer); previewTimer = null; }
  function previewStep() {
    if (!previewState) return;
    const state = previewState;
    for (let attempts = 0; attempts < 3; attempts++) {
      const items = state.phases[state.phase];
      if (state.index < items.length) {
        const item = items[state.index++];
        paintCanvas(preview, item.pixels);
        previewTimer = setTimeout(previewStep, item.duration);
        return;
      }
      if (state.phase === 0) { state.phase = 1; state.index = 0; }
      else if (state.phase === 1 && items.length) state.index = 0;
      else if (state.phase === 1) return;
      else { previewState = null; return; }
    }
  }
  $("previewStart").addEventListener("click", () => {
    if (!phases[0].length && !phases[1].length) {
      setStatus("Add an Enter or Loop frame to preview."); return;
    }
    stopPreviewTimer();
    previewState = { phase: 0, index: 0,
      phases: phases.map((items) => items.map((item) => ({ duration: item.duration, pixels: item.pixels.slice() }))) };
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
    $("saveFace").disabled = storageIsBusy || Boolean(saved && !saved.canModify);
    $("deleteFace").disabled = storageIsBusy || !saved || !saved.canModify;
    $("syncStatus").textContent = !syncKnown ? "Face sync status unavailable." : saved
      ? (saved.synced ? "Robot has this version for offline playback." : "Saved in cloud; waiting for robot synchronization.")
      : "This slot is empty.";
  }
  function renderSlots() {
    const selected = $("slot").value || "0";
    $("slot").replaceChildren();
    faces.forEach((saved, index) => {
      const option = document.createElement("option"); option.value = String(index);
      const status = syncKnown ? (saved?.synced ? "Synced" : "Pending sync") : "Sync status unavailable";
      option.textContent = `${index + 1}: ${saved ? `${saved.name} — ${status}` : syncKnown ? "Empty" : "Unknown"}`;
      $("slot").appendChild(option);
    });
    $("slot").value = selected; updateSyncStatus();
  }
  async function refreshFaces() {
    const sequence = ++refreshSequence;
    try {
      const result = await api("/api/faces");
      if (sequence !== refreshSequence) return;
      faces = result.faces; syncKnown = true; renderSlots();
    } catch (error) {
      if (sequence === refreshSequence) { syncKnown = false; renderSlots(); }
      throw error;
    }
  }
  $("slot").addEventListener("change", updateSyncStatus);
  function discardEdits() { return !dirty || confirm("Discard unsaved face changes?"); }
  $("newFace").addEventListener("click", () => {
    if (!discardEdits()) return;
    phases = [[], [{ duration: 200, pixels: new Uint8Array(codec.BYTES) }], []];
    phase = 1; frame = 0; $("phase").value = "1"; $("faceName").value = "";
    loadedSlot = -1; loadedRevision = null; dirty = false; editGeneration++; resetHistory(); render(); setStatus("New face ready.");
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
      const next = meta.counts.map((count) => Array.from({ length: count }, () => {
        const duration = meta.durations[index], encoded = frames[`frame${index++}`];
        if (!Number.isInteger(duration) || duration < 20 || duration > 60000)
          throw new Error("Invalid frame duration.");
        return { duration, pixels: codec.decode(codec.fromBase64(encoded)) };
      }));
      if (editGeneration !== generation)
        throw new Error("The editor changed while loading; your edits were retained.");
      phases = next; phase = phases[1].length ? 1 : 0; frame = 0;
      $("phase").value = String(phase); $("faceName").value = meta.name;
      loadedSlot = slot; loadedRevision = meta.revision; dirty = false; editGeneration++; resetHistory(); render(); setStatus("Face loaded.");
    } catch (error) { setStatus("Unable to load face: " + error.message); }
    finally { storageBusy(false); }
  });
  $("saveFace").addEventListener("click", async () => {
    const slot = Number($("slot").value), name = $("faceName").value.trim();
    if (!name || name.length > 24) { setStatus("Enter a face name (up to 24 characters)."); return; }
    if (!phases[0].length && !phases[1].length) { setStatus("Add an Enter or Loop frame."); return; }
    if (faces[slot] && loadedSlot !== slot && !confirm("Replace the saved face in this slot?")) return;
    const items = phases.flat();
    const face = { slot, name, counts: phases.map((items) => items.length),
      durations: items.map((item) => item.duration),
      frames: items.map((item) => codec.toBase64(codec.encode(item.pixels))) };
    const savedState = stateKey(snapshot());
    storageBusy(true);
    try {
      const expectedRevision = loadedSlot === slot ? loadedRevision : faces[slot]?.revision || "";
      const result = await api("/api/faces/save", { face: JSON.stringify(face), expectedRevision });
      loadedSlot = slot; loadedRevision = result.revision; cleanState = savedState;
      dirty = stateKey(snapshot()) !== cleanState;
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
      if (loadedSlot === slot) { loadedSlot = -1; loadedRevision = null; cleanState = null; markDirty(); }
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
    if (dirty) { event.preventDefault(); event.returnValue = ""; }
  });
  resetHistory(); render(); paintCanvas(preview, null);
  refreshFaces().catch((error) => setStatus("Unable to load faces: " + error.message));
  setInterval(() => refreshFaces().catch((error) => setStatus("Unable to refresh faces: " + error.message)), 15000);
})();
