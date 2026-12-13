const assert = require("node:assert/strict");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
const databaseHost = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || "demo-chikobot";
const project = "demo-chikobot";

test("dashboard invitation codes link accounts and lose access on revocation", {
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
  const key = "A2B3C4D5E6";
  const invitation = {robotId: robot, role: "member", createdAt: Date.now(),
    expiresAt: Date.now() + 86400000, createdBy: owner.uid};
  assert.equal((await db(`invitationsByCode/${key}`, owner.token, "PUT",
    invitation)).status, 200);
  assert.equal((await db(`robots/${robot}/inviteCodes/${key}`, owner.token, "PUT",
    {role: "member", createdAt: invitation.createdAt,
      expiresAt: invitation.expiresAt})).status, 200);
  assert.equal((await db(`users/${member.uid}/robotIds/${robot}`, member.token, "PUT", key)).status, 200);
  assert.equal((await db(`robots/${robot}/config`, member.token)).status, 200);
  assert.equal((await db(`robots/${robot}/config/actions/0`, member.token, "PUT",
    {name: "Mine", gestureFace: -1, createdBy: member.uid})).status, 200);
  const googleKey = "F2G3H4J5K6";
  assert.equal((await db(`invitationsByCode/${googleKey}`, owner.token, "PUT",
    {...invitation, createdBy: owner.uid})).status, 200);
  assert.equal((await db(`robots/${robot}/inviteCodes/${googleKey}`, owner.token, "PUT",
    {role: "member", createdAt: invitation.createdAt,
      expiresAt: invitation.expiresAt})).status, 200);
  assert.equal((await db(`users/${google.localId}/robotIds/${robot}`, google.idToken, "PUT", googleKey)).status, 200);
  assert.equal((await db(`robots/${robot}/config`, google.idToken)).status, 200);
  assert.equal((await db(`invitationsByCode/${key}`, owner.token, "DELETE")).status, 200);
  assert.equal((await db(`robots/${robot}/inviteCodes/${key}`, owner.token, "DELETE")).status, 200);
  assert.equal((await db(`robots/${robot}/config`, member.token)).status, 401);
});
