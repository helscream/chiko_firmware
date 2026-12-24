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
const contentIcon = {
  dataset: {contentIcon: "faces"},
  classList: {add() {}},
  setAttribute() {},
};
const uiIcon = {
  dataset: {uiIcon: "play"},
  classList: {add() {}},
  setAttribute() {},
};
const document = {
  querySelectorAll: (selector) => selector === "button[data-icon]" ? [save]
    : selector === "[data-ui-icon]" ? [uiIcon]
      : selector === "[data-content-icon]" ? [contentIcon] : [],
};
const context = { document, window: {} };
vm.runInNewContext(fs.readFileSync(
  path.join(__dirname, "..", "WebServer", "public", "icons.js"), "utf8"), context);

assert.equal(save.getAttribute("aria-label"), "Save face");
assert.equal(save.title, "Save face");
assert.ok(save.hasClass("chiko-icon"));
assert.match(save.innerHTML, /<svg[^>]*aria-hidden="true"/);
assert.equal(save.disabled, true);
assert.match(contentIcon.innerHTML, /\/face\.svg#icon/);
assert.equal(contentIcon.dataset.contentType, "faces");
assert.match(uiIcon.innerHTML, /\/play\.svg#icon/);
assert.equal(uiIcon.dataset.uiIcon, "play");

const back = button("signOut", "Sign out");
context.window.ChikoIcons.apply({
  querySelectorAll: (selector) => selector === "button[data-icon]" ? [back] : [],
});
context.window.ChikoIcons.set(back, "cancel", "Cancel");
assert.equal(back.getAttribute("aria-label"), "Cancel");
assert.equal(back.title, "Cancel");
assert.match(back.innerHTML, /href="\/assets\/icons\/cancel\.svg#icon"/);
assert.match(context.window.ChikoIcons.svg("run"), /\/play\.svg#icon"/);
assert.match(context.window.ChikoIcons.svg("remove"), /\/delete\.svg#icon"/);
assert.throws(() => context.window.ChikoIcons.svg("missing"), /Unknown icon/);
const actionIcon = {
  dataset: {},
  classList: {add() {}},
  setAttribute() {},
};
context.window.ChikoIcons.setContentIcon(actionIcon, "actions");
assert.match(actionIcon.innerHTML, /\/action\.svg#icon/);
assert.throws(() => context.window.ChikoIcons.setContentIcon(actionIcon, "unknown"), /Unknown content type/);
assert.match(context.window.ChikoIcons.battery(null, false), /\/battery-0\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(4, false), /\/battery-0\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(5, false), /\/battery-10\.svg#icon"/);
assert.match(context.window.ChikoIcons.battery(100, true), /\/battery-100-charging\.svg#icon"/);
assert.throws(() => context.window.ChikoIcons.battery(101, false), /Invalid battery/);

const publicDir = path.join(__dirname, "..", "WebServer", "public");
const settingsIcon = fs.readFileSync(path.join(publicDir, "assets", "icons", "settings.svg"), "utf8");
assert.match(settingsIcon, /<path d="M9\.6 2\.4h4\.8/);
assert.match(settingsIcon, /<circle cx="12" cy="12" r="3\.2"/);
assert.doesNotMatch(settingsIcon, /M12 1\.6v3\.1/);
for (const [file, type] of [
  ["actions.html", "actions"],
  ["acts.html", "acts"],
  ["face-painter.html", "faces"],
  ["remote.html", "actions"],
  ["remote.html", "acts"],
  ["remote.html", "faces"],
]) {
  const content = fs.readFileSync(path.join(publicDir, file), "utf8");
  assert.match(content, new RegExp(`data-content-icon="${type}"`), `Missing ${type} icon in ${file}`);
}
for (const [file, icons] of [
  ["remote.html", ["play", "settings"]],
  ["settings.html", ["settings", "addRobot", "joint", "link", "scale", "battery", "clock", "powerOn", "powerOff"]],
  ["store.html", ["layers", "publish", "image"]],
]) {
  const content = fs.readFileSync(path.join(publicDir, file), "utf8");
  for (const icon of icons) {
    assert.match(content, new RegExp(`data-ui-icon="${icon}"`), `Missing ${icon} UI icon in ${file}`);
  }
}
const dashboard = fs.readFileSync(path.join(publicDir, "cloud.js"), "utf8");
for (const type of ["faces", "actions", "acts"]) {
  assert.match(dashboard, new RegExp(`data-content-icon="${type}"`), `Missing ${type} navigation icon`);
}
const navMarkup = dashboard.match(/<nav id="chiko-nav"[\s\S]*?<\/nav>/)?.[0] || "";
const navLinks = new Map(Array.from(navMarkup.matchAll(
  /<a\b[^>]*data-page="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g,
), ([, page, markup]) => [page, markup]));
for (const [page, icon, label] of [
  ["remote", "play", "Playground"],
  ["face-painter", "faces", "Face Painter"],
  ["actions", "actions", "Actions"],
  ["acts", "acts", "Acts"],
  ["store", "layers", "Store"],
  ["settings", "settings", "Settings"],
]) {
  const markup = navLinks.get(page) || "";
  assert.ok(markup, `Missing ${label} navigation item`);
  assert.match(markup, new RegExp(`data-(?:ui|content)-icon="${icon}"`), `Missing ${label} navigation icon`);
  assert.match(markup, new RegExp(`class="chiko-nav-label">${label}</span>`),
    `Missing accessible ${label} navigation label`);
}
const siteCss = fs.readFileSync(path.join(publicDir, "site.css"), "utf8");
assert.match(siteCss, /\.chiko-nav\s*\{[^}]*flex-wrap:\s*nowrap/);
assert.match(siteCss, /\.chiko-nav\s*\{[^}]*flex:\s*1\s+1\s+0/);
assert.match(siteCss, /\.chiko-nav\s*\{[^}]*overflow:\s*visible/);
assert.doesNotMatch(siteCss, /\.chiko-nav\s*\{[^}]*overflow-x:\s*auto/);
assert.match(siteCss, /#chiko-robot-status\s*\{[^}]*flex:\s*0\s+1\s+auto/);
assert.match(siteCss, /#chiko-robot-status\s*\{[^}]*flex-wrap:\s*wrap/);
assert.match(siteCss, /#chiko-robot-status\s*\{[^}]*justify-content:\s*center/);
assert.match(siteCss, /@media\s*\(max-width:\s*700px\)[\s\S]*?\.chiko-nav \.chiko-nav-label/);
assert.match(siteCss, /\.chiko-nav \.chiko-nav-label\s*\{[^}]*position:\s*absolute/);
assert.match(siteCss, /container:\s*dashboard-nav\s*\/\s*inline-size/);
assert.match(siteCss, /@container\s+dashboard-nav\s*\(max-width:\s*820px\)[\s\S]*?\.chiko-nav \.chiko-nav-label/);
assert.match(siteCss, /\.chiko-account-heading\s*\{[^}]*flex-wrap:\s*nowrap/);
assert.match(siteCss, /\.chiko-account-actions\s*\{[^}]*flex:\s*0\s+0\s+auto;[^}]*flex-wrap:\s*nowrap/);
assert.match(siteCss, /container:\s*account-heading\s*\/\s*inline-size/);
assert.match(siteCss, /@container\s+account-heading\s*\(max-width:\s*240px\)[\s\S]*?chiko-brand-title\s*\{\s*display:\s*none/);
assert.match(siteCss, /container:\s*dashboard-content\s*\/\s*inline-size/);
assert.match(siteCss, /@container\s+dashboard-content\s*\(max-width:\s*900px\)[\s\S]*?#chiko-robot-status\s*\{[^}]*order:\s*1;[^}]*justify-content:\s*center/);
assert.match(siteCss, /@container\s+dashboard-content\s*\(max-width:\s*900px\)[\s\S]*?\.chiko-nav\s*\{[^}]*order:\s*2;[^}]*flex:\s*1\s+1\s+100%/);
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
  "face", "action", "act", "publish", "battery", "clock", "thumbsUp",
  "play", "stop", "exit", "load", "new", "save", "signOut", "cancel", "addRobot", "addEyes",
  "addFace", "link", "retry", "expand", "collapse", "scale", "separator", "drag", "joint", "jointAdd",
  "playLine", "playBreakpoint", "runNextLine", "playBlocking", "eyes", "resetPose",
  "home", "users",
  "brushSquare", "brushRectangle", "brushDiagonal", "brushReverseDiagonal",
  "wifiStrong", "wifiFair", "wifiWeak", "wifiUnknown", "wifiOff", "powerOn", "powerOff"]) {
  checkReference(context.window.ChikoIcons.svg(name));
}
checkReference(context.window.ChikoIcons.svg("addJoint"));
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
  for (const [, icon] of html.matchAll(/data-ui-icon="([^"]+)"/g)) {
    assert.doesNotThrow(() => context.window.ChikoIcons.svg(icon), `Unknown UI icon ${icon} in ${file}`);
  }
  for (const [, type] of html.matchAll(/data-content-icon="([^"]+)"/g)) {
    assert.doesNotThrow(() => context.window.ChikoIcons.setContentIcon({
      dataset: {},
      classList: {add() {}},
      setAttribute() {},
    }, type), `Unknown content icon ${type} in ${file}`);
  }
  for (const [reference] of html.matchAll(/href="\/assets\/[^"#]+#[^"]+"/g)) {
    checkReference(reference);
  }
}
