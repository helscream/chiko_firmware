(function () {
  const namespace = "http://www.w3.org/2000/svg";
  const defaults = {
    skinTone: "warm",
    hairStyle: "short",
    hairColor: "brown",
    eyeColor: "brown",
    accessory: "none",
    background: "sky",
  };
  const options = {
    skinTone: ["light", "warm", "tan", "deep"],
    hairStyle: ["short", "long", "curly", "spiky", "bald"],
    hairColor: ["black", "brown", "blonde", "red", "blue"],
    eyeColor: ["brown", "blue", "green", "violet"],
    accessory: ["none", "glasses", "headphones", "bow"],
    background: ["sky", "mint", "sunset", "lavender", "lemon"],
  };
  const colors = {
    skinTone: {light: "#f6d5bd", warm: "#dfaa82", tan: "#b87550", deep: "#70422f"},
    hairColor: {black: "#28323b", brown: "#69442e", blonde: "#e5bd52", red: "#bd5945", blue: "#4778bf"},
    eyeColor: {brown: "#69442e", blue: "#4288bd", green: "#4b9873", violet: "#8859b4"},
    background: {sky: "#bde7f2", mint: "#bfe9d6", sunset: "#ffd1b6", lavender: "#d8c8ff", lemon: "#ffedac"},
  };
  const blinkStops = new WeakMap();

  function normalize(value) {
    const source = value && typeof value === "object" ? value : {};
    return Object.fromEntries(Object.keys(defaults).map((key) => [
      key, options[key].includes(source[key]) ? source[key] : defaults[key],
    ]));
  }

  function element(parent, name, attributes) {
    const node = document.createElementNS(namespace, name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    parent.appendChild(node);
    return node;
  }

  function render(container, value, animate) {
    const previousStop = blinkStops.get(container);
    if (previousStop) previousStop();
    const avatar = normalize(value);
    const svg = document.createElementNS(namespace, "svg");
    svg.setAttribute("viewBox", "0 0 96 96");
    svg.setAttribute("class", "chiko-avatar-svg");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "Animated illustrated avatar");
    element(svg, "circle", {cx: "48", cy: "48", r: "47", fill: colors.background[avatar.background]});
    element(svg, "path", {d: "M10 96c2-18 17-28 38-28s36 10 38 28", fill: "#147d77"});
    element(svg, "rect", {x: "39", y: "61", width: "18", height: "18", rx: "7", fill: colors.skinTone[avatar.skinTone]});

    const hairColor = colors.hairColor[avatar.hairColor];
    if (avatar.hairStyle === "long") {
      element(svg, "path", {d: "M21 43c-4-20 8-33 27-33s31 13 27 33l-2 28-14 3-11-17H38L27 75l-8-7z", fill: hairColor});
    } else if (avatar.hairStyle === "curly") {
      element(svg, "path", {d: "M21 44c-3-19 8-33 27-33s30 14 27 33l-5 8H26z", fill: hairColor});
    } else if (avatar.hairStyle === "spiky") {
      element(svg, "path", {d: "M22 44 17 26l15 8 3-20 13 16 11-19 4 22 17-7-7 19z", fill: hairColor});
    } else if (avatar.hairStyle === "short") {
      element(svg, "path", {d: "M22 45c-4-19 8-33 26-33s30 14 26 33l-8 7H30z", fill: hairColor});
    }

    element(svg, "circle", {cx: "22", cy: "48", r: "6", fill: colors.skinTone[avatar.skinTone]});
    element(svg, "circle", {cx: "74", cy: "48", r: "6", fill: colors.skinTone[avatar.skinTone]});
    element(svg, "ellipse", {cx: "48", cy: "46", rx: "25", ry: "29", fill: colors.skinTone[avatar.skinTone]});

    if (avatar.hairStyle === "curly") {
      [27, 38, 49, 60, 69].forEach((cx, index) =>
        element(svg, "circle", {cx: String(cx), cy: String(index % 2 ? 18 : 21), r: "8", fill: hairColor}));
    } else if (avatar.hairStyle === "short" || avatar.hairStyle === "long") {
      element(svg, "path", {d: "M23 43c-3-19 8-32 25-32s28 13 25 32c-9-3-15-9-19-16-9 10-19 15-31 16z", fill: hairColor});
    }

    element(svg, "path", {d: "M33 35q5-4 10 0M53 35q5-4 10 0", fill: "none", stroke: hairColor, "stroke-width": "2.4", "stroke-linecap": "round"});
    const openEyes = element(svg, "g", {class: "chiko-avatar-eyes-open"});
    [38, 58].forEach((cx) => {
      element(openEyes, "ellipse", {cx: String(cx), cy: "44", rx: "4.8", ry: "5.5", fill: "#fff"});
      element(openEyes, "circle", {cx: String(cx + 0.6), cy: "44.5", r: "2.8", fill: colors.eyeColor[avatar.eyeColor]});
      element(openEyes, "circle", {cx: String(cx + 1.2), cy: "44.5", r: "1.3", fill: "#172d39"});
      element(openEyes, "circle", {cx: String(cx + 1), cy: "43.4", r: ".8", fill: "#fff"});
    });
    const closedEyes = element(svg, "g", {class: "chiko-avatar-eyes-closed"});
    [38, 58].forEach((cx) =>
      element(closedEyes, "path", {d: `M${cx - 5} 45q5 4 10 0`, fill: "none", stroke: "#49332c", "stroke-width": "2.5", "stroke-linecap": "round"}));
    element(svg, "path", {d: "M42 57q6 5 12 0", fill: "none", stroke: "#814a45", "stroke-width": "2.5", "stroke-linecap": "round"});

    if (avatar.hairStyle === "long") {
      element(svg, "path", {d: "M24 42c-3 13-2 25 1 32l8-5-1-26M72 42c3 13 2 25-1 32l-8-5 1-26", fill: hairColor});
    }
    if (avatar.accessory === "glasses") {
      element(svg, "path", {d: "M29 42h17v7c0 3-3 5-7 5s-7-2-7-5v-7zm21 0h17v7c0 3-3 5-7 5s-7-2-7-5v-7zm-4 2h4M27 43h-3m44 0h3", fill: "none", stroke: "#263d53", "stroke-width": "2", "stroke-linejoin": "round"});
    } else if (avatar.accessory === "headphones") {
      element(svg, "path", {d: "M24 47v-5a24 24 0 0 1 48 0v5", fill: "none", stroke: "#263d53", "stroke-width": "4", "stroke-linecap": "round"});
      element(svg, "rect", {x: "20", y: "43", width: "8", height: "15", rx: "4", fill: "#f08c62"});
      element(svg, "rect", {x: "68", y: "43", width: "8", height: "15", rx: "4", fill: "#f08c62"});
    } else if (avatar.accessory === "bow") {
      element(svg, "path", {d: "M60 17q-11-10-12 1 0 8 12 4 12 4 12-4-1-11-12-1z", fill: "#ef7a9b"});
      element(svg, "circle", {cx: "60", cy: "18", r: "3", fill: "#ffe6a3"});
    }

    container.replaceChildren(svg);
    if (animate === false || (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches)) return;
    let timer;
    let blinkTimer;
    const stop = () => {
      window.clearTimeout(timer);
      window.clearTimeout(blinkTimer);
      svg.classList.remove("is-blinking");
      blinkStops.delete(container);
    };
    const schedule = () => {
      timer = window.setTimeout(() => {
        if (!container.isConnected) return stop();
        svg.classList.add("is-blinking");
        blinkTimer = window.setTimeout(() => {
          svg.classList.remove("is-blinking");
          schedule();
        }, 140);
      }, 3600 + Math.random() * 4200);
    };
    blinkStops.set(container, stop);
    schedule();
  }

  window.ChikoAvatar = {defaults, options, normalize, render};
})();
