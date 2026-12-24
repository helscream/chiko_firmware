const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Link {
  constructor(href, page) {
    this.dataset = page ? {page} : {};
    this.href = href;
    this.attributes = {};
  }
  getAttribute(name) { return name === "href" ? this.href : this.attributes[name] || null; }
  setAttribute(name, value) { this.attributes[name] = value; }
  removeAttribute(name) { delete this.attributes[name]; }
}

test("shared navigation applies dashboard styling and current-page state", () => {
  const classes = new Set();
  const links = [new Link("/", "home"), new Link("/shop-admin.html"), new Link("/dashboard")];
  const nav = {
    classList: {add: (name) => classes.add(name)},
    querySelectorAll: (selector) => selector === "a[href]" ? links : [],
  };
  let iconsAppliedTo;
  const window = {
    location: {href: "https://chiko.example/shop-admin.html", pathname: "/shop-admin.html"},
    ChikoIcons: {apply: (target) => { iconsAppliedTo = target; }},
  };
  const document = {querySelectorAll: (selector) => selector === ".chiko-nav" ? [nav] : []};
  const source = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-navigation.js"), "utf8");
  vm.runInNewContext(source, {window, document, URL});

  assert.equal(links[1].attributes["aria-current"], "page");
  assert.equal(window.ChikoNavigation.bind(nav), nav);
  assert.equal(classes.has("chiko-nav"), true);
  assert.equal(links[0].attributes["aria-current"], undefined);
  assert.equal(links[1].attributes["aria-current"], "page");
  assert.equal(links[1].dataset.page, "shop-admin");
  assert.equal(links[2].dataset.page, "dashboard");
  assert.equal(iconsAppliedTo, nav);

  const dashboardLink = new Link("/settings", "settings");
  const dashboardNav = {
    classList: {add() {}},
    querySelectorAll: () => [dashboardLink],
  };
  window.ChikoNavigation.bind(dashboardNav, {activePage: "settings"});
  assert.equal(dashboardLink.attributes["aria-current"], "page");
  assert.equal(window.ChikoNavigation.bind(null), null);
});
