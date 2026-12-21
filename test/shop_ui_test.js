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
    this.textContent = "";
  }
  append(...children) { this.children.push(...children); }
  appendChild(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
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

test("buy page renders available products and sends an unpaid order request", async () => {
  const ids = [
    "shop-products", "shop-products-status", "order-panel", "shop-order-form",
    "shop-order-status", "selected-product", "shop-account", "shop-auth-form",
    "shop-auth-status", "shop-admin-link",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  const orderForm = elements.get("shop-order-form");
  orderForm.submitButton = new Element();
  const document = {
    getElementById: (id) => elements.get(id),
    createElement: () => new Element(),
  };
  let productsListener;
  let authListener;
  let savedOrder;
  const fetchRef = {
    on(event, callback) {
      assert.equal(event, "value");
      productsListener = callback;
    },
  };
  const database = {
    ref(pathname) {
      if (pathname === "robotShop/products") return fetchRef;
      if (pathname === "users/buyer/profile/screenName")
        return {once: async () => ({val: () => "Ada"})};
      if (pathname === "robotShop/orders/buyer") {
        return {push: () => ({set: async (value) => { savedOrder = value; }})};
      }
      throw new Error(`Unexpected database path: ${pathname}`);
    },
  };
  const firebase = {
    auth: () => ({onAuthStateChanged: (callback) => { authListener = callback; }}),
    database: Object.assign(() => database, {ServerValue: {TIMESTAMP: 1234}}),
  };
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "buy-robot.js"), "utf8");
  vm.runInNewContext(code, {document, firebase, Intl, Number, String, Date});
  authListener({
    uid: "buyer", email: "buyer@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  productsListener({val: () => ({
    robot: {
      name: "Chikobot", summary: "A little robot", description: "Build and play.",
      priceCents: 12900, currency: "EUR", stock: 2, active: true,
    },
    hidden: {
      name: "Hidden", summary: "Hidden", description: "Not listed.",
      priceCents: 1000, currency: "EUR", stock: 1, active: false,
    },
  })});
  await new Promise((resolve) => setImmediate(resolve));

  const productCards = elements.get("shop-products").children;
  assert.equal(productCards.length, 1);
  assert.equal(productCards[0].children[0].textContent, "Chikobot");
  assert.equal(productCards[0].children[1].textContent, "A little robot");
  productCards[0].children[5].handlers.click();
  assert.equal(elements.get("order-panel").hidden, false);
  assert.equal(orderForm.elements.customerEmail.value, "buyer@example.test");
  assert.equal(orderForm.elements.customerName.value, "Ada");
  assert.equal(elements.get("shop-admin-link").hidden, true);
  orderForm.elements.customerName.value = "Ada Maker";
  orderForm.elements.shippingAddress.value = "1 Robot Lane";
  await orderForm.handlers.submit({preventDefault() {}});

  assert.equal(savedOrder.productId, "robot");
  assert.equal(savedOrder.currency, "EUR");
  assert.equal(savedOrder.quantity, 1);
  assert.equal(savedOrder.totalCents, 12900);
  assert.equal(savedOrder.status, "new");
  assert.equal(savedOrder.paymentStatus, "unpaid");
  assert.equal(elements.get("shop-order-status").dataset.state, "success");

  authListener({
    uid: "buyer", email: "buyer@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: true}}),
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(elements.get("shop-admin-link").hidden, false);
  authListener(null);
  assert.equal(elements.get("shop-admin-link").hidden, true);
});

