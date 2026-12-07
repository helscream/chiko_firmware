(function () {
  "use strict";

  const maxNotes = 12, maxText = 80, maxStorage = 512;
  const groupAnimations = new WeakMap(), detailAnimations = new WeakMap();
  const motionOptions = {duration: 280, easing: "cubic-bezier(.2,.75,.25,1)"};

  function canAnimate(element) {
    return typeof element.animate === "function" &&
      typeof window.matchMedia === "function" &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function setGroupHidden(row, hidden) {
    if (row.hidden === hidden) return;
    const previous = groupAnimations.get(row);
    if (!canAnimate(row)) {
      if (previous) { previous.cancel(); groupAnimations.delete(row); }
      row.classList.remove("editor-group-animating");
      row.hidden = hidden;
      row.inert = hidden;
      return;
    }
    const from = previous || !row.hidden ? row.getBoundingClientRect().height : 0;
    if (previous) { previous.cancel(); groupAnimations.delete(row); }
    row.classList.remove("editor-group-animating");
    row.hidden = hidden;
    row.inert = hidden;
    if (hidden) row.classList.add("editor-group-animating");
    const style = window.getComputedStyle(row);
    const height = hidden ? from : row.getBoundingClientRect().height;
    const top = style.marginTop, bottom = style.marginBottom;
    const start = hidden ? {height: `${from}px`, opacity: 1, marginTop: top, marginBottom: bottom}
      : {height: `${from}px`, opacity: 0, marginTop: "0px", marginBottom: "0px"};
    const end = hidden ? {height: "0px", opacity: 0, marginTop: "0px", marginBottom: "0px"}
      : {height: `${height}px`, opacity: 1, marginTop: top, marginBottom: bottom};
    const animation = row.animate([start, end], motionOptions);
    groupAnimations.set(row, animation);
    animation.onfinish = () => {
      if (groupAnimations.get(row) !== animation) return;
      groupAnimations.delete(row);
      row.classList.remove("editor-group-animating");
      animation.cancel();
    };
  }

  function setDetailsExpanded(row, expanded) {
    const previous = detailAnimations.get(row);
    if (!previous && row.open === expanded) return;
    const content = row.querySelector(".command-content, .step-content");
    const from = row.open ? content.getBoundingClientRect().height : 0;
    if (previous) { previous.cancel(); detailAnimations.delete(row); }
    row.classList.remove("editor-details-animating");
    delete row.dataset.detailsClosing;
    if (!canAnimate(content)) {
      row.open = expanded;
      content.inert = false;
      return;
    }
    row.open = true;
    const height = content.getBoundingClientRect().height;
    row.classList.add("editor-details-animating");
    if (!expanded) {
      row.dataset.detailsClosing = "true";
      if (content.contains(document.activeElement)) row.querySelector("summary").focus();
    }
    content.inert = !expanded;
    const animation = content.animate(
      [{height: `${from}px`, opacity: expanded ? 0 : 1},
        {height: `${expanded ? height : 0}px`, opacity: expanded ? 1 : 0}],
      motionOptions);
    detailAnimations.set(row, animation);
    animation.onfinish = () => {
      if (detailAnimations.get(row) !== animation) return;
      detailAnimations.delete(row);
      row.open = expanded;
      content.inert = false;
      row.classList.remove("editor-details-animating");
      delete row.dataset.detailsClosing;
      animation.cancel();
    };
  }

  function animateDetails(row) {
    row.querySelector("summary").addEventListener("click", event => {
      if (event.target.closest("button")) return;
      event.preventDefault();
      setDetailsExpanded(row, row.dataset.detailsClosing === "true" || !row.open);
    });
  }

  function parse(value, counts) {
    if (!value) return {};
    if (typeof value !== "string" || value.length > maxStorage)
      throw new Error("Invalid separator metadata.");
    let notes;
    try { notes = JSON.parse(value); }
    catch (error) { throw new Error("Invalid separator metadata."); }
    if (!notes || typeof notes !== "object" || Array.isArray(notes))
      throw new Error("Invalid separator metadata.");
    const comments = notes.comments;
    if (comments !== undefined && (!comments || typeof comments !== "object" || Array.isArray(comments)))
      throw new Error("Invalid editor comment metadata.");
    for (const [section, entries] of Object.entries(notes)) {
      if (section === "comments") continue;
      if (!Object.prototype.hasOwnProperty.call(counts, section) ||
          !Array.isArray(entries) || entries.length > maxNotes)
        throw new Error("Invalid separator metadata.");
      let previous = 0;
      for (const entry of entries) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
            Object.keys(entry).sort().join(",") !== "at,text" ||
            !Number.isInteger(entry.at) || entry.at < previous ||
            entry.at > counts[section] || typeof entry.text !== "string" ||
            entry.text.length > maxText || /[\u0000-\u001f\u007f]/.test(entry.text))
          throw new Error("Invalid separator metadata.");
        previous = entry.at;
      }
    }
    for (const [section, entries] of Object.entries(comments || {})) {
      if (!Object.prototype.hasOwnProperty.call(counts, section) ||
          !Array.isArray(entries) || entries.length > counts[section])
        throw new Error("Invalid editor comment metadata.");
      let previous = -1;
      for (const entry of entries) {
        if (!entry || typeof entry !== "object" || Array.isArray(entry) ||
            Object.keys(entry).sort().join(",") !== "at,text" ||
            !Number.isInteger(entry.at) || entry.at <= previous ||
            entry.at >= counts[section] || typeof entry.text !== "string" ||
            entry.text.length > maxText || /[\u0000-\u001f\u007f]/.test(entry.text))
          throw new Error("Invalid editor comment metadata.");
        previous = entry.at;
      }
    }
    return notes;
  }

  function updateGroups(root) {
    let group = null;
    for (const row of root.children) {
      if (row.dataset.separator) {
        group = row;
        const collapsed = row.dataset.collapsed === "true";
        const toggle = row.querySelector(".separator-toggle");
        if (toggle.getAttribute("aria-expanded") !== String(!collapsed)) {
          const label = collapsed ? "Expand group" : "Collapse group";
          toggle.setAttribute("aria-expanded", String(!collapsed));
          toggle.setAttribute("aria-label", label);
          toggle.title = label;
          toggle.innerHTML = window.ChikoIcons.svg(collapsed ? "expand" : "collapse");
        }
      } else {
        row.classList.toggle("editor-sublevel", Boolean(group));
        const hidden = Boolean(group && group.dataset.collapsed === "true");
        setGroupHidden(row, hidden);
        row.inert = hidden;
      }
    }
  }

  function expandLastGroup(root) {
    let group = null;
    for (const row of root.children) if (row.dataset.separator) group = row;
    if (group) group.dataset.collapsed = "false";
  }

  function groupRows(root, separator) {
    const rows = [...root.children];
    const start = rows.indexOf(separator);
    if (start < 0 || !separator.dataset.separator) return [];
    const group = [];
    for (let index = start + 1; index < rows.length && !rows[index].dataset.separator; index++)
      group.push(rows[index]);
    return group;
  }

  function flowPaths(parents, startY) {
    const paths = [];
    let cursor = startY;
    let trunk = 5;
    parents.forEach((entry, index) => {
      paths.push(`M ${trunk} ${cursor} V ${entry.point.y} H ${entry.point.x}`);
      const children = entry.children || [];
      if (children.length) {
        const last = children[children.length - 1];
        paths.push(`M 21 ${entry.point.y} V ${last.y}`);
        children.forEach(child => paths.push(`M 21 ${child.y} H ${child.x}`));
        if (index + 1 < parents.length) {
          trunk = 21;
          cursor = last.y;
          return;
        }
      }
      cursor = entry.point.y;
    });
    return paths;
  }

  function linkFlow(root, heading) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.classList.add("editor-flow-links");
    svg.setAttribute("aria-hidden", "true");
    root.parentElement.insertBefore(svg, root);
    let frame = 0;
    function draw() {
      frame = 0;
      const bounds = root.getBoundingClientRect();
      svg.setAttribute("viewBox", `0 0 ${Math.max(bounds.width, 1)} ${Math.max(bounds.height, 1)}`);
      const parents = [];
      let group = null;
      for (const row of root.children) {
        if (row.dataset.separator) group = {children: []};
        if (row.hidden) continue;
        const anchor = row.querySelector("summary") || row;
        const rect = anchor.getBoundingClientRect();
        const point = {x: rect.left - bounds.left, y: rect.top - bounds.top + rect.height / 2,
          bottom: row.getBoundingClientRect().bottom - bounds.top};
        if (row.dataset.separator) {
          group.point = point;
          parents.push(group);
        } else if (group) group.children.push(point);
        else parents.push({point});
      }
      const header = heading && heading.getBoundingClientRect();
      const start = header ? header.top - bounds.top + header.height / 2 : 0;
      const paths = flowPaths(parents, start);
      svg.replaceChildren();
      for (const data of paths) {
        const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
        path.setAttribute("d", data);
        svg.appendChild(path);
      }
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(draw);
    }
    const resize = new ResizeObserver(schedule);
    const mutation = new MutationObserver(schedule);
    resize.observe(root);
    mutation.observe(root, {childList: true, subtree: true, attributes: true,
      attributeFilter: ["hidden", "open", "data-collapsed"]});
    window.addEventListener("resize", schedule);
    schedule();
    return () => {
      resize.disconnect(); mutation.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
      svg.remove();
    };
  }

  function commentField(text) {
    const label = document.createElement("label");
    label.className = "wide";
    label.textContent = "Comment (optional)";
    const input = document.createElement("input");
    input.className = "editor-command-comment";
    input.type = "text";
    input.maxLength = maxText;
    input.value = text || "";
    input.placeholder = "Short comment";
    label.appendChild(input);
    return label;
  }

  function movingRows(root, row) {
    const rows = [...root.children], index = rows.indexOf(row), moving = [row];
    if (row.dataset.separator && row.dataset.collapsed === "true") {
      for (let i = index + 1; i < rows.length && !rows[i].dataset.separator; i++)
        moving.push(rows[i]);
    }
    return moving;
  }

  function moveTo(root, row, target, update) {
    const moving = movingRows(root, row);
    if (moving.includes(target) || target === moving[moving.length - 1].nextElementSibling) return false;
    for (const item of moving) root.insertBefore(item, target);
    if (!row.dataset.separator) {
      let group = null;
      for (const item of root.children) {
        if (item === row) break;
        if (item.dataset.separator) group = item;
      }
      if (group) group.dataset.collapsed = "false";
    }
    update();
    return true;
  }

  function moveTarget(root, row, direction) {
    const rows = [...root.children], index = rows.indexOf(row);
    const moving = movingRows(root, row);
    let adjacent = direction < 0 ? index - 1 : index + moving.length;
    if (row.dataset.separator) {
      while (adjacent >= 0 && adjacent < rows.length && rows[adjacent].hidden)
        adjacent += direction;
    }
    if (adjacent < 0 || adjacent >= rows.length) return null;
    if (direction < 0) return {before: rows[adjacent]};
    let next = adjacent + 1;
    if (row.dataset.separator) {
      while (next < rows.length && rows[next].hidden) next++;
    }
    return {before: rows[next] || null};
  }

  function canMove(root, row, direction) {
    return moveTarget(root, row, direction) !== null;
  }

  function moveBy(root, row, direction, update) {
    const target = moveTarget(root, row, direction);
    return target ? moveTo(root, row, target.before, update) : false;
  }

  function dragHandle(root, row, update, itemName) {
    const handle = document.createElement("button");
    handle.type = "button";
    handle.className = "editor-drag-handle";
    handle.setAttribute("aria-label", "Reorder " + itemName + " (drag or use arrow keys)");
    handle.title = "Drag or use arrow keys to reorder";
    handle.innerHTML = window.ChikoIcons.svg("drag");
    let pointer = null, dragging = false, before = null, marker = null, frame = null;
    let startX = 0, startY = 0, x = 0, y = 0, valid = false;

    function clearMarker() {
      if (marker) marker.classList.remove("editor-drop-before", "editor-drop-after");
      marker = null;
    }

    function locate() {
      clearMarker();
      const bounds = root.getBoundingClientRect();
      valid = x >= bounds.left - 20 && x <= bounds.right + 20 &&
        y >= bounds.top - 20 && y <= bounds.bottom + 20;
      if (!valid) return;
      const moving = movingRows(root, row);
      const rows = [...root.children].filter((item) => !moving.includes(item) && !item.hidden);
      before = rows.find((item) => {
        const rect = item.getBoundingClientRect();
        return y < rect.top + rect.height / 2;
      }) || null;
      marker = before || rows[rows.length - 1] || null;
      if (marker) marker.classList.add(before ? "editor-drop-before" : "editor-drop-after");
    }

    function scroll() {
      if (!dragging) return;
      if (row.parentElement !== root || !root.isConnected) {
        finish(false);
        return;
      }
      const edge = 60;
      const distance = y < edge ? -Math.ceil((edge - y) / 5) :
        y > window.innerHeight - edge ? Math.ceil((y - window.innerHeight + edge) / 5) : 0;
      if (distance) {
        window.scrollBy(0, distance);
        locate();
      }
      frame = window.requestAnimationFrame(scroll);
    }

    function finish(drop) {
      if (pointer === null) return;
      const pointerId = pointer;
      pointer = null;
      if (frame !== null) window.cancelAnimationFrame(frame);
      frame = null;
      clearMarker();
      row.classList.remove("editor-dragging");
      if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId);
      if (drop && dragging && valid) moveTo(root, row, before, update);
      dragging = false;
    }

    handle.addEventListener("pointerdown", (event) => {
      if (pointer !== null || !event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      pointer = event.pointerId;
      startX = x = event.clientX;
      startY = y = event.clientY;
      handle.focus({preventScroll: true});
      handle.setPointerCapture(pointer);
    });
    handle.addEventListener("pointermove", (event) => {
      if (event.pointerId !== pointer) return;
      x = event.clientX; y = event.clientY;
      if (!dragging && Math.hypot(x - startX, y - startY) >= 6) {
        dragging = true;
        row.classList.add("editor-dragging");
        frame = window.requestAnimationFrame(scroll);
      }
      if (dragging) locate();
    });
    handle.addEventListener("pointerup", (event) => {
      if (event.pointerId !== pointer) return;
      x = event.clientX; y = event.clientY;
      if (dragging) locate();
      finish(true);
    });
    handle.addEventListener("pointercancel", (event) => {
      if (event.pointerId === pointer) finish(false);
    });
    handle.addEventListener("lostpointercapture", (event) => {
      if (event.pointerId === pointer) finish(false);
    });
    handle.addEventListener("keydown", (event) => {
      if (event.key === "Escape" && pointer !== null) {
        event.preventDefault();
        finish(false);
      } else if (pointer === null && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        const direction = event.key === "ArrowUp" ? -1 : 1;
        if (!canMove(root, row, direction)) return;
        event.preventDefault();
        moveBy(root, row, direction, update);
        handle.focus({preventScroll: true});
      }
    });
    handle.addEventListener("click", (event) => {
      event.preventDefault();
      event.stopPropagation();
    });
    return handle;
  }

  function create(root, text, update, playGroup) {
    const row = document.createElement("div");
    row.className = "editor-separator";
    row.dataset.separator = "true";
    row.dataset.collapsed = "false";
    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "icon-button separator-toggle";
    toggle.addEventListener("click", () => {
      row.dataset.collapsed = row.dataset.collapsed === "true" ? "false" : "true";
      update();
    });
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = maxText;
    input.value = text || "";
    input.placeholder = "Optional description";
    input.setAttribute("aria-label", "Group description");
    const line = document.createElement("span");
    line.className = "separator-line";
    line.setAttribute("aria-hidden", "true");
    const controls = document.createElement("div");
    controls.className = "separator-controls";
    if (playGroup) {
      const play = document.createElement("button");
      play.type = "button";
      play.className = "icon-button editor-preview";
      play.dataset.action = "run";
      play.title = "Play group once";
      play.setAttribute("aria-label", play.title);
      play.innerHTML = window.ChikoIcons.svg("play");
      play.addEventListener("click", () => playGroup(groupRows(root, row)));
      controls.appendChild(play);
    }
    for (const [icon, label, direction] of [["up", "Move separator up", -1],
      ["down", "Move separator down", 1], ["remove", "Remove separator", 0]]) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "icon-button";
      button.dataset.action = icon;
      if (direction) button.dataset.move = icon;
      button.title = label;
      button.setAttribute("aria-label", label);
      button.innerHTML = window.ChikoIcons.svg(icon);
      button.addEventListener("click", () => {
        if (!direction) {
          row.remove();
          update();
        } else {
          moveBy(root, row, direction, update);
        }
      });
      controls.appendChild(button);
    }
    controls.appendChild(dragHandle(root, row, update, "separator"));
    row.append(toggle, input, line, controls);
    root.appendChild(row);
    update();
  }

  function collect(roots) {
    const notes = {}, counts = {}, comments = {};
    for (const [section, root] of Object.entries(roots)) {
      let at = 0;
      const entries = [], commentEntries = [];
      for (const row of root.children) {
        if (row.dataset.separator) entries.push({at, text: row.querySelector("input").value});
        else {
          const text = row.querySelector(".editor-command-comment").value.trim();
          if (text) commentEntries.push({at, text});
          at++;
        }
      }
      counts[section] = at;
      if (entries.length) notes[section] = entries;
      if (commentEntries.length) comments[section] = commentEntries;
    }
    if (Object.keys(comments).length) notes.comments = comments;
    const value = Object.keys(notes).length ? JSON.stringify(notes) : "";
    if (value.length > maxStorage)
      throw new Error("Editor descriptions and comments are too long together (maximum 512 characters including positions).");
    parse(value, counts);
    return value;
  }

  function restore(items, notes, addItem, addNote) {
    let next = 0;
    for (let index = 0; index <= items.length; index++) {
      while (next < notes.length && notes[next].at === index)
        addNote(notes[next++].text);
      if (index < items.length) addItem(items[index], index);
    }
  }

  function commentAt(notes, section, index) {
    const entries = notes.comments && notes.comments[section];
    return entries ? (entries.find((entry) => entry.at === index)?.text || "") : "";
  }

  window.ChikoSeparators = {maxNotes, parse, create, collect, restore, updateGroups,
    expandLastGroup, groupRows, flowPaths, linkFlow, animateDetails, setDetailsExpanded,
    commentField, commentAt, dragHandle, canMove};
})();
