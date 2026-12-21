const assert = require("node:assert/strict");
const {test} = require("node:test");
const {loadDatabaseRules} = require("./emulator_helpers");

const host = process.env.FIREBASE_DATABASE_EMULATOR_HOST;
const namespace = process.env.CHIKO_DATABASE_NAMESPACE || "demo-chikobot";
const project = "demo-chikobot";
const robot = "directrobot01234567890123";

function token(uid, email = `${uid}@example.test`, verified = true, provider = "password") {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const now = Math.floor(Date.now() / 1000);
  return `${encode({alg: "none", typ: "JWT"})}.${encode({
    iss: `https://securetoken.google.com/${project}`, aud: project, sub: uid,
    user_id: uid, iat: now, exp: now + 3600, email, email_verified: verified,
    firebase: {sign_in_provider: provider},
  })}.`;
}

async function request(path, auth, method = "GET", data) {
  const response = await fetch(`http://${host}/${path}.json?ns=${namespace}` +
    (auth ? `&auth=${auth}` : ""), {
    method, headers: {"Content-Type": "application/json"},
    ...(data === undefined ? {} : {body: JSON.stringify(data)}),
  });
  return {status: response.status, body: await response.json()};
}

test("direct rules enforce invitations, ownership, and atomic face revisions", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  for (const uid of ["member", "other"]) {
    await fetch(`http://${host}/users/${uid}/robotIds.json?ns=${namespace}`, {
      method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
      body: "{}",
    });
  }
  const owner = token("owner"), member = token("member"), other = token("other");
  const bot = token(robot, undefined, true, "anonymous");
  const key = "A2B3C4D5E6";
  const invitation = {robotId: robot, role: "member", createdAt: Date.now(),
    expiresAt: Date.now() + 86400000, createdBy: "owner"};
  const p = `robots/${robot}`;
  const seed = await fetch(`http://${host}/${p}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({ownerUid: "owner", deviceUid: robot,
      members: {legacy: {role: "member", email: "legacy@example.test"}},
      state: {collectionsVersion: 1, faceStorageVersion: 1},
      faceMeta: {slot2: {name: "Legacy", revision: "legacy", counts: [1, 0, 0], durations: [100]}},
      faceData: {slot2: {frame0: "gAA="}},
      config: {collectionsVersion: 1, actions: [{name: "Old", gestureFace: -1}],
        acts: [{name: "Celebrate", steps: [
          {actionName: "Old", loopCount: 1, runEnter: true, runExit: false},
        ]}] } }),
  });
  assert.equal(seed.status, 200);
  assert.equal((await request(`${p}/config`, other)).status, 401);
  assert.equal((await request(`${p}/config`, token("legacy"))).status, 200);
  const tapBindings = [
    {type: 1, target: "Old", loopCount: 3},
    {type: 2, target: "Celebrate", loopCount: 1},
    {type: 3, target: 2, loopCount: 4}, {type: 0, target: "", loopCount: 1},
    {type: 0, target: ""}, {type: 0, target: ""},
  ];
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    token("legacy"), "PUT", tapBindings)).status, 200);
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    other, "PUT", tapBindings)).status, 401);
  const missingTarget = tapBindings.map((binding) => ({...binding}));
  missingTarget[0] = {type: 1, target: "Missing"};
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    token("legacy"), "PUT", missingTarget)).status, 401);
  const invalidFace = tapBindings.map((binding) => ({...binding}));
  invalidFace[2] = {type: 3, target: 6};
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    token("legacy"), "PUT", invalidFace)).status, 401);
  const invalidLoopCount = tapBindings.map((binding) => ({...binding}));
  invalidLoopCount[0].loopCount = 6;
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    token("legacy"), "PUT", invalidLoopCount)).status, 401);
  assert.equal((await request(`${p}/firmware/channel`, owner)).body, null);
  assert.equal((await request(`${p}/firmware/channel`, owner, "PUT", "release")).status, 200);
  assert.equal((await request(`${p}/firmware/channel`, token("legacy"), "PUT", "beta")).status, 401);
  assert.equal((await request(`${p}/firmware/channel`, owner, "PUT", "alpha")).status, 401);
  assert.equal((await request(`${p}/commands/firmware-member`, token("legacy"), "PUT", {
    type: "updateFirmware", channel: "release", version: "r202612100001",
    createdBy: "legacy",
  })).status, 401);
  assert.equal((await request(`${p}/commands/firmware-owner`, owner, "PUT", {
    type: "updateFirmware", channel: "release", version: "r202612100001",
    createdBy: "owner",
  })).status, 200);
  assert.equal((await request(`${p}/commands/firmware-owner`, owner, "DELETE")).status, 200);
  assert.equal((await request(`invitationsByCode/${key}`, owner, "PUT",
    {...invitation, role: "admin"})).status, 200);
  assert.equal((await request(`${p}/inviteCodes/${key}`, owner, "PUT",
    {role: "member", createdAt: invitation.createdAt,
      expiresAt: invitation.expiresAt})).status, 200);
  assert.equal((await request(`users/other/robotIds/${robot}`, other, "PUT",
    "ZZZZZZZZZZ")).status, 401);
  assert.equal((await request(`users/member/robotIds/${robot}`, member, "PUT", key)).status, 200);
  assert.equal((await request(`${p}/config`, member)).status, 200);
  for (const [type, payload] of [
    ["previewRoutine", {commands: [{type: "eyes", target: 1}]}],
    ["previewAct", {steps: [{actionName: "Old", loopCount: 1, runEnter: true, runExit: false}]}],
    ["resetPose", {}],
    ["syncFaces", {}],
  ]) {
    const command = {type, ...payload, createdBy: "member", createdAt: Date.now(), expiresAt: Date.now() + 30000};
    assert.equal((await request(`${p}/commands/${type}`, member, "PUT", command)).status, 200);
    assert.equal((await request(`${p}/commands/${type}Other`, other, "PUT",
      {...command, createdBy: "other"})).status, 401);
    assert.equal((await request(`${p}/commands/${type}`, member, "DELETE")).status, 200);
  }
  assert.equal((await request(`invitationsByCode/${key}`, member, "PUT",
    {...invitation, role: "admin"})).status, 401);
  assert.equal((await request(`invitationsByCode/${key}`, owner, "PUT",
    {...invitation, role: "admin"})).status, 200);
  const otherKey = "F2G3H4J5K6";
  assert.equal((await request(`invitationsByCode/${otherKey}`, member, "PUT",
    {...invitation, role: "member", createdBy: "member"})).status, 200);
  assert.equal((await request(`invitationsByCode/${key}`, member, "DELETE")).status, 200);
  assert.equal((await request(`invitationsByCode/${key}`, owner, "PUT",
    {...invitation, role: "admin"})).status, 200);
  assert.equal((await request(`invitationsByCode/${otherKey}`, member, "DELETE")).status, 200);

  const action = {name: "Mine", gestureFace: -1, createdBy: "member"};
  const actionNotes = JSON.stringify({loop: [{at: 0, text: "Start"}]});
  assert.equal((await request(`${p}/config/actions/1`, member, "PUT",
    {...action, editorNotes: actionNotes})).status, 200);
  assert.equal((await request(`${p}/config/actions/1`, member, "GET")).body.editorNotes, actionNotes);
  assert.equal((await request(`${p}/config/actions/1`, member, "PUT",
    {...action, editorNotes: "x".repeat(513)})).status, 401);
  assert.equal((await request(`${p}/config/actions/1`, member, "PUT",
    {...action, editorNotes: {loop: "bad"}})).status, 401);
  assert.equal((await request(`${p}/config/actions/2`, member, "PUT",
    {...action})).status, 401);
  assert.equal((await request(`${p}/config/actions/2`, member, "PUT",
    {...action, name: "Bad", loop: [{type: "joint", target: 0, angle: 91, speed: 20, blocking: true}]})).status, 401);
  const updatedSettings = {timezoneOffsetMinutes: 0, daylightOffsetMinutes: 0, batteryMinVoltage: 3.3,
    maxJointSpeedDegreesPerSecond: 300, jointMaxAngles: [30, 90, 90, 90],
    powerButtonStopEnabled: true, powerButtonSleepEnabled: true,
    powerButtonOffHoldSeconds: 3, powerButtonOnHoldSeconds: 1,
    statusLedEnabled: true, statusLedBrightnessPercent: 70,
    statusLedActivityEnabled: true,
    alarms: [{enabled: true, time: "07:30", type: "action",
      target: "Old", runCount: 3, days: 62}]};
  assert.equal((await request(`${p}/config/settings`, owner, "PUT", updatedSettings)).status, 200);
  const newSettings = {...updatedSettings, robotName: "Chiko 2", servoIdleSeconds: 30};
  assert.equal((await request(`${p}/config/settings`, owner, "PUT", newSettings)).status, 200);
  assert.equal((await request(`${p}/config/settings`, member, "PUT", newSettings)).status, 200);
  for (const invalid of [
    {robotName: "   "}, {robotName: "Bad!"}, {robotName: "a".repeat(33)},
    {servoIdleSeconds: 0}, {servoIdleSeconds: 3601}, {servoIdleSeconds: 1.5},
    {powerButtonOffHoldSeconds: 0}, {powerButtonOnHoldSeconds: 31},
    {statusLedBrightnessPercent: -1}, {statusLedBrightnessPercent: 101},
    {statusLedEnabled: 1},
    {alarms: [{...updatedSettings.alarms[0], days: 0}]},
    {alarms: [{...updatedSettings.alarms[0], runCount: 6}]},
    {alarms: [{...updatedSettings.alarms[0], target: "Missing"}]},
    {alarms: Array(9).fill(updatedSettings.alarms[0])},
  ]) {
    assert.equal((await request(`${p}/config/settings`, owner, "PUT",
      {...newSettings, ...invalid})).status, 401);
  }
  assert.equal((await request(`${p}/config/actions/2`, member, "PUT",
    {...action, name: "Too far", loop: [{type: "joint", target: 0, angle: 31, speed: 20, blocking: true}]})).status, 401);
  assert.equal((await request(`${p}/config/actions/0`, member, "DELETE")).status, 401);
  assert.equal((await request(`${p}/config/actions/1`, other, "DELETE")).status, 401);
  assert.equal((await request(`${p}/config/actions/1`, member, "PUT",
    {...action, createdBy: "owner"})).status, 401);
  assert.equal((await request(`${p}/config/actions/1`, member, "DELETE")).status, 200);
  assert.equal((await request(`${p}/config/acts/0`, member, "PUT",
    {name: "Broken", createdBy: "member", steps: [{actionName: "Missing",
      loopCount: 1, runEnter: true, runExit: true}]})).status, 401);
  const act = {name: "Show", createdBy: "owner", steps: [{actionName: "Old",
    loopCount: 1, runEnter: true, runExit: true}],
    editorNotes: JSON.stringify({steps: [{at: 1, text: "Finish"}]})};
  assert.equal((await request(`${p}/config/acts/0`, member, "PUT", act)).status, 200);
  assert.equal((await request(`${p}/config/acts/0`, member, "GET")).body.editorNotes, act.editorNotes);
  assert.equal((await request(`${p}/config/acts/0`, member, "PUT",
    {...act, editorNotes: "x".repeat(513)})).status, 401);
  assert.equal((await request(`${p}/config/actions/0`, owner, "DELETE")).status, 401);
  assert.equal((await request(`${p}/config/acts/0`, member, "DELETE")).status, 200);

  const meta = {name: "Heart", revision: "r1", createdBy: "member",
    counts: [1, 0, 0], durations: [100]};
  const data = {revision: "r1", frame0: "gAA="};
  assert.equal((await request(p, member, "PATCH", {
    "faceMeta/slot2": {...meta, revision: "takeover", previousRevision: "legacy"},
    "faceData/slot2": {...data, revision: "takeover"},
  })).status, 401);
  assert.equal((await request(p, owner, "PATCH", {
    "faceMeta/slot2": {...meta, createdBy: "owner", revision: "migrated", previousRevision: "legacy"},
    "faceData/slot2": {...data, revision: "migrated"},
  })).status, 200);
  assert.equal((await request(`${p}/faceMeta/slot0`, member, "PUT", meta)).status, 401);
  let result = await request(p, member, "PATCH", {"faceMeta/slot0": meta, "faceData/slot0": data});
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const maxFrames = {revision: "max1"};
  for (let i = 0; i < 24; i++) maxFrames[`frame${i}`] = "gAA=";
  result = await request(p, member, "PATCH", {
    "faceMeta/slot1": {name: "Maximum", revision: "max1", createdBy: "member",
      counts: [8, 8, 8], durations: Array(24).fill(100)},
    "faceData/slot1": maxFrames,
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  const concurrent = await Promise.all(["max2", "max3"].map((revision) => request(p, member, "PATCH", {
    "faceMeta/slot1": {name: "Maximum", revision, previousRevision: "max1",
      createdBy: "member", counts: [1, 0, 0], durations: [100]},
    "faceData/slot1": {revision, frame0: "gAA="},
  })));
  assert.deepEqual(concurrent.map((entry) => entry.status).sort(), [200, 401]);
  assert.equal((await request(p, member, "PATCH", {
    "config/actions/2": {name: "Racing", gestureFace: -1, createdBy: "member",
      loop: [{type: "face", target: 0}]},
    "faceMeta/slot0": {revision: "r2", previousRevision: "r1", createdBy: "member", deleted: true},
    "faceData/slot0": {revision: "r2"},
  })).status, 401);
  assert.equal((await request(`${p}/config/actions/2`, member, "PUT", {
    name: "Uses face", gestureFace: -1, createdBy: "member",
    loop: [{type: "face", target: 0}],
  })).status, 200);
  assert.equal((await request(p, member, "PATCH", {
    "faceMeta/slot0": {revision: "r2", previousRevision: "r1", createdBy: "member", deleted: true},
    "faceData/slot0": {revision: "r2"},
  })).status, 401);
  assert.equal((await request(`${p}/config/actions/2`, member, "DELETE")).status, 200);
  assert.equal((await request(`${p}/faceData/slot0/frame0`, member, "PUT", "gAE=")).status, 401);
  assert.equal((await request(p, member, "PATCH", {
    "faceMeta/slot0": {...meta, revision: "r2", previousRevision: "r1", durations: [1]},
    "faceData/slot0": {...data, revision: "r2"},
  })).status, 401);
  assert.equal((await request(p, member, "PATCH", {
    "faceMeta/slot0": {...meta, revision: "r2", previousRevision: "r1"},
    "faceData/slot0": {revision: "r2"},
  })).status, 401);
  assert.equal((await request(p, member, "PATCH", {
    "faceMeta/slot0": {...meta, revision: "r2", previousRevision: "wrong"},
    "faceData/slot0": {...data, revision: "r2"},
  })).status, 401);
  result = await request(p, member, "PATCH", {
    "faceMeta/slot0": {revision: "r2", previousRevision: "r1", createdBy: "member", deleted: true},
    "faceData/slot0": {revision: "r2"},
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal((await request(`${p}/state`, bot, "PUT", {collectionsVersion: 1})).status, 200);
  assert.equal((await request(`${p}/commands/1`, member, "PUT", {createdBy: "member", type: "remote"})).status, 200);
  assert.equal((await request(`${p}/commands/power-off`, member, "PUT",
    {createdBy: "member", type: "powerOff"})).status, 200);
  assert.equal((await request(`${p}/commands/reboot`, owner, "PUT",
    {createdBy: "owner", type: "reboot"})).status, 200);
  assert.equal((await request(`${p}/commands/reboot`, owner, "DELETE")).status, 200);
  assert.equal((await request(`${p}/commands/settings-reset`, owner, "PUT",
    {createdBy: "owner", type: "resetSettings"})).status, 200);
  assert.equal((await request(`${p}/commands/settings-reset`, owner, "DELETE")).status, 200);
  assert.equal((await request(`${p}/commands/2`, member, "PUT", {createdBy: "member", type: "offset"})).status, 200);
  assert.equal((await request(`invitationsByCode/${key}`, owner, "DELETE")).status, 200);
  assert.equal((await request(`${p}/inviteCodes/${key}`, owner, "DELETE")).status, 200);
  assert.equal((await request(`${p}/config`, member)).status, 401);
  assert.equal((await request(`${p}/config/actions/1`, member, "PUT", action)).status, 401);
});

test("a member can migrate double-tap bindings before editing an action", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const robot = "actionedit01234567890123";
  const p = `robots/${robot}`;
  const seed = await fetch(`http://${host}/${p}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({
      ownerUid: "owner", deviceUid: robot,
      members: {member: {role: "member"}},
      state: {collectionsVersion: 1},
      config: {
        collectionsVersion: 1,
        actions: [{name: "Mine", gestureFace: -1, createdBy: "member"}],
      },
    }),
  });
  assert.equal(seed.status, 200);
  const bindings = Array.from({length: 6}, () => ({type: 0, target: ""}));
  assert.equal((await request(`${p}/config/playground/doubleTapBindings`,
    token("member"), "PUT", bindings)).status, 200);
  assert.equal((await request(`${p}/config/actions/0`, token("member"), "PUT",
    {name: "Mine", gestureFace: -1, createdBy: "member", modifiedBy: "member"})).status, 200);
});

