const assert = require("node:assert/strict");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const databaseHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || "demo-chikobot";
const project = "demo-chikobot";

test("verified accounts link invitations and lose access on revocation", {
  skip: !authHost || !databaseHost,
}, async () => {
  if (![authHost, databaseHost].every((host) => /^(127\.0\.0\.1|localhost):\d+$/.test(host)))
    throw new Error("Tests require local emulators.");
  await loadDatabaseRules(databaseHost, namespace);
  const suffix = Date.now().toString(36);
  const password = "local-test-password";
  async function identity(method, body) {
    const response = await fetch(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:${method}?key=fake-api-key`, {
      method: "POST", headers: {"Content-Type": "application/json"}, body: JSON.stringify(body),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    return result;
  }
  async function account(name) {
    const email = `${name}-${suffix}@example.test`;
    const signup = await identity("signUp", {email, password, returnSecureToken: true});
    return {email, uid: signup.localId, token: signup.idToken};
  }
  async function verify(account) {
    await identity("sendOobCode", {requestType: "VERIFY_EMAIL", idToken: account.token});
    const response = await fetch(`http://${authHost}/emulator/v1/projects/${project}/oobCodes`);
    const {oobCodes} = await response.json();
    const code = oobCodes.findLast((entry) => entry.email === account.email && entry.requestType === "VERIFY_EMAIL");
    assert.ok(code);
    await identity("update", {oobCode: code.oobCode});
    account.token = (await identity("signInWithPassword", {
      email: account.email, password, returnSecureToken: true,
    })).idToken;
  }
  async function db(path, auth, method = "GET", data) {
    const response = await fetch(`http://${databaseHost}/${path}.json?ns=${namespace}` +
      (auth ? `&auth=${auth}` : ""), {
      method, headers: {"Content-Type": "application/json"},
      ...(data === undefined ? {} : {body: JSON.stringify(data)}),
    });
    return {status: response.status, body: await response.json()};
  }
  const owner = await account("owner");
  const member = await account("member");
  const googleEmail = `google-${suffix}@example.test`;
  const google = await identity("signInWithIdp", {
    postBody: new URLSearchParams({providerId: "google.com",
      id_token: JSON.stringify({sub: `google-${suffix}`, email: googleEmail, email_verified: true})}).toString(),
    requestUri: "http://localhost", returnSecureToken: true,
  });
  const robot = `authflowrobot${suffix}0123456789`;
  const seed = await fetch(`http://${databaseHost}/robots/${robot}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({ownerUid: owner.uid, deviceUid: robot,
      state: {collectionsVersion: 1}, config: {collectionsVersion: 1}}),
  });
  assert.equal(seed.status, 200);
  const key = Buffer.from(member.email).toString("base64url");
  assert.equal((await db(`robots/${robot}/invitations/${key}`, owner.token, "PUT",
    {email: member.email, role: "member"})).status, 200);
  assert.equal((await db(`users/${member.uid}/robotIds/${robot}`, member.token, "PUT", key)).status, 401);
  await verify(member);
  assert.equal((await db(`users/${member.uid}/robotIds/${robot}`, member.token, "PUT", key)).status, 200);
  assert.equal((await db(`robots/${robot}/config`, member.token)).status, 200);
  assert.equal((await db(`robots/${robot}/config/actions/0`, member.token, "PUT",
    {name: "Mine", gestureFace: -1, createdBy: member.uid})).status, 200);
  const googleKey = Buffer.from(googleEmail).toString("base64url");
  assert.equal((await db(`robots/${robot}/invitations/${googleKey}`, owner.token, "PUT",
    {email: googleEmail, role: "member"})).status, 200);
  assert.equal((await db(`users/${google.localId}/robotIds/${robot}`, google.idToken, "PUT", googleKey)).status, 200);
  assert.equal((await db(`robots/${robot}/config`, google.idToken)).status, 200);
  assert.equal((await db(`robots/${robot}/invitations/${key}`, owner.token, "DELETE")).status, 200);
  assert.equal((await db(`robots/${robot}/config`, member.token)).status, 401);
});