test("shop admin content remains hidden unless the signed-in user has the owner claim", async () => {
  const ids = [
    "admin-access-status", "admin-intro", "admin-workspace", "product-form",
    "product-status", "admin-products", "admin-orders", "orders-status",
    "product-form-heading", "cancel-product-edit",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  const productForm = elements.get("product-form");
  productForm.submitButton = new Element();
  let authListener;
  let productSubscriptions = 0;
  const productsRef = {
    off() {},
    on() { productSubscriptions++; },
    child() { return this; },
    push() { return this; },
  };
  const ordersRef = {off() {}, on() {}};
  const database = {
    ref(pathname) {
      if (pathname === "robotShop/products") return productsRef;
      if (pathname === "robotShop/orders") return ordersRef;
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
    querySelectorAll: () => [],
  };
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "shop-admin.js"), "utf8");
  vm.runInNewContext(code, {document, firebase, Intl, Number, Date});

  await authListener({
    email: "buyer@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: false}}),
  });
  assert.equal(elements.get("admin-intro").hidden, true);
  assert.equal(elements.get("admin-workspace").hidden, true);
  assert.equal(productSubscriptions, 0);

  await authListener({
    email: "owner@example.test",
    getIdTokenResult: async () => ({claims: {shopAdmin: true}}),
  });
  assert.equal(elements.get("admin-intro").hidden, false);
  assert.equal(elements.get("admin-workspace").hidden, false);
  assert.equal(productSubscriptions, 1);
});

test("standalone shop auth supports sign-in and account creation without the dashboard shell", async () => {
  const ids = [
    "shop-auth-form", "shop-signed-in", "shop-account-name", "shop-auth-status",
    "shop-confirm-label", "shop-auth-submit", "shop-auth-toggle", "shop-sign-out",
  ];
  const elements = new Map(ids.map((id) => [id, new Element()]));
  const form = elements.get("shop-auth-form");
  form.elements.email.value = "buyer@example.test";
  form.elements.password.value = "secret1";
  form.elements.confirmPassword.value = "secret1";
  form.submitButton = elements.get("shop-auth-submit");
  form.toggleButton = elements.get("shop-auth-toggle");
  let createdAccount;
  const auth = {
    createUserWithEmailAndPassword: async (email, password) => {
      createdAccount = {email, password};
    },
    signInWithEmailAndPassword: async () => {},
    signOut: async () => {},
    onAuthStateChanged: () => {},
  };
  const firebase = {auth: () => auth};
  const document = {getElementById: (id) => elements.get(id)};
  const code = fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "public", "shop-auth.js"), "utf8");
  vm.runInNewContext(code, {document, firebase, Array});

  form.toggleButton.handlers.click();
  assert.equal(elements.get("shop-confirm-label").hidden, false);
  form.elements.confirmPassword.value = "secret1";
  await form.handlers.submit({preventDefault() {}});
  assert.deepEqual(createdAccount, {
    email: "buyer@example.test", password: "secret1",
  });
});

test("shop pages call out order-request and payment limitations", () => {
  const root = path.join(__dirname, "..", "WebServer", "public");
  const buyPage = fs.readFileSync(path.join(root, "buy-robot.html"), "utf8");
  const adminPage = fs.readFileSync(path.join(root, "shop-admin.html"), "utf8");
  const adminScript = fs.readFileSync(path.join(root, "shop-admin.js"), "utf8");
  const authScript = fs.readFileSync(path.join(root, "shop-auth.js"), "utf8");
  const landingPage = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const cloudScript = fs.readFileSync(path.join(root, "cloud.js"), "utf8");
  assert.match(buyPage, /No money is collected/);
  assert.match(adminPage, /Stripe Checkout/);
  assert.match(adminPage, /PayPal Checkout/);
  assert.match(adminPage, /Low-stock alerts/);
  assert.match(buyPage, /id="shop-admin-link" href="\/shop-admin" hidden/);
  assert.match(adminPage, /id="admin-intro"[^>]*hidden/);
  assert.doesNotMatch(buyPage, /cloud\.js/);
  assert.doesNotMatch(adminPage, /cloud\.js/);
  assert.doesNotMatch(cloudScript, /href="\/shop-admin"|href="\/buy-robot"/);
  assert.match(landingPage, /href="\/buy-robot">Buy a robot<\/a>/);
  assert.match(adminScript, /claims\.shopAdmin === true/);
  assert.match(authScript, /createUserWithEmailAndPassword/);
});
