(function () {
  "use strict";

  const maxNotes = 12, maxText = 80, maxStorage = 512;

  function parse(value, counts) {
    if (!value) return {};
    if (typeof value !== "string" || value.length > maxStorage)
      throw new Error("Invalid separator metadata.");
    let notes;
    try { notes = JSON.parse(value); }
    catch (error) { throw new Error("Invalid separator metadata."); }
    if (!notes || typeof notes !== "object" || Array.isArray(notes))
      throw new Error("Invalid separator metadata.");
    for (const [section, entries] of Object.entries(notes)) {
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
    return notes;
  }

  function create(root, text, update) {
    const row = document.createElement("div");
    row.className = "editor-separator";
    row.dataset.separator = "true";
    const input = document.createElement("input");
    input.type = "text";
    input.maxLength = maxText;
    input.value = text || "";
    input.placeholder = "Separator comment (optional)";
    input.setAttribute("aria-label", "Separator comment");
    const controls = document.createElement("div");
    controls.className = "separator-controls";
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
        const rows = [...root.children], index = rows.indexOf(row);
        if (!direction) row.remove();
        else if (index + direction >= 0 && index + direction < rows.length) {
          if (direction < 0) root.insertBefore(row, rows[index - 1]);
          else root.insertBefore(rows[index + 1], row);
        }
        update();
      });
      controls.appendChild(button);
    }
    row.append(input, controls);
    root.appendChild(row);
    update();
  }

  function collect(roots) {
    const notes = {}, counts = {};
    for (const [section, root] of Object.entries(roots)) {
      let at = 0;
      const entries = [];
      for (const row of root.children) {
        if (row.dataset.separator) entries.push({at, text: row.querySelector("input").value});
        else at++;
      }
      counts[section] = at;
      if (entries.length) notes[section] = entries;
    }
    const value = Object.keys(notes).length ? JSON.stringify(notes) : "";
    if (value.length > maxStorage)
      throw new Error("Separator comments are too long together (maximum 512 characters including positions).");
    parse(value, counts);
    return value;
  }

  function restore(items, notes, addItem, addNote) {
    let next = 0;
    for (let index = 0; index <= items.length; index++) {
      while (next < notes.length && notes[next].at === index)
        addNote(notes[next++].text);
      if (index < items.length) addItem(items[index]);
    }
  }

  window.ChikoSeparators = {maxNotes, parse, create, collect, restore};
})();
