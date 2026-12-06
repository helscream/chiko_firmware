"use strict";

function fail(message, code = "invalid-argument") {
  const error = new Error(message);
  error.code = code;
  throw error;
}

function roleFor(robot, uid) {
  if (!robot || !robot.ownerUid) fail("Robot is unavailable.");
  if (robot.ownerUid === uid) return "admin";
  const role = robot.members?.[uid]?.role;
  if (role !== "admin" && role !== "member") fail("Robot access is required.", "permission-denied");
  return role;
}

function requireAdmin(role) {
  if (role !== "admin") fail("Administrator access is required.", "permission-denied");
}

function list(value) {
  if (value == null) return [];
  if (!Array.isArray(value)) fail("Robot data is invalid.");
  return value.slice();
}

function nameValid(name) {
  return typeof name === "string" && /^[A-Za-z0-9 _-]{1,24}$/.test(name) && name.trim() === name;
}

function integer(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

function canChange(item, robot, uid, role) {
  if (role !== "admin" && (item.createdBy || robot.ownerUid) !== uid) {
    fail("You can only change items you created.", "permission-denied");
  }
}

function validateAction(action, config, index) {
  const actions = list(config.actions);
  if (!action || !nameValid(action.name) ||
      !integer(action.gestureFace, -1, 5) || action.gestureFace === 4 ||
      actions.some((item, i) => i !== index && (item.name === action.name ||
        (action.gestureFace >= 0 && item.gestureFace === action.gestureFace)))) {
    fail("Invalid or duplicate action name or gesture.");
  }
  for (const phase of ["enter", "loop", "exit"]) {
    const commands = action[phase];
    if (!Array.isArray(commands) || commands.length > 12) fail("Invalid action routine.");
    for (const command of commands) {
      if (!command || typeof command !== "object") fail("Invalid action command.");
      if (command.type === "joint") {
        const limits = config.settings?.jointMaxAngles || [90, 90, 90, 90];
        if (!integer(command.target, 0, 3) || !integer(command.angle, -90, 90) ||
            Math.abs(command.angle) > Number(limits[command.target] ?? 90) ||
            !integer(command.speed, 1, 100) || typeof command.blocking !== "boolean") {
          fail("Invalid joint command.");
        }
      } else if (command.type === "eyes") {
        if (!integer(command.target, 0, 7)) fail("Invalid eye command.");
      } else if (command.type === "face") {
        if (!integer(command.target, 0, 5)) fail("Invalid face command.");
      } else fail("Invalid action command.");
    }
  }
}

function validateAct(act, config, index) {
  if (!act || !nameValid(act.name) || list(config.acts).some((item, i) => i !== index && item.name === act.name) ||
      !Array.isArray(act.steps) || act.steps.length < 1 || act.steps.length > 12) fail("Invalid Act.");
  for (const step of act.steps) {
    if (!step || !list(config.actions).some((action) => action.name === step.actionName) ||
        !integer(step.loopCount, 0, 100) || typeof step.runEnter !== "boolean" ||
        typeof step.runExit !== "boolean") fail("Invalid Act step.");
  }
}

function validateFace(face) {
  if (!face || !integer(face.slot, 0, 5) || typeof face.name !== "string" ||
      !face.name.trim() || face.name.trim().length > 24 ||
      !Array.isArray(face.counts) || face.counts.length !== 3 ||
      face.counts.some((count) => !integer(count, 0, 8)) ||
      face.counts[0] + face.counts[1] === 0) fail("Invalid face.");
  const total = face.counts.reduce((sum, count) => sum + count, 0);
  if (!Array.isArray(face.durations) || face.durations.length !== total ||
      face.durations.some((duration) => !integer(duration, 20, 60000)) ||
      !Array.isArray(face.frames) || face.frames.length !== total ||
      face.frames.some((frame) => typeof frame !== "string" || !frame.length ||
        frame.length > 1376 || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(frame))) fail("Invalid face frames.");
  for (const frame of face.frames) {
    const encoded = Buffer.from(frame, "base64");
    let source = 0; let destination = 0;
    if (!encoded.length || encoded.length > 1032 || encoded.toString("base64") !== frame) fail("Invalid face frame.");
    while (source < encoded.length) {
      const control = encoded[source++]; const count = (control & 127) + 1;
      destination += count;
      source += control & 128 ? 1 : count;
      if (destination > 1024 || source > encoded.length) fail("Invalid face frame.");
    }
    if (destination !== 1024) fail("Invalid face frame.");
  }
}

function validateSettings(settings) {
  if (!settings || typeof settings !== "object" || Array.isArray(settings) ||
      !integer(settings.timezoneOffsetMinutes, -720, 840) ||
      !integer(settings.daylightOffsetMinutes, -120, 120) ||
      !Number.isFinite(settings.batteryMinVoltage) || settings.batteryMinVoltage < 2.5 ||
      settings.batteryMinVoltage > 4.2 ||
      !integer(settings.maxJointSpeedDegreesPerSecond, 100, 720) ||
      !Array.isArray(settings.jointMaxAngles) || settings.jointMaxAngles.length !== 4 ||
      settings.jointMaxAngles.some((angle) => !integer(angle, 0, 90)) ||
      typeof settings.powerButtonStopEnabled !== "boolean" ||
      typeof settings.powerButtonSleepEnabled !== "boolean" ||
      !integer(settings.powerButtonHoldSeconds, 1, 30)) fail("Invalid settings.");
  const {timezoneOffsetMinutes, daylightOffsetMinutes, batteryMinVoltage,
    maxJointSpeedDegreesPerSecond, jointMaxAngles, powerButtonStopEnabled,
    powerButtonSleepEnabled, powerButtonHoldSeconds} = settings;
  return {timezoneOffsetMinutes, daylightOffsetMinutes, batteryMinVoltage,
    maxJointSpeedDegreesPerSecond, jointMaxAngles, powerButtonStopEnabled,
    powerButtonSleepEnabled, powerButtonHoldSeconds};
}

function validatePlayground(path, value, config) {
  const bindings = path.endsWith("dpadBindings");
  if (!Array.isArray(value) || value.length !== (bindings ? 4 : 3)) fail("Invalid Playground settings.");
  return value.map((entry) => {
    if (!entry || !integer(entry.type, 0, 3) || (bindings && entry.type === 2)) fail("Invalid Playground binding.");
    const name = bindings ? entry.actionName : entry.type === 3 ? entry.actName : entry.actionName;
    if (entry.type === 1 && !list(config.actions).some((item) => item.name === name) ||
        entry.type === 3 && !list(config.acts).some((item) => item.name === name)) fail("Invalid Playground target.");
    if (bindings) return {type: entry.type, actionName: entry.type === 0 ? "" : name};
    if (typeof entry.label !== "string" || !entry.label.trim() || entry.label.length > 24 ||
        !integer(entry.eyeTarget, 0, 7)) fail("Invalid Playground button.");
    return {label: entry.label, type: entry.type, actionName: entry.type === 1 ? name : "",
      actName: entry.type === 3 ? name : "", eyeTarget: entry.eyeTarget};
  });
}

function mutateRobot(robot, uid, operation, payload, target, revision) {
  const role = roleFor(robot, uid);
  const config = robot.config || {};
  let result = {ok: true};

  if (operation === "setMember" || operation === "removeMember") {
    requireAdmin(role);
    if (!target || target.uid === robot.ownerUid) fail("The robot owner cannot be changed.");
    if (target.uid === uid) fail("Ask another administrator to change your access.");
    robot.members = robot.members || {};
    if (operation === "setMember") {
      if (!["admin", "member"].includes(payload.role)) fail("Invalid member role.");
      robot.members[target.uid] = {role: payload.role, email: target.email};
    } else {
      delete robot.members[target.uid];
    }
    robot.memberIndexRevision = robot.memberIndexRevision || {};
    robot.memberIndexRevision[target.uid] = revision;
  } else if (operation === "putAction" || operation === "deleteAction" ||
             operation === "putAct" || operation === "deleteAct") {
    const isAction = operation.endsWith("Action");
    const isDelete = operation.startsWith("delete");
    const key = isAction ? "actions" : "acts";
    const items = list(config[key]);
    const index = payload.index;
    if (!integer(index, isDelete ? 0 : -1, 5) ||
        (index === -1 ? items.length >= 6 : index >= items.length)) fail("Item index is invalid.");
    const previous = index < 0 ? null : items[index];
    if (previous) {
      if (previous.name !== payload.expectedName) fail("The item changed; reload and try again.");
      canChange(previous, robot, uid, role);
    }
    if (isDelete) {
      if (isAction && list(config.acts).some((act) =>
        list(act.steps).some((step) => step.actionName === previous.name))) {
        fail("Remove this action from its Acts before deleting it.");
      }
      const playground = config.playground || {};
      if (!isAction && (list(playground.buttons).some((button) => button.type === 3 && button.actName === previous.name) ||
          list(playground.dpadBindings).some((binding) => binding.type === 3 && binding.actionName === previous.name))) {
        fail("Unassign this Act from the Playground before deleting it.");
      }
      items.splice(index, 1);
    } else {
      const item = payload.item;
      if (isAction) {
        validateAction(item, config, index);
        for (const phase of ["enter", "loop", "exit"]) {
          for (const command of item[phase]) {
            if (command.type === "face" && !robot.faceMeta?.[`slot${command.target}`]) {
              fail("Save the selected face before adding it to an action.");
            }
          }
        }
      } else validateAct(item, config, index);
      const saved = isAction ? {
        name: item.name, gestureFace: item.gestureFace,
        ...Object.fromEntries(["enter", "loop", "exit"].map((phase) => [phase, item[phase].map((command) =>
          command.type === "joint" ? {type: command.type, target: command.target, angle: command.angle,
            speed: command.speed, blocking: command.blocking} : {type: command.type, target: command.target})])),
      } : {name: item.name, steps: item.steps.map(({actionName, loopCount, runEnter, runExit}) =>
        ({actionName, loopCount, runEnter, runExit}))};
      saved.createdBy = previous?.createdBy || (previous ? robot.ownerUid : uid);
      if (index === -1) items.push(saved);
      else items[index] = saved;
    }
    config[key] = items;
    robot.config = config;
  } else if (operation === "saveFace" || operation === "deleteFace") {
    const slot = operation === "saveFace" ? payload.face?.slot : payload.slot;
    if (!integer(slot, 0, 5)) fail("Invalid face slot.");
    const key = `slot${slot}`;
    const previous = robot.faceMeta?.[key];
    if ((previous?.revision || null) !== (payload.expectedRevision || null)) {
      fail("The face changed; reload and try again.");
    }
    if (previous) canChange(previous, robot, uid, role);
    if (operation === "deleteFace") {
      if (!previous) fail("Face not found.");
      if (list(config.actions).some((action) => ["enter", "loop", "exit"].some((phase) =>
        list(action[phase]).some((command) => command.type === "face" && command.target === slot)))) {
        fail("Remove this face from its actions before deleting it.");
      }
      delete robot.faceMeta[key];
      if (robot.faceData) delete robot.faceData[key];
    } else {
      validateFace(payload.face);
      const face = payload.face;
      const frames = {};
      face.frames.forEach((frame, index) => {
        frames[`frame${index}`] = frame;
      });
      robot.faceMeta = robot.faceMeta || {};
      robot.faceData = robot.faceData || {};
      robot.faceMeta[key] = {name: face.name.trim(), revision, counts: face.counts,
        durations: face.durations, createdBy: previous?.createdBy || (previous ? robot.ownerUid : uid)};
      robot.faceData[key] = frames;
      result = {ok: true, revision};
    }
  } else if (operation === "setConfig") {
    requireAdmin(role);
    if (!["settings", "playground/dpadBindings", "playground/buttons"].includes(payload.path)) {
      fail("Invalid settings path.");
    }
    if (payload.path === "settings") config.settings = validateSettings(payload.value);
    else {
      config.playground = config.playground || {};
      config.playground[payload.path.split("/")[1]] = validatePlayground(payload.path, payload.value, config);
    }
    robot.config = config;
  } else fail("Unknown operation.");
  return {robot, result};
}

module.exports = {mutateRobot};
