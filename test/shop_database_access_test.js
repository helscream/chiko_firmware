const assert = require("node:assert/strict");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || "demo-chikobot";
const project = "demo-chikobot";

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
    (auth ? `&auth=${auth}` : ""), {
    method, headers: {"Content-Type": "application/json"},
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
    priceCents: 12900, currency: "EUR", stock: 1, active: true,
    createdAt: Date.now(), updatedAt: Date.now(),
  };
  assert.equal(await request("robotShop/products/robot", owner, "PUT", product), 200);
  assert.equal(await request("robotShop/products", null), 200);
  assert.equal(await request("robotShop/products/robot", buyer, "PUT",
    {...product, stock: 100}), 401);

  const order = {
    customerName: "Buyer", customerEmail: "buyer@example.test",
    shippingAddress: "1 Robot Lane", productId: "robot", productName: "Chikobot",
    currency: "EUR", quantity: 1, unitPriceCents: 12900, totalCents: 12900,
    status: "new", paymentStatus: "unpaid", createdAt: Date.now(),
  };
  assert.equal(await request("robotShop/orders/shopbuyer/order1", buyer, "PUT", order), 200);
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
});