test("a new robot can initialize existing local actions and Acts", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const id = "initialrobot0123456789012";
  const bot = token(id, undefined, true, "anonymous");
  const p = `robots/${id}`;
  const reset = await fetch(`http://${host}/${p}.json?ns=${namespace}`, {
    method: "DELETE", headers: {Authorization: "Bearer owner"},
  });
  assert.equal(reset.status, 200);
  assert.equal((await request(`${p}/deviceUid`, bot, "PUT", id)).status, 200);
  const config = {
    settings: {timezoneOffsetMinutes: 0, daylightOffsetMinutes: 0, batteryMinVoltage: 3.3,
      maxJointSpeedDegreesPerSecond: 300, jointMaxAngles: [90, 90, 90, 90],
      powerButtonStopEnabled: true, powerButtonSleepEnabled: true,
      powerButtonOffHoldSeconds: 3, powerButtonOnHoldSeconds: 1,
      statusLedEnabled: true, statusLedBrightnessPercent: 70,
      statusLedActivityEnabled: true},
    actions: [{name: "Wave", gestureFace: -1}],
    acts: [{name: "Show", steps: [{actionName: "Wave", loopCount: 1, runEnter: true, runExit: true}]}],
    playground: {
      dpadBindings: Array.from({length: 4}, () => ({type: 0, actionName: ""})),
      buttons: Array.from({length: 3}, () => ({label: "Eye", type: 2, actionName: "", actName: "", eyeTarget: 1})),
    },
  };
  const result = await request(`${p}/config`, bot, "PUT", config);
  assert.equal(result.status, 200, JSON.stringify(result.body));
});

