(function () {
  "use strict";

  const icons = new Set([
    "draw", "edit", "erase", "fill", "add", "copy", "delete", "left", "right", "up", "down", "publish",
    "play", "stop", "exit", "load", "new", "save", "signOut", "cancel",
    "addRobot", "addEyes", "addFace", "link", "retry", "expand", "collapse",
    "scale", "separator", "drag", "joint", "jointAdd", "playLine", "playBreakpoint",
    "runNextLine", "playBlocking", "eyes", "resetPose", "settings",
    "brushSquare", "brushRectangle", "brushDiagonal", "brushReverseDiagonal",
    "face", "action", "act", "battery", "clock", "thumbsUp", "wifiStrong", "wifiFair", "wifiWeak",
    "wifiUnknown", "wifiOff", "powerOn", "powerOff",
    "line", "spline", "ellipse", "select", "layers", "image", "home", "users", "visible", "hidden", "check",
    "undo", "redo", "syncPending", "syncSynced", "syncUnknown",
  ]);
  const aliases = { clear: "delete", remove: "delete", run: "play", addJoint: "jointAdd" };
  const contentIcons = {faces: "face", actions: "action", acts: "act"};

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

  function setUiIcon(element, icon) {
    element.classList.add("chiko-ui-icon");
    element.dataset.uiIcon = icon;
    element.setAttribute("aria-hidden", "true");
    element.innerHTML = svg(icon);
  }

  function setContentIcon(element, type) {
    const icon = contentIcons[type];
    if (!icon) throw new Error(`Unknown content type: ${type}`);
    element.classList.add("chiko-content-icon");
    element.dataset.contentType = type;
    element.setAttribute("aria-hidden", "true");
    element.innerHTML = svg(icon);
  }

  function apply(root) {
    root.querySelectorAll("button[data-icon]").forEach((button) => {
      set(button, button.dataset.icon, button.getAttribute("aria-label") || button.textContent.trim());
    });
    root.querySelectorAll("[data-ui-icon]").forEach((element) => {
      setUiIcon(element, element.dataset.uiIcon);
    });
    root.querySelectorAll("[data-content-icon]").forEach((element) => {
      setContentIcon(element, element.dataset.contentIcon);
    });
  }

  window.ChikoIcons = { set, setUiIcon, setContentIcon, apply, svg, battery };
  apply(document);
})();
