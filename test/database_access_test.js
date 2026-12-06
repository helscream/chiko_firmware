const assert = require("node:assert/strict");
const {test} = require("node:test");

const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const project = "demo-chikobot";
const namespace = `${project}-default-rtdb`;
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

test("admin transactions apply role and item changes to the populated robot", {skip: !host}, async () => {
  const requireFunction = require("node:module").createRequire(require("node:path").resolve(__dirname, "../WebServer/functions/index.js"));
  const {initializeApp, deleteApp} = requireFunction("firebase-admin/app");
  const {getDatabase} = requireFunction("firebase-admin/database");
  const {mutateRobot} = require("../WebServer/functions/robot-access");
  const app = initializeApp({projectId: project, databaseURL: `https://${namespace}.firebaseio.com`}, "transaction-test");
  const ref = getDatabase(app).ref(`robots/${robot}`);
  let listener;
  try {
    await new Promise((resolve, reject) => { listener = ref.on("value", resolve, reject); });
    const result = await ref.transaction((current) => mutateRobot(current, "member", "putAction", {
      index: -1, item: {name: "Mine", gestureFace: -1, enter: [], loop: [], exit: []},
    }, null, "").robot, undefined, false);
    assert.equal(result.committed, true);
    assert.equal(result.snapshot.val().config.actions[0].createdBy, "member");
    assert.equal(result.snapshot.val().state.online, true);
    assert.throws(() => ref.transaction((current) =>
      mutateRobot(current, "member", "setConfig", {path: "settings", value: {}}, null, "").robot),
    /Administrator access/);
    const otherApp = initializeApp({projectId: project, databaseURL: `https://${namespace}.firebaseio.com`}, "concurrent-test");
    const other = getDatabase(otherApp).ref(`robots/${robot}`);
    let otherListener;
    try {
      await new Promise((resolve, reject) => { otherListener = other.on("value", resolve, reject); });
      await Promise.all([[ref, "First"], [other, "Second"]].map(([target, name]) =>
        target.transaction((current) => mutateRobot(current, "member", "putAction", {
          index: -1, item: {name, gestureFace: -1, enter: [], loop: [], exit: []},
        }, null, "").robot, undefined, false)));
      const actions = (await ref.once("value")).val().config.actions;
      assert.deepEqual(actions.map((item) => item.name).sort(), ["First", "Mine", "Second"]);
    } finally {
      if (otherListener) other.off("value", otherListener);
      await deleteApp(otherApp);
    }
  } finally {
    if (listener) ref.off("value", listener);
    await deleteApp(app);
  }
});
