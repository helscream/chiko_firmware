const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {test} = require("node:test");

class Element {
  constructor() {
    this.children = [];
    this.dataset = {};
    this.handlers = {};
    this.attributes = {};
    this.elements = {
      customerName: {value: "", focus() {}},
      customerEmail: {value: "", focus() {}},
      quantity: {value: "1", max: "10", focus() {}},
      shippingAddress: {value: "", focus() {}},
      email: {value: "", focus() {}},
      password: {value: "", focus() {}},
      confirmPassword: {value: "", focus() {}},
    };
    this.hidden = false;
    this.disabled = false;
    this.value = "";
    this.textContent = "";
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  setAttribute(name, value) { this.attributes[name] = value; }
  contains() { return false; }
  querySelectorAll() { return [this.submitButton, this.toggleButton].filter(Boolean); }
  querySelector() { return this.submitButton; }
  scrollIntoView() {}
  focus() {}
  reset() {
    this.elements.customerName.value = "";
    this.elements.customerEmail.value = "";
    this.elements.quantity.value = "1";
    this.elements.shippingAddress.value = "";
  }
}

test("storefront is public, converts SEK prices by visitor currency, and respects store controls", async () => {
  const ids = [
    "shop-page", "shop-catalog", "shop-products", "shop-products-status",
    "shop-currency-status",
    "shop-store-unavailable", "shop-store-message-title", "shop-store-message",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  elements.get("shop-page").hidden = true;
  elements.get("shop-catalog").hidden = true;
  elements.get("shop-store-unavailable").hidden = true;
  const document = {
    getElementById: (id) => elements.get(id),
    createElement: () => new Element(),
  };
  let productsListener;
  let settingsListener;
  let productListenerRemoved = false;
  let productSubscriptions = 0;
  const productsRef = {
    on(event, callback, errorCallback) {
      assert.equal(event, "value");
      productsListener = callback;
      assert.equal(typeof errorCallback, "function");
      productSubscriptions++;
    },
    off(event, callback) {
      assert.equal(event, "value");
      assert.equal(callback, productsListener);
      productListenerRemoved = true;
    },
  };
  const settingsRef = {
    on(event, callback, errorCallback) {
      assert.equal(event, "value");
      settingsListener = callback;
      assert.equal(typeof errorCallback, "function");
    },
  };
  const firebase = {
    database: () => ({ref: (pathname) => {
      if (pathname === "robotShop/products") return productsRef;
      if (pathname === "robotShop/storeSettings") return settingsRef;
      throw new Error(`Unexpected database path: ${pathname}`);
    }}),
  };
  const cache = new Map();
  const window = {
    localStorage: {
      getItem: (key) => cache.get(key) || null,
      setItem: (key, value) => cache.set(key, value),
    },
  };
  const fetch = async (url) => {
    if (url === "https://ipapi.co/currency/") {
      return {ok: true, text: async () => "USD"};
    }
    if (url === "https://open.er-api.com/v6/latest/SEK") {
      return {
        ok: true,
        json: async () => ({
          result: "success",
          base_code: "SEK",
          rates: {SEK: 1, EUR: 0.09, USD: 0.1},
          time_last_update_utc: "Thu, 24 Dec 2026 00:00:00 +0000",
          time_next_update_unix: Math.floor(Date.now() / 1000) + 3600,
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const currencyCode = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "shop-currency.js"), "utf8");
  vm.runInNewContext(currencyCode, {window, fetch, Intl, Date, Number, Math, Promise, Object});
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "buy-robot.js"), "utf8");
  vm.runInNewContext(code, {document, firebase, window, Intl, Number, String, Date});
  assert.equal(elements.get("shop-page").hidden, false);
  assert.equal(elements.get("shop-catalog").hidden, true);
  settingsListener({val: () => null});
  assert.equal(elements.get("shop-catalog").hidden, false);
  assert.equal(productSubscriptions, 1);
  productsListener({val: () => ({
    robot: {
      name: "Chikobot", summary: "A little robot", description: "Build and play.",
      priceCents: 12900, currency: "EUR", stock: 2, active: true,
      image: "/assets/products/front.jpg", video: "/assets/products/demo.mp4",
    },
    hidden: {
      name: "Hidden", summary: "Hidden", description: "Not listed.",
      priceCents: 1000, currency: "EUR", stock: 1, active: false,
    },
  })});
  assert.equal(
    elements.get("shop-products").children[0].children[2].children[3].children[0].textContent,
    "Loading localized price…");
  assert.match(elements.get("shop-currency-status").textContent, /Detecting your currency/);
  await new Promise((resolve) => setTimeout(resolve, 0));

  const productCards = elements.get("shop-products").children;
  assert.equal(productCards.length, 1);
  assert.equal(productCards[0].children[0].children[0].src, "/assets/products/front.jpg");
  assert.equal(productCards[0].children[1].children[1].src, "/assets/products/demo.mp4");
  const productContent = productCards[0].children[2];
  assert.equal(productContent.children[0].children[0].textContent, "Chikobot");
  assert.equal(productContent.children[1].textContent, "A little robot");
  assert.equal(productContent.children[2].children[0].textContent, "Product details");
  assert.match(productContent.children[3].children[0].textContent, /143/);
  assert.equal(productContent.children[3].children[1].textContent, "2 in stock");
  assert.equal(elements.get("shop-products-status").textContent, "1 robot listed.");
  assert.match(elements.get("shop-currency-status").textContent, /USD.*whole units/);
  settingsListener({val: () => ({catalogEnabled: true, maintenanceMode: true})});
  assert.equal(elements.get("shop-catalog").hidden, true);
  assert.equal(elements.get("shop-store-unavailable").hidden, false);
  assert.equal(elements.get("shop-store-message-title").textContent, "We’ll be right back");
  assert.match(elements.get("shop-store-message").textContent, /maintenance/);
  assert.equal(productListenerRemoved, true);
  settingsListener({val: () => ({catalogEnabled: false, maintenanceMode: false})});
  assert.equal(elements.get("shop-store-message-title").textContent, "The store is currently closed");
  settingsListener({val: () => ({catalogEnabled: true, maintenanceMode: false})});
  assert.equal(elements.get("shop-catalog").hidden, false);
  assert.equal(productSubscriptions, 2);
  settingsListener({val: () => ({catalogEnabled: true})});
  assert.equal(elements.get("shop-store-message-title").textContent, "Store settings unavailable");
  assert.equal(elements.get("shop-page").hidden, false);
  assert.equal(elements.get("shop-catalog").hidden, true);
});

test("shop admin content stays hidden without shop authorization", async () => {
  const ids = [
    "admin-access-status", "admin-workspace", "product-form",
    "product-status", "admin-products", "admin-orders", "orders-status",
    "product-form-heading", "cancel-product-edit", "inventory-search",
    "inventory-filter", "inventory-summary", "super-admin-nav-link",
    "product-image-select", "product-video-select", "product-image-preview",
    "product-video-preview", "product-media-status", "refresh-product-media",
    "store-catalog-enabled", "store-maintenance-mode", "store-settings-status",
    "store-status-badge",
    "inventory-product-count", "inventory-published-count",
    "inventory-low-count", "inventory-out-count",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  const productForm = elements.get("product-form");
  productForm.submitButton = new Element();
  productForm.elements = {
    productId: {value: ""},
    name: {value: "Media robot", focus() {}},
    summary: {value: "A robot with media"},
    description: {value: "Product details"},
    price: {value: "99.00"},
    currency: {value: "SEK"},
    stock: {value: "2"},
    reorderPoint: {value: "1"},
    active: {checked: true},
    image: elements.get("product-image-select"),
    video: elements.get("product-video-select"),
  };
  let authListener;
  let productSubscriptions = 0;
  let productsListener;
  let settingsListener;
  let settingsValue = null;
  let settingsWriteFailure = false;
  let savedProduct;
  let mediaFetchCount = 0;
  const inventoryProducts = {
    robot: {
      name: "Chikobot", summary: "Small robot", description: "Build and play.",
      priceCents: 12900, currency: "EUR", stock: 2, reorderPoint: 3,
      active: true, createdAt: 1, updatedAt: 1,
    },
    spare: {
      name: "Spare unit", summary: "Backup robot", description: "Ready to use.",
      priceCents: 9000, currency: "EUR", stock: 0, reorderPoint: 2,
      active: false, createdAt: 1, updatedAt: 1,
    },
  };
  const productsRef = {
    off() {},
    on(event, callback) { productSubscriptions++; productsListener = callback; },
    child(id) {
      return {
        set: async (record) => {
          savedProduct = record;
          inventoryProducts[id] = record;
          productsListener({val: () => inventoryProducts});
        },
        transaction: async (update) => {
          const next = update(inventoryProducts[id]);
          if (!next) return {committed: false};
          inventoryProducts[id] = next;
          productsListener({val: () => inventoryProducts});
          return {committed: true};
        },
      };
    },
    push() {
      return {set: async (record) => { savedProduct = record; }};
    },
  };
  const ordersRef = {off() {}, on() {}};
  const storeSettingsRef = {
    off() {},
    on(event, callback) { assert.equal(event, "value"); settingsListener = callback; },
    transaction: async (update) => {
      if (settingsWriteFailure) {
        settingsWriteFailure = false;
        throw new Error("offline");
      }
      const next = update(settingsValue);
      if (!next) return {committed: false};
      settingsValue = next;
      settingsListener({val: () => settingsValue});
      return {committed: true, snapshot: {val: () => settingsValue}};
    },
  };
  const userAccounts = {
    buyer: {},
    admin: {shopAdmin: true},
    super: {superUser: true},
  };
  const database = {
    ref(pathname) {
      if (pathname === "robotShop/products") return productsRef;
      if (pathname === "robotShop/orders") return ordersRef;
      if (pathname === "robotShop/storeSettings") return storeSettingsRef;
      if (pathname.startsWith("users/"))
        return {once: async () => ({val: () => userAccounts[pathname.slice(6)] || {}})};
      throw new Error(`Unexpected database path: ${pathname}`);
    },
  };
  const firebase = {
    auth: () => ({onAuthStateChanged: (callback) => { authListener = callback; }}),
    database: () => database,
  };
  firebase.database.ServerValue = {TIMESTAMP: 123};
  const cache = new Map();
  const window = {
    localStorage: {
      getItem: (key) => cache.get(key) || null,
      setItem: (key, value) => cache.set(key, value),
    },
  };
  const fetch = async (url) => {
    if (url === "/assets/products/media-index.json") {
      mediaFetchCount++;
      return {
        ok: true,
        json: async () => ({
          images: [
            {name: "front.jpg", url: "/assets/products/front.jpg"},
            ...(mediaFetchCount > 1
              ? [{name: "side.jpg", url: "/assets/products/side.jpg"}] : []),
          ],
          videos: [{name: "demo.mp4", url: "/assets/products/demo.mp4"}],
        }),
      };
    }
    if (url === "https://open.er-api.com/v6/latest/SEK") {
      return {
        ok: true,
        json: async () => ({
          result: "success",
          base_code: "SEK",
          rates: {SEK: 1, EUR: 0.09, USD: 0.1},
          time_last_update_utc: "Thu, 24 Dec 2026 00:00:00 +0000",
          time_next_update_unix: Math.floor(Date.now() / 1000) + 3600,
        }),
      };
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  const document = {
    getElementById: (id) => elements.get(id),
    createElement: () => new Element(),
    querySelectorAll: () => [],
  };
  const currencyCode = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "shop-currency.js"), "utf8");
  vm.runInNewContext(currencyCode, {window, fetch, Intl, Date, Number, Math, Promise, Object});
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "shop-admin.js"), "utf8");
  vm.runInNewContext(code, {
    document, firebase, window, Intl, Number, Date, fetch,
    setInterval: () => 1, clearInterval() {},
  });

  await authListener({
    uid: "buyer",
    email: "buyer@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  assert.match(elements.get("admin-access-status").textContent, /Shop-admin access is required/);
  assert.equal(elements.get("admin-workspace").hidden, true);
  assert.equal(productSubscriptions, 0);

  await authListener({
    uid: "admin",
    email: "owner@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  assert.match(elements.get("admin-access-status").textContent, /Signed in as owner@example\.test/);
  assert.equal(elements.get("admin-workspace").hidden, false);
  assert.equal(elements.get("super-admin-nav-link").hidden, true);
  assert.equal(productSubscriptions, 1);
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(elements.get("product-image-select").children[1].value,
    "/assets/products/front.jpg");
  assert.equal(elements.get("product-video-select").children[1].value,
    "/assets/products/demo.mp4");
  assert.match(elements.get("product-media-status").textContent, /1 image and 1 video available/);
  assert.equal(elements.get("refresh-product-media").disabled, false);
  await elements.get("refresh-product-media").handlers.click();
  assert.equal(mediaFetchCount, 2);
  assert.equal(elements.get("product-image-select").children[2].value,
    "/assets/products/side.jpg");
  elements.get("product-image-select").value = "/assets/products/front.jpg";
  elements.get("product-video-select").value = "/assets/products/demo.mp4";
  elements.get("product-image-select").handlers.change();
  elements.get("product-video-select").handlers.change();
  assert.equal(elements.get("product-image-preview").src, "/assets/products/front.jpg");
  assert.equal(elements.get("product-video-preview").src, "/assets/products/demo.mp4");
  settingsListener({val: () => null});
  assert.equal(elements.get("store-catalog-enabled").checked, true);
  assert.equal(elements.get("store-catalog-enabled").disabled, false);
  assert.equal(elements.get("store-status-badge").textContent, "Store open");
  elements.get("store-catalog-enabled").checked = false;
  await elements.get("store-catalog-enabled").handlers.change();
  assert.equal(settingsValue.catalogEnabled, false);
  assert.equal(settingsValue.maintenanceMode, false);
  assert.match(elements.get("store-settings-status").textContent, /Store settings saved/);
  elements.get("store-maintenance-mode").checked = true;
  await elements.get("store-maintenance-mode").handlers.change();
  assert.equal(settingsValue.catalogEnabled, false);
  assert.equal(settingsValue.maintenanceMode, true);
  assert.equal(elements.get("store-status-badge").textContent, "Maintenance mode");
  elements.get("store-maintenance-mode").checked = false;
  settingsWriteFailure = true;
  await elements.get("store-maintenance-mode").handlers.change();
  assert.match(elements.get("store-settings-status").textContent, /Unable to save.*offline/);
  assert.equal(elements.get("store-maintenance-mode").checked, true);
  productsListener({val: () => inventoryProducts});
  assert.equal(elements.get("inventory-product-count").textContent, "2");
  assert.equal(elements.get("inventory-low-count").textContent, "1");
  assert.equal(elements.get("inventory-out-count").textContent, "1");
  elements.get("inventory-search").value = "chiko";
  elements.get("inventory-search").handlers.input();
  assert.equal(elements.get("admin-products").children.length, 1);
  elements.get("inventory-search").value = "";
  elements.get("inventory-filter").value = "low";
  elements.get("inventory-filter").handlers.change();
  const stockButtons = elements.get("admin-products").children[0].children[3].children;
  await stockButtons[1].handlers.click();
  assert.equal(inventoryProducts.robot.stock, 3);
  assert.equal(inventoryProducts.robot.reorderPoint, 3);
  stockButtons[0].children[0].value = "4";
  await stockButtons[2].handlers.click();
  assert.equal(inventoryProducts.robot.stock, 3);
  await elements.get("admin-products").children[0].children[4].handlers.click();
  assert.equal(productForm.elements.price.value, "1433.33");
  assert.equal(productForm.elements.currency.value, "SEK");
  assert.match(elements.get("product-status").textContent, /Converted the legacy EUR price/);
  await productForm.handlers.submit({preventDefault() {}});
  assert.equal(savedProduct.priceCents, 143333);
  assert.equal(savedProduct.currency, "SEK");
  productForm.elements.name.value = "Media robot";
  productForm.elements.summary.value = "A robot with media";
  productForm.elements.description.value = "Product details";
  productForm.elements.price.value = "99.00";
  elements.get("product-image-select").value = "/assets/products/front.jpg";
  elements.get("product-video-select").value = "/assets/products/demo.mp4";
  await productForm.handlers.submit({preventDefault() {}});
  assert.equal(savedProduct.image, "/assets/products/front.jpg");
  assert.equal(savedProduct.video, "/assets/products/demo.mp4");
  assert.equal(savedProduct.currency, "SEK");
  await authListener({
    uid: "super", email: "super@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  assert.equal(elements.get("super-admin-nav-link").hidden, false);
});

test("super-user portal lists presence and lets super-users manage other accounts", async () => {
  const ids = [
    "super-access-status", "super-workspace", "users-status", "robots-status",
    "super-users-list", "super-robots-list", "user-search", "user-filter",
    "robot-search", "robot-filter", "user-count", "online-user-count",
    "superuser-count", "online-robot-count",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  let authListener;
  let usersListener;
  let robotsListener;
  let changedRole;
  const usersRef = {
    off() {},
    on(event, callback) { usersListener = callback; },
    child(pathname) {
      return {set: async (value) => { changedRole = {pathname, value}; }};
    },
  };
  const robotsRef = {
    off() {},
    on(event, callback) { robotsListener = callback; },
  };
  const database = {
    ref(pathname) {
      if (pathname === "users") return usersRef;
      if (pathname === "robots") return robotsRef;
      if (pathname === "users/root/superUser")
        return {once: async () => ({val: () => true})};
      throw new Error(`Unexpected database path: ${pathname}`);
    },
  };
  const firebase = {
    auth: () => ({onAuthStateChanged: (callback) => { authListener = callback; }}),
    database: () => database,
  };
  const document = {
    getElementById: (id) => elements.get(id),
    createElement: () => new Element(),
    createTextNode: (text) => {
      const node = new Element();
      node.textContent = text;
      return node;
    },
  };
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "super-admin.js"), "utf8");
  vm.runInNewContext(code, {
    document, firebase, Number, String, Date, Set, Object, Array,
    setInterval: () => 1, clearInterval() {},
  });
  await authListener({uid: "root", email: "root@example.test"});
  assert.equal(elements.get("super-workspace").hidden, false);
  usersListener({val: () => ({
    root: {superUser: true, directory: {email: "root@example.test"}},
    member: {
      directory: {email: "member@example.test"},
      webPresence: {connection: Date.now()},
      robotIds: {robot1: true},
    },
  })});
  robotsListener({val: () => ({
    robot1: {ownerUid: "member", state: {robotName: "Chikobot", lastSeen: Date.now()}},
  })});
  assert.equal(elements.get("online-user-count").textContent, "1");
  assert.equal(elements.get("online-robot-count").textContent, "1");
  const memberCard = elements.get("super-users-list").children.find((card) =>
    card.children[0].children[0].textContent === "member@example.test");
  assert.match(memberCard.children[2].textContent, /Chikobot/);
  assert.match(
    elements.get("super-robots-list").children[0].children[0].children[1].textContent,
    /Online/);
  const shopAccess = memberCard.children[3].children[0].children[0];
  shopAccess.checked = true;
  await shopAccess.handlers.change();
  assert.deepEqual(changedRole, {pathname: "member/shopAdmin", value: true});
});

test("landing account menu reveals portals only for authorized roles", async () => {
  const ids = [
    "chiko-account-actions", "chiko-user-menu-button", "chiko-user-menu",
    "chiko-user-menu-name", "chiko-user-avatar", "chiko-portal-status",
    "chiko-shop-admin-link", "chiko-superuser-link", "chiko-sign-out",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  const accounts = {
    root: {superUser: true},
    shopAdmin: {shopAdmin: true},
    regular: {},
  };
  let authListener;
  const auth = {
    onAuthStateChanged: (callback) => { authListener = callback; },
    signOut: async () => {},
  };
  const firebase = {
    auth: () => auth,
    database: () => ({
      ref: (pathname) => ({
        once: async () => ({
          val: () => accounts[pathname.slice("users/".length)],
        }),
      }),
    }),
  };
  const document = {
    getElementById: (id) => elements.get(id),
    querySelector: () => null,
    addEventListener() {},
    body: {classList: {toggle() {}}},
  };
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "site-account-menu.js"), "utf8");
  vm.runInNewContext(code, {document, firebase, window: {}});

  const signIn = (uid) => authListener({
    uid, email: `${uid}@example.test`,
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  await signIn("root");
  assert.equal(elements.get("chiko-account-actions").hidden, false);
  assert.equal(elements.get("chiko-shop-admin-link").hidden, false);
  assert.equal(elements.get("chiko-superuser-link").hidden, false);
  await signIn("shopAdmin");
  assert.equal(elements.get("chiko-shop-admin-link").hidden, false);
  assert.equal(elements.get("chiko-superuser-link").hidden, true);
  await signIn("regular");
  assert.equal(elements.get("chiko-shop-admin-link").hidden, true);
  assert.equal(elements.get("chiko-superuser-link").hidden, true);
});

test("shop pages remove standalone account and order flows", () => {
  const root = path.join(__dirname, "..", "WebServer", "public");
  const buyPage = fs.readFileSync(path.join(root, "buy-robot.html"), "utf8");
  const adminPage = fs.readFileSync(path.join(root, "shop-admin.html"), "utf8");
  const superAdminPage = fs.readFileSync(path.join(root, "super-admin.html"), "utf8");
  const storePage = fs.readFileSync(path.join(root, "store.html"), "utf8");
  const adminScript = fs.readFileSync(path.join(root, "shop-admin.js"), "utf8");
  const accountMenuScript = fs.readFileSync(path.join(root, "site-account-menu.js"), "utf8");
  const statusLibrary = fs.readFileSync(path.join(root, "site-status.js"), "utf8");
  const landingPage = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const cloudScript = fs.readFileSync(path.join(root, "cloud.js"), "utf8");
  assert.match(buyPage, /Just browsing for now\.<\/strong> This catalog does not take orders or payments yet\./);
  assert.match(adminPage, /Adjust stock here as needed/);
  assert.match(adminPage, /Low-stock alert at/);
  assert.doesNotMatch(buyPage, /shop-intro|shop-account|shop-auth|shop-order-form|order-panel|Request this robot/);
  assert.doesNotMatch(adminPage, /admin-intro|shop-account|shop-auth-form/);
  assert.doesNotMatch(superAdminPage, /super-intro|shop-account|shop-auth-form/);
  assert.doesNotMatch(buyPage, /cloud\.js/);
  assert.doesNotMatch(adminPage, /cloud\.js/);
  assert.doesNotMatch(buyPage + adminPage + superAdminPage, /shop-auth\.js/);
  assert.match(cloudScript, /id="chiko-shop-admin-link" href="\/shop-admin\.html"/);
  assert.match(cloudScript, /id="chiko-superuser-link" href="\/super-admin\.html"/);
  assert.match(adminPage, /class="chiko-nav" aria-label="Portal navigation"/);
  assert.match(adminPage, /class="chiko-dashboard-strip"/);
  assert.doesNotMatch(adminPage, /portal-nav-wrap|portal-context-nav/);
  assert.match(adminPage, /id="chiko-status-message" class="chiko-status-message"/);
  assert.match(adminPage, /id="super-admin-nav-link" href="\/super-admin\.html"[^>]*hidden/);
  for (const page of [buyPage, adminPage, superAdminPage, storePage]) {
    assert.match(page, /class="chiko-page(?: [^"]*)?"/);
    assert.match(page, /class="chiko-page-hero/);
  }
  assert.match(adminPage, /class="chiko-panel"/);
  assert.match(superAdminPage, /class="chiko-panel super-panel"/);
  assert.match(storePage, /class="store-panel chiko-panel"/);
  assert.match(superAdminPage, /class="chiko-nav" aria-label="Portal navigation"/);
  assert.match(superAdminPage, /class="chiko-dashboard-strip"/);
  assert.doesNotMatch(superAdminPage, /portal-nav-wrap|portal-context-nav/);
  assert.match(superAdminPage, /id="chiko-status-message" class="chiko-status-message"/);
  assert.match(adminPage, /name="reorderPoint"/);
  assert.match(adminPage, /id="product-image-select" name="image"/);
  assert.match(adminPage, /id="product-video-select" name="video"/);
  assert.match(adminScript, /assets\/products\/media-index\.json/);
  assert.match(adminPage, /id="store-catalog-enabled" type="checkbox"/);
  assert.match(adminPage, /id="store-maintenance-mode" type="checkbox"/);
  assert.match(adminScript, /robotShop\/storeSettings/);
  assert.match(adminScript, /storeSettingsRef\.transaction/);
  assert.match(buyPage, /id="shop-store-unavailable"/);
  assert.match(adminScript, /transaction\(\(current\)/);
  assert.doesNotMatch(adminScript, /superuser-users|superuser-robots/);
  assert.match(landingPage, /class="chiko-account-actions"/);
  const landingStatusIndex = landingPage.indexOf('<script src="/site-status.js"></script>');
  const landingAccountIndex = landingPage.indexOf('<script src="/site-account-menu.js"></script>');
  assert.ok(landingStatusIndex >= 0 && landingAccountIndex > landingStatusIndex);
  assert.match(accountMenuScript, /account\.superUser === true/);
  assert.match(landingPage, /href="\/shop-admin\.html" role="menuitem" hidden/);
  assert.match(landingPage, /href="\/super-admin\.html" role="menuitem" hidden/);
  assert.match(landingPage, /href="\/buy-robot">Buy a robot<\/a>/);
  assert.match(landingPage, /class="chiko-account-heading"/);
  assert.match(landingPage, /class="chiko-brand-title"/);
  for (const page of [buyPage, adminPage, superAdminPage]) {
    assert.match(page, /class="chiko-account-heading"/);
    assert.match(page, /class="chiko-account-actions" hidden/);
    assert.match(page,
      /class="chiko-dashboard-strip">\s*<div class="chiko-dashboard-content">\s*<nav class="chiko-nav"/);
    assert.doesNotMatch(page, /portal-nav-wrap|portal-context-nav/);
    assert.match(page, /id="chiko-status-message" class="chiko-status-message"/);
    const navigationIndex = page.indexOf('<script src="/site-navigation.js"></script>');
    const layoutIndex = page.indexOf('<script src="/site-layout.js"></script>');
    const statusIndex = page.indexOf('<script src="/site-status.js"></script>');
    const accountIndex = page.indexOf('<script src="/site-account-menu.js"></script>');
    assert.ok(navigationIndex >= 0 && layoutIndex > navigationIndex &&
      statusIndex > layoutIndex && accountIndex > statusIndex);
  }
  assert.match(buyPage,
    /<header class="chiko-account-heading">[\s\S]*id="shop-products-status"[\s\S]*<\/header>/);
  assert.match(adminPage,
    /<header class="chiko-account-heading">[\s\S]*id="admin-access-status"[\s\S]*<\/header>/);
  assert.match(superAdminPage,
    /<header class="chiko-account-heading">[\s\S]*id="super-access-status"[\s\S]*<\/header>/);
  assert.match(landingPage, /class="chiko-dashboard-strip chiko-site-nav-strip"/);
  assert.match(statusLibrary, /chiko-status-pulse/);
  assert.match(adminScript, /claims\.shopAdmin === true/);
});
