const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || "demo-chikobot";
const project = "demo-chikobot";

test("shop permissions and super-user directory are protected by database rules", () => {
  const rules = JSON.parse(fs.readFileSync(
    path.join(__dirname, "..", "WebServer", "database.rules.json"), "utf8")).rules;
  const userRules = rules.users;
  const shopAdminRule = rules.robotShop.products["$productId"][".write"];
  assert.match(userRules[".read"], /superUser/);
  assert.match(userRules["$uid"].superUser[".write"], /superUser/);
  assert.match(userRules["$uid"].shopAdmin[".write"], /superUser/);
  assert.match(shopAdminRule, /shopAdmin/);
  assert.match(shopAdminRule, /superUser/);
  assert.equal(rules.robotShop.storeSettings[".read"], true);
  assert.match(rules.robotShop.storeSettings[".write"], /shopAdmin/);
  assert.match(rules.robotShop.storeSettings[".validate"], /catalogEnabled/);
  assert.match(rules.robotShop.storeSettings[".validate"], /maintenanceMode/);
  assert.equal(rules.robotShop.storeSettings.$other[".validate"], "false");
  assert.match(rules.robotShop.products[".read"], /catalogEnabled/);
  assert.match(rules.robotShop.products[".read"], /maintenanceMode/);
  assert.match(rules.robots[".read"], /superUser/);
});

function token(uid, email, shopOwner = false) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid,
    user_id: uid, iat: now, exp: now + 3600, email,
    firebase: {sign_in_provider: "password"},
  };
  if (shopOwner) payload.shopAdmin = true;
  return `${encode({alg: "none", typ: "JWT"})}.${encode(payload)}.`;
}

async function request(path, auth, method = "GET", data) {
  const response = await fetch(`http://${host}/${path}.json?ns=${namespace}` +
    (auth && auth !== "owner" ? `&auth=${auth}` : ""), {
    method,
    headers: {
      "Content-Type": "application/json",
      ...(auth === "owner" ? {Authorization: "Bearer owner"} : {}),
    },
    ...(data === undefined ? {} : {body: JSON.stringify(data)}),
  });
  return response.status;
}

