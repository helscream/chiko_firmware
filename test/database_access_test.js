const assert = require("node:assert/strict");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const project = "demo-chikobot";
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || `${project}-default-rtdb`;
const robot = "robotid01234567890123";

function token(uid, provider = "password") {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({alg: "none", typ: "JWT"})}.${encode({iss: `https://securetoken.google.com/${project}`,
    aud: project, sub: uid, user_id: uid, iat: now, exp: now + 3600,
    firebase: {sign_in_provider: provider}})}.`;
}

async function request(path, uid, method = "GET", data, device = false) {
  const auth = uid ? `&auth=${token(uid, device ? "anonymous" : "password")}` : "";
  const response = await fetch(`http://${host}/${path}.json?ns=${namespace}${auth}`, {
    method, headers: {"Content-Type": "application/json"},
    ...(data === undefined ? {} : {body: JSON.stringify(data)}),
  });
  return response.status;
}

test("database rules enforce robot roles and device compatibility", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const seed = await fetch(`http://${host}/robots/${robot}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({ownerUid: "owner", deviceUid: robot,
      members: {admin: {role: "admin"}, member: {role: "member"}},
      config: {settings: {x: 1}}, state: {online: true}}),
  });
  assert.equal(seed.status, 200);
  for (const uid of ["owner", "admin", "member", robot])
    assert.equal(await request(`robots/${robot}/config`, uid, "GET", undefined, uid === robot), 200);
  assert.equal(await request(`robots/${robot}/config`, "outsider"), 401);
  for (const uid of ["owner", "admin", "member", robot])
    assert.equal(await request(`robots/${robot}/configRevision`, uid, "GET", undefined, uid === robot), 200);
  assert.equal(await request(`robots/${robot}/configRevision/settings`, "member", "PUT", "revision_1"), 200);
  assert.equal(await request(`robots/${robot}/configRevision/unknown`, "member", "PUT", "revision_2"), 401);
  assert.equal(await request(`robots/${robot}/configRevision/settings`, "outsider", "PUT", "revision_3"), 401);
  assert.equal(await request(`robots/${robot}/configRevision/actions`, "member", "PUT", "action_rev_1"), 200);
  assert.equal(await request(`robots/${robot}/commands/sync1`, "member", "PUT", {
    type: "syncConfig", section: "actions", revision: "action_rev_1", createdBy: "member",
  }), 200);
  assert.equal(await request(`robots/${robot}/commands/sync2`, "member", "PUT", {
    type: "syncConfig", section: "actions", revision: "stale_rev", createdBy: "member",
  }), 401);
  assert.equal(await request(`robots/${robot}/commands/sync3`, "outsider", "PUT", {
    type: "syncConfig", section: "actions", revision: "action_rev_1", createdBy: "outsider",
  }), 401);
  assert.equal(await request(`robots/${robot}/configRevision/acts`, "member", "PUT", "act_rev_1"), 200);
  assert.equal(await request(`robots/${robot}/commands/sync4`, "member", "PUT", {
    type: "syncConfig", section: "acts", revision: "act_rev_1", createdBy: "member",
  }), 200);
  for (const uid of ["owner", "admin", "member"])
    assert.equal(await request(`robots/${robot}/config/settings`, uid, "PUT", {x: 2}), 401);
  assert.equal(await request(`robots/${robot}/faceData/slot0`, "member", "PUT", {frame0: "abc"}), 401);
  assert.equal(await request(`robots/${robot}/members/member`, "member", "PUT", {role: "admin"}), 401);
  assert.equal(await request(`robots/${robot}/commands/c1`, "member", "PUT", {type: "remote", createdBy: "member"}), 200);
  assert.equal(await request(`robots/${robot}/commands/c2`, "member", "PUT", {type: "offset", createdBy: "member"}), 401);
  assert.equal(await request(`robots/${robot}/commands/c2`, "admin", "PUT", {type: "offset", createdBy: "admin"}), 200);
  assert.equal(await request(`robots/${robot}/commands/c3`, "member", "PUT", {type: "remote", createdBy: "owner"}), 401);
  assert.equal(await request(`robots/${robot}/results/c1`, robot, "PUT", {ok: true}, true), 200);
  assert.equal(await request(`robots/${robot}/commands/c1`, robot, "DELETE", undefined, true), 200);
  assert.equal(await request(`robots/${robot}/results/c1`, "member", "DELETE"), 200);
  assert.equal(await request(`robots/${robot}/state`, robot, "PUT", {online: true}, true), 200);
});
test("claim index can be written before ownership but cannot grant access", {skip: !host}, async () => {
  const id = "unclaimedrobot0123456789";
  const seed = await fetch(`http://${host}/robots/${id}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({deviceUid: id, config: {settings: {x: 1}}}),
  });
  assert.equal(seed.status, 200);
  assert.equal(await request(`users/claimant/robotIds/${id}`, "claimant", "PUT", true), 200);
  assert.equal(await request(`robots/${id}/config`, "claimant"), 401);
  assert.equal(await request(`users/claimant/robotIds/${id}`, "claimant", "DELETE"), 401);
  assert.equal(await request(`users/other/robotIds/${id}`, "claimant", "PUT", true), 401);
  assert.equal(await request(`robots/${id}/ownerUid`, "claimant", "PUT", "claimant"), 200);
  assert.equal(await request(`robots/${id}/config`, "claimant"), 200);
  assert.equal(await request(`users/late/robotIds/${id}`, "late", "PUT", true), 401);
});