test("face deletion checks a fully populated set of action routines", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const id = "maximumrobot012345678901";
  const p = `robots/${id}`;
  const routine = Array.from({length: 12}, () => ({type: "face", target: 0}));
  const actions = Array.from({length: 6}, (_, i) => ({
    name: `Action ${i}`, gestureFace: -1, createdBy: "owner",
    enter: routine, loop: routine, exit: routine,
  }));
  const seed = await fetch(`http://${host}/${p}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({ownerUid: "owner", state: {faceStorageVersion: 1}, config: {collectionsVersion: 1, actions},
      faceMeta: {slot0: {revision: "a", createdBy: "owner"}, slot1: {revision: "b", createdBy: "owner"}},
      faceData: {slot0: {revision: "a"}, slot1: {revision: "b"}}}),
  });
  assert.equal(seed.status, 200);
  const result = await request(p, token("owner"), "PATCH", {
    "faceMeta/slot1": {revision: "c", previousRevision: "b", createdBy: "owner", deleted: true},
    "faceData/slot1": {revision: "c"},
  });
  assert.equal(result.status, 200, JSON.stringify(result.body));
});

test("collection migration requires compatible firmware", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const id = "oldrobot0123456789012345";
  const p = `robots/${id}`;
  const seed = await fetch(`http://${host}/${p}.json?ns=${namespace}`, {
    method: "PUT", headers: {Authorization: "Bearer owner", "Content-Type": "application/json"},
    body: JSON.stringify({ownerUid: "owner", deviceUid: id, state: {online: true},
      config: {actions: [{name: "Old", gestureFace: -1}]}}),
  });
  assert.equal(seed.status, 200);
  assert.equal((await request(`${p}/config/collectionsVersion`, token("owner"), "PUT", 1)).status, 401);
  assert.equal((await request(p, token("owner"), "PATCH", {
    "faceMeta/slot0": {name: "New", revision: "r1", createdBy: "owner", counts: [1, 0, 0], durations: [100]},
    "faceData/slot0": {revision: "r1", frame0: "gAA="},
  })).status, 401);
  assert.equal((await request(`${p}/state`, token(id, undefined, true, "anonymous"), "PUT",
    {collectionsVersion: 1, faceStorageVersion: 1})).status, 200);
  assert.equal((await request(`${p}/config/collectionsVersion`, token("owner"), "PUT", 1)).status, 200);
  assert.equal((await request(p, token("owner"), "PATCH", {
    "faceMeta/slot0": {name: "New", revision: "r1", createdBy: "owner", counts: [1, 0, 0], durations: [100]},
    "faceData/slot0": {revision: "r1", frame0: "gAA="},
  })).status, 200);
});

