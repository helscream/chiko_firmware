const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Element {
  constructor(tag = "div") {
    this.tag = tag;
    this.children = [];
    this.dataset = {};
    this.attributes = {};
    this.handlers = {};
    this.textContent = "";
    this.value = "";
    this.disabled = false;
  }
  append(...nodes) { this.children.push(...nodes); }
  appendChild(node) { this.children.push(node); }
  replaceChildren(...nodes) { this.children = nodes; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
}

test("store lists and publishes created and modified assets across all content types", async () => {
  const ids = [
    "store-items", "items-status", "publish-items", "publish-status", "store-filter",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  elements.get("store-filter").value = "all";
  const document = {
    getElementById: (id) => elements.get(id),
    createElement: (tag) => new Element(tag),
  };
  const posts = [];
  const fetch = async (url, options = {}) => {
    const method = options.method || "GET";
    if (method === "POST") posts.push({url, body: new URLSearchParams(options.body)});
    const data = url === "/api/store/profile" ? {screenName: "Chiko Maker"}
      : url === "/api/store/items" ? {items: [{
        type: "actions", id: "wave", name: "Wave", authorHandle: "Chiko Maker",
        createdAt: 0, summary: "A wave", votes: 4, voted: false, owned: false,
      }]}
        : url === "/api/store/sources" ? {
          faces: [{slot: 0, name: "Smile", modified: false}],
          actions: [{slot: 2, name: "Wave", modified: true}],
          acts: [{slot: 1, name: "Greeting", modified: false}],
        } : {name: "Wave"};
    return {ok: true, json: async () => data};
  };
  const window = {
    confirm: () => true,
    ChikoIcons: {
      set(button, icon, label) {
        button.dataset.icon = icon;
        button.setAttribute("aria-label", label);
        button.title = label;
      },
      setUiIcon(element, icon) {
        element.dataset.uiIcon = icon;
        element.setAttribute("aria-hidden", "true");
      },
      setContentIcon(element, type) {
        element.dataset.contentType = type;
        element.setAttribute("aria-hidden", "true");
      },
    },
  };
  const code = fs.readFileSync(path.join(__dirname, "..", "WebServer", "public", "store.js"), "utf8");
  vm.runInNewContext(code, {document, window, fetch, URLSearchParams, Date});
  for (let attempt = 0; attempt < 4; attempt++)
    await new Promise((resolve) => setImmediate(resolve));

  const cards = elements.get("publish-items").children;
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map((card) => card.children[1].children.length), [1, 1, 1]);
  assert.deepEqual(cards.map((card) => card.children[1].children[0].dataset.contentType),
    ["faces", "actions", "acts"]);
  assert.deepEqual(cards.map((card) => card.children[1].attributes["aria-label"]),
    ["Face", "Action", "Act"]);
  assert.deepEqual(cards.map((card) => card.children[0].children[1].textContent),
    ["Created by you", "Modified by you", "Created by you"]);

  const publishButton = cards[1].children[2];
  assert.equal(publishButton.dataset.icon, "publish");
  assert.equal(publishButton.attributes["aria-label"], "Publish action Wave to everyone");
  await publishButton.handlers.click();
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "/api/store/publish");
  assert.equal(posts[0].body.get("type"), "actions");
  assert.equal(posts[0].body.get("slot"), "2");
  assert.match(elements.get("publish-status").textContent, /published as Chiko Maker/);

  const publicCard = elements.get("store-items").children[0];
  assert.equal(publicCard.children[0].children[1].children.length, 1);
  assert.equal(publicCard.children[0].children[1].attributes["aria-label"], "Action");
  const controls = publicCard.children[3].children;
  assert.equal(controls[0].children[0].dataset.uiIcon, "thumbsUp");
  assert.equal(controls[0].attributes["aria-label"], "Give a thumbs-up; 4 total");
  assert.equal(controls[1].children[0].dataset.uiIcon, "load");
  assert.equal(controls[1].children[1].textContent, "Import to robot");
});
