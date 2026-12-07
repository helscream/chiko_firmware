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
  let activeBrush = null;
  let brushShape = "square";
  let brushKey = "", brushOffsets = [];
  let cursorPosition = null, cursorOffsets = null;
  const fillCursorOffsets = [[0, 0]];
  let previewTimer = null, previewState = null;
  let previewFrameRequest = null, timelineFrames = [], timelinePlayhead = null;

  function current() { return phases[phase][frame] || null; }
  function markDirty() { dirty = true; editGeneration++; updateSize(); }
  function storageBusy(busy) {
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
    updatePixelCursor();
    if (!previewState) renderTimeline(phases);
  }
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
      window.ChikoFacePainterTools.stamp(current().pixels, x, y,
        activeBrush, tool === "draw",
        $("mirrorX").checked, $("mirrorY").checked);
      if (x === to.x && y === to.y) break;
      const twice = 2 * error;
      if (twice >= dy) { error += dy; x += sx; }
      if (twice <= dx) { error += dx; y += sy; }
    }
    paintCanvas(drawing, current().pixels);
    markDirty();
  }
  function point(event) {
    const bounds = drawing.getBoundingClientRect();
    return { x: Math.max(0, Math.min(127, Math.floor((event.clientX - bounds.left) * 128 / bounds.width))),
      y: Math.max(0, Math.min(63, Math.floor((event.clientY - bounds.top) * 64 / bounds.height))) };
  }
  function updatePixelCursor() {
    const bounds = drawing.getBoundingClientRect();
    const cursor = $("pixelCursor");
    const hidden = !cursorPosition || !current() ||
      cursorPosition.clientX < bounds.left || cursorPosition.clientX >= bounds.right ||
      cursorPosition.clientY < bounds.top || cursorPosition.clientY >= bounds.bottom;
    cursor.toggleAttribute("hidden", hidden);
    $("canvasWrap").classList.toggle("brush-cursor", !hidden &&
      tool !== "fill" && cursorPosition.pointerType !== "touch");
    if (hidden) return;
    const selected = point(cursorPosition);
    const offsets = tool === "fill" ? fillCursorOffsets : (activeBrush || selectedBrush());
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
    const item = current();
    if (window.ChikoFacePainterTools.fill(item.pixels, start.x, start.y,
      $("mirrorX").checked, $("mirrorY").checked)) {
      paintCanvas(drawing, item.pixels); markDirty(); setStatus("");
    } else setStatus("Select an enclosed, unlit area to fill.");
  }
  drawing.addEventListener("pointerdown", (event) => {
    if (!current() || drawingPointer !== null || event.button > 0) return;
    event.preventDefault();
    showPixelCursor(event);
    if (tool === "fill") { fill(point(event)); return; }
    activeBrush = selectedBrush();
    setStatus("");
    drawingPointer = event.pointerId;
    drawing.setPointerCapture(event.pointerId);
    lastPoint = point(event); stroke(lastPoint, lastPoint);
  });
  drawing.addEventListener("pointermove", (event) => {
    showPixelCursor(event);
    if (event.pointerId !== drawingPointer) return;
    const next = point(event); stroke(lastPoint, next); lastPoint = next;
  });
  function endStroke(event) {
    if (event.pointerId === drawingPointer) { drawingPointer = null; lastPoint = null; activeBrush = null; }
    if (event.pointerType === "touch" || event.type === "pointercancel") cursorPosition = null;
    updatePixelCursor();
  }
  drawing.addEventListener("pointerleave", () => { cursorPosition = null; updatePixelCursor(); });
  drawing.addEventListener("pointerup", endStroke);
  drawing.addEventListener("pointercancel", endStroke);
  drawing.addEventListener("lostpointercapture", endStroke);
  ["draw", "erase", "fill"].forEach((name) => $(name + "Tool").addEventListener("click", () => {
    tool = name;
    $("brushSize").hidden = name === "fill";
    ["draw", "erase", "fill"].forEach(selected =>
      $(selected + "Tool").setAttribute("aria-pressed", selected === name ? "true" : "false"));
    updatePixelCursor();
  }));
  const brushShapes = ["square", "rectangle", "diagonal", "reverse-diagonal"];
  brushShapes.forEach(shape => $("brush-shape-" + shape).addEventListener("click", () => {
    brushShape = shape;
    brushShapes.forEach(selected => $("brush-shape-" + selected)
      .setAttribute("aria-pressed", selected === shape ? "true" : "false"));
    updatePixelCursor();
  }));
  $("brushScale").addEventListener("input", () => {
    $("brushSizeValue").textContent = $("brushScale").value;
    updatePixelCursor();
  });
  ["X", "Y"].forEach(axis => $("mirror" + axis).addEventListener("change", () =>
    $("canvasWrap").classList.toggle("mirror-" + axis.toLowerCase(), $("mirror" + axis).checked)));
  $("clearFrame").addEventListener("click", () => {
    if (current()) { current().pixels.fill(0); markDirty(); render(); }
  });
  $("phase").addEventListener("change", () => { phase = Number($("phase").value); frame = 0; render(); });
  $("addFrame").addEventListener("click", () => {
    if (phases[phase].length >= 8) return;
    phases[phase].push({ duration: 200, pixels: new Uint8Array(codec.BYTES) });
    frame = phases[phase].length - 1; markDirty(); render();
  });
  $("duplicateFrame").addEventListener("click", () => {
    if (!current() || phases[phase].length >= 8) return;
    const item = current();
    phases[phase].splice(frame + 1, 0, { duration: item.duration, pixels: item.pixels.slice() });
    frame++; markDirty(); render();
  });
  $("deleteFrame").addEventListener("click", () => {
    if (!current()) return;
    phases[phase].splice(frame, 1); frame = Math.max(0, Math.min(frame, phases[phase].length - 1));
    markDirty(); render();
  });
  function move(delta) {
    const target = frame + delta;
    if (target < 0 || target >= phases[phase].length) return;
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
    $("syncStatus").textContent = saved
      ? (saved.synced ? "Robot has this version for offline playback." : "Saved in cloud; waiting for robot synchronization.")
      : "This slot is empty.";
  }
  async function refreshFaces() {
    const result = await api("/api/faces");
    faces = result.faces;
    const selected = $("slot").value || "0";
    $("slot").replaceChildren();
    faces.forEach((saved, index) => {
      const option = document.createElement("option"); option.value = String(index);
      option.textContent = `${index + 1}: ${saved ? saved.name : "Empty"}`;
      $("slot").appendChild(option);
    });
    $("slot").value = selected; updateSyncStatus();
  }
  $("slot").addEventListener("change", updateSyncStatus);
  function discardEdits() { return !dirty || confirm("Discard unsaved face changes?"); }
  $("newFace").addEventListener("click", () => {
    if (!discardEdits()) return;
    phases = [[], [{ duration: 200, pixels: new Uint8Array(codec.BYTES) }], []];
    phase = 1; frame = 0; $("phase").value = "1"; $("faceName").value = "";
    loadedSlot = -1; loadedRevision = null; dirty = false; editGeneration++; render(); setStatus("New face ready.");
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
      loadedSlot = slot; loadedRevision = meta.revision; dirty = false; editGeneration++; render(); setStatus("Face loaded.");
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
    const generation = editGeneration;
    storageBusy(true);
    try {
      const expectedRevision = loadedSlot === slot ? loadedRevision : faces[slot]?.revision || "";
      const result = await api("/api/faces/save", { face: JSON.stringify(face), expectedRevision });
      loadedSlot = slot; loadedRevision = result.revision; dirty = editGeneration !== generation;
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
      if (loadedSlot === slot) { loadedSlot = -1; loadedRevision = null; markDirty(); }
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
  render(); paintCanvas(preview, null);
  refreshFaces().catch((error) => setStatus("Unable to load faces: " + error.message));
  setInterval(() => refreshFaces().catch((error) => setStatus("Unable to refresh faces: " + error.message)), 15000);
})();