test("public store uses profile screen names and enforces authorship and account-owned ratings", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const ownerId = "storeowner";
  const otherId = "storeother";
  const owner = token(ownerId), other = token(otherId);
  const robot = token("storebot", undefined, true, "anonymous");
  const screenName = "Chiko Maker";
  const itemId = `face${Date.now()}`;
  const avatar = {
    skinTone: "warm", hairStyle: "curly", hairColor: "blue",
    eyeColor: "green", accessory: "glasses", background: "mint",
  };
  assert.equal((await request(`users/${ownerId}/profile`, owner, "PUT",
    {screenName, avatar})).status, 200);
  assert.equal((await request(`users/${otherId}/profile`, other, "PUT",
    {screenName: "Other Maker", avatar})).status, 200);
  assert.equal((await request(`publicStore/profiles/${ownerId}`, owner, "PUT",
    {screenName})).status, 200);
  assert.equal((await request(`publicStore/profiles/${ownerId}`, owner, "PUT",
    {screenName: "Impersonated Name"})).status, 401);

  const item = {
    name: "Community smile", authorUid: ownerId, authorHandle: screenName,
    createdAt: Date.now(),
    content: {sourceSlot: 0, item: {name: "Smile", counts: [1, 0, 0],
      durations: [100], frames: ["gAA="]}},
  };
  const itemPath = `publicStore/items/faces/${itemId}`;
  assert.equal((await request(itemPath, owner, "PUT", item)).status, 200);
  assert.equal((await request(`${itemPath}-mismatch`, owner, "PUT",
    {...item, authorHandle: "Different Name"})).status, 401);
  assert.equal((await request(itemPath, other)).status, 200);
  assert.equal((await request(itemPath, null)).status, 401);
  assert.equal((await request(itemPath, robot)).status, 401);
  assert.equal((await request(`${itemPath}/content/item/name`, other, "PUT", "Replaced")).status, 401);
  assert.equal((await request(itemPath, other, "DELETE")).status, 401);

  assert.equal((await request(`${itemPath}/votes/${ownerId}`, owner, "PUT", true)).status, 401);
  assert.equal((await request(`${itemPath}/votes/${otherId}`, other, "PUT", true)).status, 200);
  assert.equal((await request(`${itemPath}/votes/${ownerId}`, other, "PUT", true)).status, 401);
  assert.equal((await request(`${itemPath}/votes/${otherId}`, other, "DELETE")).status, 200);
  assert.equal((await request(itemPath, owner, "DELETE")).status, 200);
});

test("user profiles are private and validate avatar options", {skip: !host}, async () => {
  await loadDatabaseRules(host, namespace);
  const uid = `profile${Date.now()}`;
  const owner = token(uid), other = token(`${uid}other`);
  const path = `users/${uid}/profile`;
  const profile = {
    screenName: "Chiko Maker",
    avatar: {
      skinTone: "warm", hairStyle: "curly", hairColor: "blue",
      eyeColor: "green", accessory: "glasses", background: "mint",
    },
  };
  assert.equal((await request(path, owner, "PUT", profile)).status, 200);
  assert.equal((await request(path, owner)).status, 200);
  assert.equal((await request(path, other)).status, 401);
  assert.equal((await request(path, other, "PUT", profile)).status, 401);
  assert.equal((await request(path, owner, "PUT", {
    ...profile, avatar: {...profile.avatar, hairStyle: "script"},
  })).status, 401);
  assert.equal((await request(path, owner, "PUT", {
    ...profile, avatar: {...profile.avatar, privateField: "unexpected"},
  })).status, 401);
  assert.equal((await request(path, owner, "PUT", {
    ...profile, screenName: "x".repeat(33),
  })).status, 401);
});
