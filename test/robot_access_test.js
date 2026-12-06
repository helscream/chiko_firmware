const assert = require("node:assert/strict");
const {test} = require("node:test");
const {mutateRobot} = require("../WebServer/functions/robot-access");
const codec = require("../WebServer/public/face-codec");

const action = (name) => ({name, gestureFace: -1, enter: [], loop: [], exit: []});
const robot = () => ({ownerUid: "owner", members: {admin: {role: "admin"}, member: {role: "member"}},
  config: {actions: [action("Legacy")], acts: []}});
const mutate = (r, uid, op, payload, target) => mutateRobot(r, uid, op, payload, target, "rev");

test("members manage only their own items and legacy items belong to owner", () => {
  const r = robot();
  assert.throws(() => mutate(r, "member", "deleteAction", {index: 0, expectedName: "Legacy"}), /only change items/);
  mutate(r, "member", "putAction", {index: -1, item: action("Mine")});
  assert.equal(r.config.actions[1].createdBy, "member");
  assert.throws(() => mutate(r, "owner2", "deleteAction", {index: 1, expectedName: "Mine"}), /access/);
  mutate(r, "admin", "deleteAction", {index: 0, expectedName: "Legacy"});
  mutate(r, "member", "deleteAction", {index: 0, expectedName: "Mine"});
});

test("roles, stale names and invalid settings are rejected", () => {
  const r = robot();
  assert.throws(() => mutate(r, "member", "setConfig", {path: "settings", value: {}}), /Administrator/);
  assert.throws(() => mutate(r, "admin", "setConfig", {path: "settings", value: {}}), /Invalid settings/);
  assert.throws(() => mutate(r, "admin", "deleteAction", {index: 0, expectedName: "wrong"}), /changed/);
  assert.throws(() => mutate(r, "admin", "removeMember", {}, {uid: "owner"}), /owner/);
  assert.throws(() => mutate(r, "admin", "setMember", {role: "admin"}, {uid: "admin"}), /another administrator/);
});

test("face storage accepts valid compressed data and enforces ownership", () => {
  const r = robot();
  const frame = Buffer.from(codec.encode(new Uint8Array(1024))).toString("base64");
  const face = {slot: 0, name: "Heart", counts: [1, 0, 0], durations: [100], frames: [frame]};
  mutate(r, "member", "saveFace", {face, expectedRevision: null});
  assert.equal(r.faceMeta.slot0.createdBy, "member");
  assert.throws(() => mutate(r, "member", "saveFace", {face: {...face, frames: ["AAAA"]}, expectedRevision: "rev"}), /Invalid face frame/);
  assert.throws(() => mutate(r, "other", "deleteFace", {slot: 0, expectedRevision: "rev"}), /access/);
  assert.throws(() => mutate(r, "admin", "deleteFace", {slot: 0, expectedRevision: "old"}), /changed/);
  mutate(r, "admin", "deleteFace", {slot: 0, expectedRevision: "rev"});
});
