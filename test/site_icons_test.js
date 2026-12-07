const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");

function button(icon, label) {
  const attributes = {};
  const classes = new Set();
  return {
    dataset: { icon },
    textContent: label,
    disabled: true,
    classList: { add: (value) => classes.add(value) },
    setAttribute: (name, value) => { attributes[name] = value; },
    getAttribute: (name) => attributes[name] || null,
    hasClass: (name) => classes.has(name),
  };
}

const save = button("save", "Save face");
const document = { querySelectorAll: () => [save] };
const context = { document, window: {} };
vm.runInNewContext(fs.readFileSync(
  path.join(__dirname, "..", "WebServer", "public", "icons.js"), "utf8"), context);

assert.equal(save.getAttribute("aria-label"), "Save face");
assert.equal(save.title, "Save face");
assert.ok(save.hasClass("chiko-icon"));
assert.match(save.innerHTML, /<svg[^>]*aria-hidden="true"/);
assert.equal(save.disabled, true);

const back = button("signOut", "Sign out");
context.window.ChikoIcons.apply({ querySelectorAll: () => [back] });
context.window.ChikoIcons.set(back, "cancel", "Cancel");
assert.equal(back.getAttribute("aria-label"), "Cancel");
assert.equal(back.title, "Cancel");
assert.match(back.innerHTML, /href="\/assets\/icons\/cancel\.svg#icon"/);
assert.match(context.window.ChikoIcons.svg("run"), /\/play\.svg#icon"/);
assert.match(context.window.ChikoIcons.svg("remove"), /\/delete\.svg#icon"/);
assert.throws(() => context.window.ChikoIcons.svg("missing"), /Unknown icon/);
assert.match(context.window.ChikoIcons.battery(null, false), /\/battery-0\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(4, false), /\/battery-0\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(5, false), /\/battery-10\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(100, true), /\/battery-100-charging\.svg#icon"/);
assert.throws(() => context.window.ChikoIcons.battery(101, false), /Invalid battery/);

const publicDir = path.join(__dirname, "..", "WebServer", "public");
const brand = fs.readFileSync(path.join(publicDir, "assets", "brand.svg"), "utf8");
const title = fs.readFileSync(path.join(publicDir, "assets", "chikobot-title.svg"), "utf8");
assert.doesNotMatch(brand, /var\(--brand-/);
assert.match(brand, /fill="#00b8e6"/i);
assert.match(title, /prefers-color-scheme:\s*dark/);
for (const file of ["index.html", "cloud.js"]) {
  const content = fs.readFileSync(path.join(publicDir, file), "utf8");
  assert.match(content, /<img class="chiko-brand-icon" src="\/assets\/brand\.svg"/);
  assert.match(content, /<img class="chiko-brand-title" src="\/assets\/chikobot-title\.svg"/);
}
function checkReference(markup) {
  const match = markup.match(/href="\/assets\/([^"#]+)#([^"]+)"/);
  assert.ok(match, `Missing asset reference: ${markup}`);
  const asset = fs.readFileSync(path.join(publicDir, "assets", match[1]), "utf8");
  assert.ok(asset.includes(`id="${match[2]}"`), `Missing target: ${match[1]}#${match[2]}`);
}
for (const name of ["draw", "edit", "erase", "fill", "add", "copy", "delete", "left", "right", "up", "down",
  "play", "stop", "exit", "load", "new", "save", "signOut", "cancel", "addRobot", "addEyes",
  "addFace", "link", "retry", "expand", "collapse", "scale", "separator", "drag", "joint", "eyes", "resetPose",
  "brushSquare", "brushRectangle", "brushDiagonal", "brushReverseDiagonal",
  "line", "spline", "ellipse", "select", "layers", "image", "visible", "hidden", "check",
  "undo", "redo", "syncPending", "syncSynced", "syncUnknown",
  "wifiStrong", "wifiFair", "wifiWeak", "wifiUnknown", "wifiOff", "powerOn", "powerOff"]) {
  checkReference(context.window.ChikoIcons.svg(name));
}
for (let level = 0; level <= 100; level += 10) {
  for (const charging of [false, true]) {
    const markup = context.window.ChikoIcons.battery(level, charging);
    assert.ok(markup.includes(`battery-${level}${charging ? "-charging" : ""}.svg`));
    checkReference(markup);
    const asset = fs.readFileSync(path.join(publicDir, "assets", "icons",
      `battery-${level}${charging ? "-charging" : ""}.svg`), "utf8");
    const fill = asset.match(/<rect x="4\.5"[^>]*width="([^"]+)"/);
    assert.equal(fill ? Number(fill[1]) : 0, 14 * level / 100);
    assert.equal(asset.includes("var(--battery-bolt-fill"), charging);
  }
}
for (const file of fs.readdirSync(publicDir).filter((name) => name.endsWith(".html"))) {
  const html = fs.readFileSync(path.join(publicDir, file), "utf8");
  assert.match(html, /<link rel="icon" type="image\/svg\+xml" href="\/assets\/brand\.svg">/);
  for (const [reference] of html.matchAll(/href="\/assets\/[^"#]+#[^"]+"/g)) {
    checkReference(reference);
  }
}
