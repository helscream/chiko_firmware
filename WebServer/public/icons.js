(function () {
  "use strict";

  const icons = new Set([
    "draw", "edit", "erase", "fill", "add", "copy", "delete", "left", "right", "up", "down",
    "play", "stop", "exit", "load", "new", "save", "signOut", "cancel",
    "addRobot", "addEyes", "addFace", "link", "retry", "expand", "collapse",
    "scale", "separator", "drag", "joint", "eyes", "resetPose",
    "brushSquare", "brushRectangle", "brushDiagonal", "brushReverseDiagonal", "wifiStrong", "wifiFair", "wifiWeak",
    "wifiUnknown", "wifiOff", "powerOn", "powerOff",
    "line", "spline", "ellipse", "select", "layers", "image", "visible", "hidden", "check",
    "undo", "redo", "syncPending", "syncSynced", "syncUnknown",
  ]);
  const aliases = { clear: "delete", remove: "delete", run: "play", addJoint: "add" };

  function svg(icon) {
    const name = Object.prototype.hasOwnProperty.call(aliases, icon) ? aliases[icon] : icon;
    if (!icons.has(name)) throw new Error(`Unknown icon: ${icon}`);
    const file = name.replace(/[A-Z]/g, (letter) => "-" + letter.toLowerCase());
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/${file}.svg#icon"></use></svg>`;
  }

  function battery(level, charging) {
    if (level !== null && (!Number.isFinite(level) || level < 0 || level > 100))
      throw new Error("Invalid battery level.");
    const roundedLevel = level === null ? 0 : Math.round(level / 10) * 10;
    const suffix = charging ? "-charging" : "";
    return `<svg viewBox="0 0 24 24" aria-hidden="true"><use href="/assets/icons/battery-${roundedLevel}${suffix}.svg#icon"></use></svg>`;
  }

  function set(button, icon, label) {
    button.classList.add("chiko-icon");
    button.setAttribute("aria-label", label);
    button.title = label;
    button.innerHTML = svg(icon);
  }

  function apply(root) {
    root.querySelectorAll("button[data-icon]").forEach((button) => {
      set(button, button.dataset.icon, button.getAttribute("aria-label") || button.textContent.trim());
    });
  }

  window.ChikoIcons = { set, apply, svg, battery };
  apply(document);
})();