test("shop rules protect inventory and customer order details", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const owner = token("shopowner", "owner@example.test", true);
  const buyer = token("shopbuyer", "buyer@example.test");
  const other = token("otherbuyer", "other@example.test");
  const product = {
    name: "Chikobot", summary: "A little robot", description: "Build and play.",
    priceCents: 12900, currency: "EUR", stock: 1, reorderPoint: 3, active: true,
    image: "/assets/products/front.jpg", video: "/assets/products/demo.mp4",
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  assert.equal(await request("robotShop/products/robot", owner, "PUT", product), 200);
  const legacyProduct = {...product};
  delete legacyProduct.reorderPoint;
  assert.equal(await request("robotShop/products/legacy", owner, "PUT", legacyProduct), 200);
  assert.equal(await request("robotShop/products/invalid", owner, "PUT",
    {...product, reorderPoint: 10000}), 401);
  assert.equal(await request("robotShop/products/invalid-media", owner, "PUT",
    {...product, image: 12}), 401);
  assert.equal(await request("robotShop/products/sek-product", owner, "PUT",
    {...product, currency: "SEK"}), 200);
  assert.equal(await request("robotShop/products/invalid-currency", owner, "PUT",
    {...product, currency: "CAD"}), 401);
  assert.equal(await request("robotShop/products", null), 200);
  assert.equal(await request("robotShop/products", buyer), 200);
  assert.equal(await request("robotShop/storeSettings", null), 200);
  assert.equal(await request("robotShop/storeSettings", buyer), 200);
  assert.equal(await request("robotShop/storeSettings", buyer, "PUT",
    {catalogEnabled: false, maintenanceMode: false}), 401);
  assert.equal(await request("robotShop/storeSettings", owner, "PUT",
    {catalogEnabled: true, maintenanceMode: false, unexpected: true}), 401);
  assert.equal(await request("robotShop/products/robot", buyer, "PUT",
    {...product, stock: 100}), 401);

  const order = {
    customerName: "Buyer", customerEmail: "buyer@example.test",
    shippingAddress: "1 Robot Lane", productId: "robot", productName: "Chikobot",
    currency: "EUR", quantity: 1, unitPriceCents: 12900, totalCents: 12900,
    status: "new", paymentStatus: "unpaid", createdAt: Date.now(),
  };
  assert.equal(await request("robotShop/orders/shopbuyer/order1", buyer, "PUT", order), 200);
  assert.equal(await request("robotShop/orders/shopbuyer/sek-order", buyer, "PUT", {
    ...order, productId: "sek-product", currency: "SEK",
  }), 200);
  assert.equal(await request("robotShop/orders/shopbuyer/order2", buyer, "PUT",
    {...order, quantity: 2, totalCents: 25800}), 401);
  assert.equal(await request("robotShop/orders/shopbuyer/order3", buyer, "PUT",
    {...order, unitPriceCents: 1, totalCents: 1}), 401);
  assert.equal(await request("robotShop/orders/shopbuyer/order4", buyer, "PUT",
    {...order, currency: "USD"}), 401);
  assert.equal(await request("robotShop/orders/shopbuyer/order1/status", buyer, "PUT", "paid"), 401);
  assert.equal(await request("robotShop/orders/shopbuyer/order1", buyer), 200);
  assert.equal(await request("robotShop/orders/shopbuyer/order1", other), 401);
  assert.equal(await request("robotShop/orders", owner), 200);
  assert.equal(await request("robotShop/orders/shopbuyer/order1/status", owner, "PUT", "processing"), 200);

  assert.equal(await request("robotShop/storeSettings", owner, "PUT",
    {catalogEnabled: false, maintenanceMode: false}), 200);
  assert.equal(await request("robotShop/products", null), 401);
  assert.equal(await request("robotShop/products", buyer), 401);
  assert.equal(await request("robotShop/products", owner), 200);
  assert.equal(await request("robotShop/orders/shopbuyer/order5", buyer, "PUT",
    {...order, createdAt: Date.now()}), 401);
  assert.equal(await request("robotShop/storeSettings", owner, "PUT",
    {catalogEnabled: true, maintenanceMode: true}), 200);
  assert.equal(await request("robotShop/products", null), 401);
  assert.equal(await request("robotShop/products", buyer), 401);
  assert.equal(await request("robotShop/orders/shopbuyer/order6", buyer, "PUT",
    {...order, createdAt: Date.now()}), 401);
  assert.equal(await request("robotShop/storeSettings", owner, "PUT",
    {catalogEnabled: true, maintenanceMode: false}), 200);
  assert.equal(await request("robotShop/products", null), 200);
  assert.equal(await request("robotShop/products", buyer), 200);
});

test("super-users can manage shop roles and inspect the user and robot directory", {
  skip: !host,
}, async () => {
  await loadDatabaseRules(host, namespace);
  const rootUser = token("rootuser", "root@example.test");
  const shopUser = token("shopuser", "shop@example.test");
  const regularUser = token("regularuser", "regular@example.test");
  const product = {
    name: "Chikobot", summary: "A little robot", description: "Build and play.",
    priceCents: 12900, currency: "EUR", stock: 1, reorderPoint: 3, active: true,
    createdAt: Date.now(), updatedAt: Date.now(),
  };

  assert.equal(await request("users/rootuser/superUser", "owner", "PUT", true), 200);
  assert.equal(await request("users/shopuser/shopAdmin", rootUser, "PUT", true), 200);
  assert.equal(await request("robotShop/products/robot", shopUser, "PUT", product), 200);
  assert.equal(await request("users", rootUser), 200);
  assert.equal(await request("robots", rootUser), 200);
  assert.equal(await request("users", regularUser), 401);
  assert.equal(await request("robots", regularUser), 401);
  assert.equal(await request("users/otheruser/shopAdmin", regularUser, "PUT", true), 401);
  assert.equal(await request("users/regularuser/superUser", regularUser, "PUT", true), 401);
  assert.equal(await request("users/rootuser/superUser", rootUser, "PUT", false), 401);
});
