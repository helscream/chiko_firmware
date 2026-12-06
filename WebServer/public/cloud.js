(function () {
  const nativeFetch = window.fetch.bind(window);
  const defaultSettings = {
    timezoneOffsetMinutes: 0,
    daylightOffsetMinutes: 0,
    batteryMinVoltage: 3.3,
    maxJointSpeedDegreesPerSecond: 300,
    jointMaxAngles: [90, 90, 90, 90],
    powerButtonStopEnabled: true,
    powerButtonSleepEnabled: true,
    powerButtonHoldSeconds: 8,
  };
  const defaultButtons = [
    { label: "Happy", type: 2, actionName: "", actName: "", eyeTarget: 5 },
    { label: "Sleepy", type: 2, actionName: "", actName: "", eyeTarget: 6 },
    { label: "Blink", type: 2, actionName: "", actName: "", eyeTarget: 7 },
  ];
  const directions = ["forward", "left", "right", "backward"];
  const defaultBindings = directions.map(() => ({ type: 0, actionName: "" }));
  let user = null;
  let authResolved = false;
  let resolveAuth;
  const authReady = new Promise((resolve) => {
    resolveAuth = resolve;
  });
  let root = null;
  let robotIds = [];
  let authGeneration = 0;

  const brandMarkup = `<a class="chiko-brand" href="/" aria-label="Chikobot home">
    <span class="chiko-brand-icon" aria-hidden="true"><span></span><span></span></span><span>Chikobot</span></a>`;
  const gate = document.createElement("section");
  gate.id = "chiko-auth-gate";
  gate.innerHTML = `
    <form id="chiko-login">
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <h1>Chikobot Cloud</h1>
      <p id="chiko-login-intro">Sign in to manage your robots.</p>
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <label id="chiko-confirm-label" hidden>Confirm password<input name="confirmPassword" type="password" autocomplete="new-password"></label>
      <button id="chiko-email-submit" type="submit">Sign in</button>
      <button id="chiko-google-sign-in" class="chiko-secondary" type="button">Continue with Google</button>
      <button id="chiko-toggle-account" class="chiko-link" type="button">Create an account</button>
      <p id="chiko-login-error" role="status"></p>
      <small>Robot credentials are managed separately.</small>
    </form>
    <form id="chiko-claim-robot" hidden>
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <h1>Add a robot</h1>
      <p>Double-tap the robot’s back to display its robot ID, then enter it below.</p>
      <p class="chiko-claim-warning">Anyone who sees the ID can claim an unlinked robot. Only share it with the person who should own it.</p>
      <label>Robot ID<input name="robotId" autocomplete="off" autocapitalize="none"
        spellcheck="false" pattern="[A-Za-z0-9_-]{20,128}" required></label>
      <button type="submit">Link robot</button>
      <button id="chiko-claim-back" class="chiko-secondary" type="button">Sign out</button>
      <p id="chiko-claim-error" role="status"></p>
    </form>
    <div id="chiko-loading" hidden>
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <h1>Chikobot Cloud</h1>
      <p id="chiko-loading-status" role="status">Loading your robots...</p>
      <button id="chiko-retry" type="button" hidden>Retry</button>
      <button id="chiko-loading-sign-out" type="button">Sign out</button>
    </div>`;
  const gateStyle = document.createElement("style");
  gateStyle.textContent = `
    #chiko-auth-gate{position:fixed;inset:0;z-index:10000;display:flex;overflow-y:auto;
      padding:16px;background:var(--overlay);color:var(--text);font:16px system-ui,sans-serif}
    #chiko-auth-gate[hidden]{display:none}
    #chiko-login,#chiko-claim-robot,#chiko-loading{width:min(100%,420px);margin:auto;padding:24px;border:1px solid var(--border);
      border-radius:20px;background:var(--surface);box-shadow:var(--shadow)}
    #chiko-login h1,#chiko-claim-robot h1,#chiko-loading h1{margin-top:0}
    .chiko-auth-brand{margin-bottom:20px}
    #chiko-login p,#chiko-login small,#chiko-claim-robot p,#chiko-loading p{color:var(--muted);line-height:1.5}
    #chiko-claim-robot .chiko-claim-warning{color:var(--warning)}
    #chiko-login label,#chiko-claim-robot label{display:block;margin:14px 0}
    #chiko-login input,#chiko-claim-robot input{display:block;width:100%;margin-top:6px;padding:12px;
      border:1px solid var(--border);border-radius:10px;background:var(--bg);color:var(--text);font:inherit}
    #chiko-login button,#chiko-claim-robot button,#chiko-loading button{width:100%;min-height:48px;padding:12px;border:0;border-radius:10px;
      background:var(--primary);color:var(--primary-text);font:inherit;font-weight:700}
    #chiko-login button + button,#chiko-claim-robot button + button{margin-top:10px}
    #chiko-login button.chiko-secondary,#chiko-claim-robot button.chiko-secondary{border:1px solid var(--border);background:var(--control);color:var(--text)}
    #chiko-login button.chiko-link{background:transparent;color:var(--link)}
    #chiko-login button:disabled{opacity:.6;cursor:wait}
    #chiko-loading button + button{margin-top:10px}
    #chiko-login-error,#chiko-claim-error{color:var(--routine-exit)!important}
    #chiko-account-bar{display:flex;align-items:center;flex-wrap:wrap;gap:8px;
      width:min(100% - 28px,1200px);margin:14px auto 0;padding:10px;
      border:1px solid var(--border-subtle);border-radius:14px;
      background:var(--surface);color:var(--muted);font:14px system-ui,sans-serif}
    #chiko-account-bar[hidden]{display:none}
    #chiko-account-email{min-width:0;flex:1 1 140px;overflow-wrap:anywhere}
    #chiko-account-bar button,#chiko-robot-select{min-height:30px;padding:4px 8px;
      max-width:100%;width:auto;border:1px solid var(--border);border-radius:8px;
      background:var(--control);color:var(--text);font:inherit}
    @media(max-width:600px){#chiko-account-bar button,#chiko-robot-select{min-height:44px}}
  `;
  document.head.appendChild(gateStyle);
  document.body.prepend(gate);

  const accountBar = document.createElement("div");
  accountBar.id = "chiko-account-bar";
  accountBar.hidden = true;
  accountBar.innerHTML = `${brandMarkup}<span id="chiko-account-email"></span>
    <select id="chiko-robot-select" aria-label="Select robot"></select>
    <button id="chiko-add-robot" type="button">Add robot</button>
    <button id="chiko-sign-out" type="button">Sign out</button>`;
  document.body.insertBefore(accountBar, document.querySelector("main"));

  function jsonResponse(body, status) {
    return new Response(JSON.stringify(body), {
      status: status || 200,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  }

  function errorResponse(message, status) {
    return jsonResponse({ error: message }, status);
  }

  function parseFormBody(init) {
    const body = init && init.body;
    if (body instanceof URLSearchParams) {
      return Object.fromEntries(body.entries());
    }
    if (typeof body === "string") {
      return Object.fromEntries(new URLSearchParams(body).entries());
    }
    return {};
  }

  function getSettings(config) {
    return { ...defaultSettings, ...(config.settings || {}) };
  }

  async function getConfig() {
    const snapshot = await root.child("config").once("value");
    return snapshot.val() || {};
  }

  async function getState() {
    const snapshot = await root.child("state").once("value");
    return snapshot.val() || {};
  }

  async function saveConfigPart(name, value) {
    await root.child(`config/${name}`).set(value);
  }

  function parseRoutine(value) {
    if (!value) return [];
    return value.split(";").map((source) => {
      const fields = source.split(":");
      if (fields[0] === "j" && fields.length === 5) {
        const target = Number(fields[1]);
        const angle = Number(fields[2]);
        const speed = Number(fields[3]);
        const blocking = Number(fields[4]);
        if (![target, angle, speed, blocking].every(Number.isInteger) ||
            target < 0 || target > 3 || angle < -90 || angle > 90 ||
            speed < 1 || speed > 100 || (blocking !== 0 && blocking !== 1)) {
          throw new Error("Invalid joint command in action routine.");
        }
        return { type: "joint", target, angle, speed, blocking: blocking === 1 };
      }
      if (fields[0] === "e" && fields.length === 2) {
        const target = Number(fields[1]);
        if (!Number.isInteger(target) || target < 0 || target > 7) {
          throw new Error("Invalid eye command in action routine.");
        }
        return { type: "eyes", target };
      }
      if (fields[0] === "f" && fields.length === 2) {
        const target = Number(fields[1]);
        if (!Number.isInteger(target) || target < 0 || target >= 6) {
          throw new Error("Invalid face slot in action routine.");
        }
        return { type: "face", target };
      }
      throw new Error("Invalid action routine command.");
    });
  }

  function parseActSteps(value) {
    if (!value) throw new Error("An Act needs at least one action step.");
    return value.split(";").map((source) => {
      const fields = source.split(":");
      const loopCount = Number(fields[1]);
      const runEnter = Number(fields[2]);
      const runExit = Number(fields[3]);
      if (fields.length !== 4 || !fields[0] ||
          ![loopCount, runEnter, runExit].every(Number.isInteger) ||
          loopCount < 0 || loopCount > 100 ||
          (runEnter !== 0 && runEnter !== 1) ||
          (runExit !== 0 && runExit !== 1)) {
        throw new Error("Invalid Act step.");
      }
      return {
        actionName: fields[0],
        loopCount,
        runEnter: runEnter === 1,
        runExit: runExit === 1,
      };
    });
  }

  async function sendCommand(command, timeoutMilliseconds) {
    const commandRef = root.child("commands").push();
    const resultRef = root.child(`results/${commandRef.key}`);
    const payload = {
      ...command,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30000,
    };
    await commandRef.set(payload);
    return new Promise((resolve, reject) => {
      let completed = false;
      const finish = async (error, result) => {
        if (completed) return;
        completed = true;
        clearTimeout(timeout);
        resultRef.off("value", onResult);
        try {
          await resultRef.remove();
        } catch (cleanupError) {
          console.warn("Could not remove command result:", cleanupError);
        }
        if (error) reject(error);
        else resolve(result);
      };
      const onResult = (snapshot) => {
        const result = snapshot.val();
        if (!result) return;
        if (result.ok) finish(null, result);
        else finish(new Error(result.error || "Robot rejected the command."));
      };
      const timeout = setTimeout(async () => {
        try {
          await commandRef.remove();
        } catch (cleanupError) {
          console.warn("Could not cancel expired command:", cleanupError);
        }
        finish(new Error("Robot did not confirm the command. It may have run; check the robot before retrying."));
      }, timeoutMilliseconds || 20000);
      resultRef.on("value", onResult, (error) => finish(error));
    });
  }

  async function runAction(index) {
    const config = await getConfig();
    const action = (config.actions || [])[index];
    if (!action) throw new Error("Action not found.");
    return sendCommand({ type: "runAction", name: action.name });
  }

  async function runAct(index) {
    const config = await getConfig();
    const act = (config.acts || [])[index];
    if (!act) throw new Error("Act not found.");
    return sendCommand({ type: "runAct", name: act.name });
  }

  function validateAction(action, actions, index) {
    if (!action.name || action.name.length > 24 ||
        !/^[A-Za-z0-9 _-]+$/.test(action.name)) {
      throw new Error("Action name must use letters, numbers, spaces, - or _ (max 24).");
    }
    if (actions.some((saved, savedIndex) =>
      savedIndex !== index && saved.name === action.name)) {
      throw new Error("Action names must be unique.");
    }
    const limits = getSettings(configCache).jointMaxAngles;
    if (action.gestureFace >= 0 &&
        actions.some((saved, savedIndex) =>
          savedIndex !== index && saved.gestureFace === action.gestureFace)) {
      throw new Error("Each double-tap gesture can only be assigned once.");
    }
    if (action.gestureFace === 4) {
      throw new Error("Back is reserved for displaying the robot ID.");
    }
    ["enter", "loop", "exit"].forEach((routine) => {
      if (action[routine].length > 12) {
        throw new Error("Each routine is limited to 12 commands.");
      }
      action[routine].forEach((command) => {
        if (command.type === "joint" &&
            Math.abs(command.angle) > Number(limits[command.target] ?? 90)) {
          throw new Error("A joint command exceeds its configured angle limit.");
        }
      });
    });
  }

  let configCache = {};

  async function updateAction(form) {
    const config = await getConfig();
    configCache = config;
    const actions = (config.actions || []).slice();
    const index = Number(form.index);
    if (!Number.isInteger(index) || index < -1 ||
        index >= 6 || (index === -1 && actions.length >= 6) ||
        (index >= actions.length)) {
      throw new Error("Action list is full or index is invalid.");
    }
    const action = {
      name: form.name.trim(),
      gestureFace: Number(form.gesture),
      enter: parseRoutine(form.enter),
      loop: parseRoutine(form.loop),
      exit: parseRoutine(form.exit),
    };
    if (!Number.isInteger(action.gestureFace) ||
        action.gestureFace < -1 || action.gestureFace > 5) {
      throw new Error("Invalid double-tap gesture.");
    }
    validateAction(action, actions, index);
    const faceMeta = (await root.child("faceMeta").once("value")).val() || {};
    for (const phase of ["enter", "loop", "exit"]) {
      for (const command of action[phase]) {
        if (command.type === "face" && !faceMeta[`slot${command.target}`]) {
          throw new Error("Save the selected face before adding it to an action.");
        }
      }
    }
    if (index === -1) actions.push(action);
    else actions[index] = action;
    await saveConfigPart("actions", actions);
    return { ok: true };
  }

  async function deleteAction(form) {
    const config = await getConfig();
    const actions = (config.actions || []).slice();
    const index = Number(form.index);
    if (!Number.isInteger(index) || index < 0 || index >= actions.length) {
      throw new Error("Invalid action index.");
    }
    if ((config.acts || []).some((act) =>
      (act.steps || []).some((step) =>
        step.actionName === actions[index].name))) {
      throw new Error("Remove this action from its Acts before deleting it.");
    }
    actions.splice(index, 1);
    await saveConfigPart("actions", actions);
    return { ok: true };
  }

  async function updateAct(form) {
    const config = await getConfig();
    configCache = config;
    const acts = (config.acts || []).slice();
    const index = Number(form.index);
    if (!Number.isInteger(index) || index < -1 ||
        index >= 6 || (index === -1 && acts.length >= 6) ||
        index >= acts.length) {
      throw new Error("Act list is full or index is invalid.");
    }
    const act = { name: form.name.trim(), steps: parseActSteps(form.steps) };
    if (!act.name || act.name.length > 24 ||
        !/^[A-Za-z0-9 _-]+$/.test(act.name)) {
      throw new Error("Act name must use letters, numbers, spaces, - or _ (max 24).");
    }
    if (act.steps.length > 12 ||
        act.steps.some((step) =>
          !(config.actions || []).some((action) => action.name === step.actionName))) {
      throw new Error("Act steps must refer to saved actions (max 12 steps).");
    }
    if (acts.some((saved, savedIndex) =>
      savedIndex !== index && saved.name === act.name)) {
      throw new Error("Act names must be unique.");
    }
    if (index === -1) acts.push(act);
    else acts[index] = act;
    await saveConfigPart("acts", acts);
    return { ok: true };
  }

  async function deleteAct(form) {
    const config = await getConfig();
    const acts = (config.acts || []).slice();
    const index = Number(form.index);
    if (!Number.isInteger(index) || index < 0 || index >= acts.length) {
      throw new Error("Invalid Act index.");
    }
    const playground = config.playground || {};
    const usedAsButton = (playground.buttons || []).some((button) =>
      button.type === 3 && button.actName === acts[index].name);
    const usedAsDirection = (playground.dpadBindings || []).some((binding) =>
      binding.type === 3 && binding.actionName === acts[index].name);
    if (usedAsButton || usedAsDirection) {
      throw new Error("Unassign this Act from the Playground before deleting it.");
    }
    acts.splice(index, 1);
    await saveConfigPart("acts", acts);
    return { ok: true };
  }

  async function getButtonRun(index) {
    const config = await getConfig();
    const button = (config.playground?.buttons || defaultButtons)[index];
    if (!button || button.type === 0) {
      throw new Error("Custom button is disabled.");
    }
    if (button.type === 1) {
      const actionIndex = (config.actions || []).findIndex((action) =>
        action.name === button.actionName);
      return runAction(actionIndex);
    }
    if (button.type === 2) {
      return sendCommand({ type: "eye", target: Number(button.eyeTarget) });
    }
    if (button.type === 3) {
      const actIndex = (config.acts || []).findIndex((act) =>
        act.name === button.actName);
      return runAct(actIndex);
    }
    throw new Error("Unsupported custom button action.");
  }

  async function apiRequest(path, init) {
    await authReady;
    if (!user) return errorResponse("Sign in to control your robot.", 401);
    if (!root) return errorResponse("Link or select a robot before using this page.", 409);
    const method = (init && init.method || "GET").toUpperCase();
    const form = parseFormBody(init);
    const config = await getConfig();
    const state = await getState();
    const settings = getSettings(config);

    try {
      if (path === "/api/faces" && method === "GET") {
        const meta = (await root.child("faceMeta").once("value")).val() || {};
        const faces = Array.from({ length: 6 }, (_, slot) => {
          const face = meta[`slot${slot}`];
          return face ? {
            slot, ...face,
            synced: state.faceRevisions?.[`slot${slot}`] === face.revision,
          } : null;
        });
        return jsonResponse({ faces });
      }
      if (path === "/api/faces/load" && method === "POST") {
        const slot = Number(form.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
          throw new Error("Invalid face slot.");
        const key = `slot${slot}`;
        const meta = (await root.child(`faceMeta/${key}`).once("value")).val();
        const frames = (await root.child(`faceData/${key}`).once("value")).val();
        const latest = (await root.child(`faceMeta/${key}`).once("value")).val();
        if (!meta || !frames || !latest || latest.revision !== meta.revision)
          throw new Error("Face is missing or changed while loading; try again.");
        return jsonResponse({ meta, frames });
      }
      if (path === "/api/faces/save" && method === "POST") {
        const face = JSON.parse(form.face || "null");
        if (!face || !Number.isInteger(face.slot) || face.slot < 0 || face.slot >= 6 ||
            typeof face.name !== "string" || !face.name.trim() || face.name.trim().length > 24 ||
            !Array.isArray(face.counts) || face.counts.length !== 3 ||
            face.counts.some((count) => !Number.isInteger(count) || count < 0 || count > 8) ||
            face.counts[0] + face.counts[1] === 0)
          throw new Error("Invalid face name or frame counts.");
        const total = face.counts.reduce((sum, count) => sum + count, 0);
        if (!Array.isArray(face.durations) || face.durations.length !== total ||
            face.durations.some((duration) => !Number.isInteger(duration) || duration < 20 || duration > 60000) ||
            !Array.isArray(face.frames) || face.frames.length !== total ||
            face.frames.some((frame) => typeof frame !== "string" || !frame.length ||
              frame.length > 1376 || !/^[A-Za-z0-9+/]*={0,2}$/.test(frame)))
          throw new Error("Invalid face frames or durations.");
        const key = `slot${face.slot}`;
        const revision = root.child("faceMeta").push().key;
        const frames = {};
        face.frames.forEach((frame, index) => { frames[`frame${index}`] = frame; });
        await root.update({
          [`faceMeta/${key}`]: { name: face.name.trim(), revision,
            counts: face.counts, durations: face.durations },
          [`faceData/${key}`]: frames,
        });
        return jsonResponse({ ok: true, revision });
      }
      if (path === "/api/faces/delete" && method === "POST") {
        const slot = Number(form.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
          throw new Error("Invalid face slot.");
        if ((config.actions || []).some((action) =>
          ["enter", "loop", "exit"].some((phase) =>
            (action[phase] || []).some((command) =>
              command.type === "face" && command.target === slot)))) {
          throw new Error("Remove this face from its actions before deleting it.");
        }
        await root.update({ [`faceMeta/slot${slot}`]: null, [`faceData/slot${slot}`]: null });
        return jsonResponse({ ok: true });
      }
      if (path === "/api/faces/run" && method === "POST") {
        const slot = Number(form.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
          throw new Error("Invalid face slot.");
        const face = (await root.child(`faceMeta/slot${slot}`).once("value")).val();
        if (!face) throw new Error("Face not found.");
        await sendCommand({ type: "runFace", slot, revision: face.revision });
        return jsonResponse({ ok: true });
      }
      if (path === "/api/faces/stop" && method === "POST") {
        await sendCommand({ type: "stopFace" });
        return jsonResponse({ ok: true });
      }
      if (path === "/api/status" && method === "GET") {
        return jsonResponse({
          time: new Date().toLocaleTimeString([], {
            hour: "2-digit", minute: "2-digit", hour12: false,
          }),
          timeValid: Boolean(state.lastSeen),
          batteryAvailable: Boolean(state.batteryAvailable),
          batteryVoltage: Number(state.batteryVoltage || 0),
          batteryThreshold: settings.batteryMinVoltage,
          charging: Boolean(state.charging),
          wifiMode: state.wifiMode || "offline",
          wifiConnected: Boolean(state.wifiConnected),
          wifiSignalAvailable: Boolean(state.wifiConnected),
          rssi: Number(state.rssi || -127),
          clients: 0,
          ip: state.ip || "unavailable",
        });
      }
      if (path === "/api/time" && method === "POST") {
        const epochMilliseconds = Number(form.epochMilliseconds);
        const timezoneOffsetMinutes = Number(form.timezoneOffsetMinutes);
        const daylightOffsetMinutes = Number(form.daylightOffsetMinutes);
        if (!Number.isFinite(epochMilliseconds) ||
            !Number.isInteger(timezoneOffsetMinutes) ||
            !Number.isInteger(daylightOffsetMinutes)) {
          return errorResponse("Invalid time settings.", 400);
        }
        await saveConfigPart("settings", {
          ...settings, timezoneOffsetMinutes, daylightOffsetMinutes,
        });
        await sendCommand({ type: "syncTime", epochMilliseconds });
        return jsonResponse({ ok: true });
      }
      if (path === "/api/remote" && method === "POST") {
        if (!["forward", "backward", "left", "right", "stop"].includes(form.direction)) {
          return errorResponse("Invalid direction.", 400);
        }
        await sendCommand({ type: "remote", direction: form.direction });
        return jsonResponse({ ok: true, queued: true }, 202);
      }
      if (path === "/api/joints/status" && method === "GET") {
        return jsonResponse({ enabled: Boolean(state.jointsEnabled) });
      }
      if (path === "/api/joints/power" && method === "POST") {
        if (form.enabled !== "0" && form.enabled !== "1") {
          return errorResponse("enabled must be 0 or 1.", 400);
        }
        await sendCommand({ type: "jointPower", enabled: form.enabled === "1" });
        return jsonResponse({ ok: true, enabled: form.enabled === "1" });
      }
      if (path === "/api/actions" && method === "GET") {
        return jsonResponse({
          actions: config.actions || [],
          runningIndex: Number(state.runningIndex ?? -1),
          runningActIndex: Number(state.runningActIndex ?? -1),
        });
      }
      if (path === "/api/actions/status" && method === "GET") {
        return jsonResponse({
          runningIndex: Number(state.runningIndex ?? -1),
          runningActIndex: Number(state.runningActIndex ?? -1),
        });
      }
      if (path === "/api/actions" && method === "POST") {
        return jsonResponse(await updateAction(form));
      }
      if (path === "/api/actions/delete" && method === "POST") {
        return jsonResponse(await deleteAction(form));
      }
      if (path === "/api/actions/run" && method === "POST") {
        const result = await runAction(Number(form.index));
        return jsonResponse({ ok: true, stopping: false, ...result }, 202);
      }
      if (path === "/api/actions/stop" && method === "POST") {
        const result = await sendCommand({ type: "stopAction" });
        return jsonResponse({ ok: true, stopping: true, ...result }, 202);
      }
      if (path === "/api/acts" && method === "GET") {
        return jsonResponse({
          acts: config.acts || [],
          runningIndex: Number(state.runningActIndex ?? -1),
          runningActionIndex: Number(state.runningActionIndex ?? -1),
        });
      }
      if (path === "/api/acts/status" && method === "GET") {
        return jsonResponse({
          runningIndex: Number(state.runningActIndex ?? -1),
          runningActionIndex: Number(state.runningActionIndex ?? -1),
        });
      }
      if (path === "/api/acts" && method === "POST") {
        return jsonResponse(await updateAct(form));
      }
      if (path === "/api/acts/delete" && method === "POST") {
        return jsonResponse(await deleteAct(form));
      }
      if (path === "/api/acts/run" && method === "POST") {
        const result = await runAct(Number(form.index));
        return jsonResponse({ ok: true, stopping: false, ...result }, 202);
      }
      if (path === "/api/playground/dpad" && method === "GET") {
        return jsonResponse({
          bindings: config.playground?.dpadBindings || defaultBindings,
        });
      }
      if (path === "/api/playground/dpad" && method === "POST") {
        const actions = config.actions || [];
        const acts = config.acts || [];
        const bindings = directions.map((_, index) => {
          const type = Number(form[`type${index}`]);
          const actionName = form[`actionName${index}`] || "";
          if (![0, 1, 3].includes(type) ||
              (type !== 0 && !actionName) ||
              (type === 1 && !actions.some((action) => action.name === actionName)) ||
              (type === 3 && !acts.some((act) => act.name === actionName))) {
            throw new Error("Invalid direction pad binding.");
          }
          return { type, actionName };
        });
        await saveConfigPart("playground/dpadBindings", bindings);
        return jsonResponse({ ok: true });
      }
      if (path === "/api/playground/buttons" && method === "GET") {
        return jsonResponse({
          buttons: config.playground?.buttons || defaultButtons,
        });
      }
      if (path === "/api/playground/buttons" && method === "POST") {
        const buttons = [0, 1, 2].map((index) => {
          const type = Number(form[`type${index}`]);
          const label = form[`label${index}`] || "";
          const eyeTarget = Number(form[`eyeTarget${index}`]);
          if (!label.trim() || label.length > 24 ||
              ![0, 1, 2, 3].includes(type) ||
              !Number.isInteger(eyeTarget) || eyeTarget < 0 || eyeTarget > 7 ||
              (type === 1 && !(config.actions || []).some((action) =>
                action.name === (form[`actionName${index}`] || ""))) ||
              (type === 3 && !(config.acts || []).some((act) =>
                act.name === (form[`actName${index}`] || "")))) {
            throw new Error("Invalid custom button settings.");
          }
          return {
            label,
            type,
            actionName: type === 1 ? form[`actionName${index}`] || "" : "",
            actName: type === 3 ? form[`actName${index}`] || "" : "",
            eyeTarget,
          };
        });
        await saveConfigPart("playground/buttons", buttons);
        return jsonResponse({ ok: true });
      }
      if (path === "/api/playground/buttons/run" && method === "POST") {
        const index = Number(form.index);
        if (!Number.isInteger(index) || index < 0 || index > 2) {
          return errorResponse("Invalid custom button index.", 400);
        }
        await getButtonRun(index);
        return jsonResponse({ ok: true });
      }
      if (path === "/api/settings" && method === "GET") {
        return jsonResponse({
          ...settings,
          robotName: state.robotName || "Chikobot",
          wifiBootMode: 0,
          captivePortalEnabled: false,
          apOpen: false,
          stationSsid: "",
        });
      }
      if (path === "/api/settings" && method === "POST") {
        const jointMaxAngles = [
          "leftFootMaxAngle", "rightFootMaxAngle",
          "leftLegMaxAngle", "rightLegMaxAngle",
        ].map((name) => Number(form[name]));
        if (jointMaxAngles.some((angle) =>
          !Number.isInteger(angle) || angle < 0 || angle > 90)) {
          return errorResponse("Joint angle limits must be 0 to 90 degrees.", 400);
        }
        const nextSettings = {
          timezoneOffsetMinutes: Number(form.timezoneOffsetMinutes),
          daylightOffsetMinutes: Number(form.daylightOffsetMinutes),
          batteryMinVoltage: Number(form.batteryMinVoltage),
          maxJointSpeedDegreesPerSecond: Number(form.maxJointSpeedDegreesPerSecond),
          jointMaxAngles,
          powerButtonStopEnabled: form.powerButtonStopEnabled === "1",
          powerButtonSleepEnabled: form.powerButtonSleepEnabled === "1",
          powerButtonHoldSeconds: Number(form.powerButtonHoldSeconds),
        };
        if (!Number.isInteger(nextSettings.timezoneOffsetMinutes) ||
            nextSettings.timezoneOffsetMinutes < -720 ||
            nextSettings.timezoneOffsetMinutes > 840 ||
            !Number.isInteger(nextSettings.daylightOffsetMinutes) ||
            nextSettings.daylightOffsetMinutes < -120 ||
            nextSettings.daylightOffsetMinutes > 120 ||
            !Number.isFinite(nextSettings.batteryMinVoltage) ||
            nextSettings.batteryMinVoltage < 2.5 ||
            nextSettings.batteryMinVoltage > 4.2 ||
            !Number.isInteger(nextSettings.maxJointSpeedDegreesPerSecond) ||
            nextSettings.maxJointSpeedDegreesPerSecond < 100 ||
            nextSettings.maxJointSpeedDegreesPerSecond > 720 ||
            !Number.isInteger(nextSettings.powerButtonHoldSeconds) ||
            nextSettings.powerButtonHoldSeconds < 1 ||
            nextSettings.powerButtonHoldSeconds > 30) {
          return errorResponse("One or more settings are invalid.", 400);
        }
        await saveConfigPart("settings", nextSettings);
        return jsonResponse({ ok: true });
      }
      if (path === "/api/offsets" && method === "GET") {
        return jsonResponse(state.offsets || {
          "left-foot": 0, "left-leg": 0, "right-foot": 0, "right-leg": 0,
        });
      }
      if (path === "/api/offset/status" && method === "GET") {
        return jsonResponse({ pending: false, failed: false });
      }
      if (path === "/api/offset" && method === "POST") {
        const allowedSteps = [-10, -5, -2, -1, 1, 2, 5, 10];
        const step = Number(form.step);
        if (!["left-foot", "left-leg", "right-foot", "right-leg"].includes(form.joint) ||
            !allowedSteps.includes(step)) {
          return errorResponse("Invalid joint or offset step.", 400);
        }
        const offsets = state.offsets || {};
        const value = Math.max(-45, Math.min(45, Number(offsets[form.joint] || 0) + step));
        await sendCommand({ type: "offset", joint: form.joint, step });
        return jsonResponse({ ok: true, value }, 202);
      }
      return errorResponse("Not found.", 404);
    } catch (error) {
      return errorResponse(error.message || "Cloud request failed.", 409);
    }
  }

  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : input.url;
    const url = new URL(rawUrl, window.location.href);
    if (!url.pathname.startsWith("/api/")) {
      return nativeFetch(input, init);
    }
    return apiRequest(url.pathname, init);
  };

  if (!window.firebase || !firebase.apps || firebase.apps.length === 0) {
    gate.querySelector("#chiko-login-error").textContent =
      "Firebase is not initialized. Open this site through Firebase Hosting.";
    gate.hidden = false;
    return;
  }

  const auth = firebase.auth();
  auth.onAuthStateChanged(async (signedInUser) => {
    const generation = ++authGeneration;
    user = signedInUser;
    root = null;
    const loginForm = gate.querySelector("#chiko-login");
    const claimForm = gate.querySelector("#chiko-claim-robot");
    const loading = gate.querySelector("#chiko-loading");
    if (!user) {
      robotIds = [];
      gate.hidden = false;
      loginForm.hidden = false;
      claimForm.hidden = true;
      loading.hidden = true;
      accountBar.hidden = true;
      document.body.classList.add("cloud-locked");
    } else {
      loginForm.hidden = true;
      claimForm.hidden = true;
      loading.hidden = false;
      gate.hidden = false;
      document.body.classList.add("cloud-locked");
      gate.querySelector("#chiko-loading-status").textContent = "Loading your robots...";
      gate.querySelector("#chiko-retry").hidden = true;
      accountBar.hidden = false;
      accountBar.querySelector("#chiko-account-email").textContent =
        user.email || "Signed in";
      try {
        let timeout;
        const snapshot = await Promise.race([
          firebase.database().ref(`users/${user.uid}/robotIds`).once("value"),
          new Promise((resolve, reject) => {
            timeout = setTimeout(() => reject(new Error("Connection timed out. Check your internet and Firebase database configuration.")), 15000);
          }),
        ]).finally(() => clearTimeout(timeout));
        if (generation !== authGeneration) return;
        robotIds = Object.keys(snapshot.val() || {});
        const savedRobotId = window.localStorage.getItem(`chikoRobot:${user.uid}`);
        const selectedRobotId = robotIds.includes(savedRobotId)
          ? savedRobotId
          : (robotIds[0] || "");
        const selector = accountBar.querySelector("#chiko-robot-select");
        selector.replaceChildren();
        if (robotIds.length === 0) {
          const option = document.createElement("option");
          option.textContent = "No linked robots";
          option.value = "";
          selector.appendChild(option);
        } else {
          robotIds.forEach((robotId) => {
            const option = document.createElement("option");
            option.value = robotId;
            option.textContent = `Robot …${robotId.slice(-6)}`;
            option.title = robotId;
            selector.appendChild(option);
          });
          selector.value = selectedRobotId;
          window.localStorage.setItem(`chikoRobot:${user.uid}`, selectedRobotId);
          root = firebase.database().ref(`robots/${selectedRobotId}`);
        }
        selector.disabled = robotIds.length < 2;
        loading.hidden = true;
        claimForm.hidden = Boolean(selectedRobotId);
        gate.querySelector("#chiko-claim-back").textContent =
          selectedRobotId ? "Cancel" : "Sign out";
        gate.hidden = Boolean(selectedRobotId);
        document.body.classList.toggle("cloud-locked", !selectedRobotId);
        if (selectedRobotId && document.getElementById("cloud-status")) {
          loadDashboard();
        } else if (!selectedRobotId) {
          gate.querySelector("#chiko-claim-error").textContent =
            "No robots are linked to this account yet.";
        }
      } catch (error) {
        if (generation !== authGeneration) return;
        gate.hidden = false;
        document.body.classList.add("cloud-locked");
        gate.querySelector("#chiko-loading-status").textContent =
          `Unable to load your robot list: ${error.message}`;
        gate.querySelector("#chiko-retry").hidden = false;
      }
    }
    if (!authResolved) {
      authResolved = true;
      resolveAuth();
    }
  });

  gate.querySelector("#chiko-retry").addEventListener("click", () => window.location.reload());
  gate.querySelector("#chiko-loading-sign-out").addEventListener("click", async () => {
    try {
      await auth.signOut();
    } catch (error) {
      gate.querySelector("#chiko-loading-status").textContent =
        `Unable to sign out: ${error.message}`;
    }
  });

  const loginForm = gate.querySelector("#chiko-login");
  const emailSubmit = gate.querySelector("#chiko-email-submit");
  const googleButton = gate.querySelector("#chiko-google-sign-in");
  const toggleAccount = gate.querySelector("#chiko-toggle-account");
  const loginStatus = gate.querySelector("#chiko-login-error");
  let creatingAccount = false;

  function setLoginBusy(busy) {
    emailSubmit.disabled = busy;
    googleButton.disabled = busy;
    toggleAccount.disabled = busy;
  }

  function loginError(error) {
    switch (error.code) {
      case "auth/account-exists-with-different-credential":
        return "An account already uses this email with another sign-in method. Sign in using that method.";
      case "auth/email-already-in-use":
        return "An account already uses this email. Sign in instead.";
      case "auth/popup-closed-by-user":
        return "Google sign-in was cancelled.";
      case "auth/popup-blocked":
        return "Your browser blocked the Google sign-in window. Allow pop-ups and try again.";
      case "auth/operation-not-allowed":
        return "This sign-in method is not enabled. Contact the Firebase project administrator.";
      case "auth/unauthorized-domain":
        return "This website is not authorized for Firebase sign-in. Contact the project administrator.";
      default:
        return error.message || "Unable to sign in. Please try again.";
    }
  }

  toggleAccount.addEventListener("click", () => {
    creatingAccount = !creatingAccount;
    const password = loginForm.elements.password;
    const confirmation = loginForm.elements.confirmPassword;
    password.autocomplete = creatingAccount ? "new-password" : "current-password";
    if (creatingAccount) password.minLength = 6;
    else password.removeAttribute("minlength");
    confirmation.required = creatingAccount;
    confirmation.value = "";
    gate.querySelector("#chiko-confirm-label").hidden = !creatingAccount;
    gate.querySelector("#chiko-login-intro").textContent = creatingAccount
      ? "Create an account to link and manage your robots."
      : "Sign in to manage your robots.";
    emailSubmit.textContent = creatingAccount ? "Create account" : "Sign in";
    toggleAccount.textContent = creatingAccount ? "Already have an account? Sign in" : "Create an account";
    loginStatus.textContent = "";
  });

  loginForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    if (creatingAccount && form.get("password") !== form.get("confirmPassword")) {
      loginStatus.textContent = "Passwords do not match.";
      return;
    }
    setLoginBusy(true);
    loginStatus.textContent = creatingAccount ? "Creating account..." : "Signing in...";
    try {
      if (creatingAccount) {
        await auth.createUserWithEmailAndPassword(form.get("email"), form.get("password"));
      } else {
        await auth.signInWithEmailAndPassword(form.get("email"), form.get("password"));
      }
      window.location.reload();
    } catch (error) {
      loginStatus.textContent = loginError(error);
      setLoginBusy(false);
    }
  });

  googleButton.addEventListener("click", async () => {
    setLoginBusy(true);
    loginStatus.textContent = "Opening Google sign-in...";
    try {
      await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
      window.location.reload();
    } catch (error) {
      loginStatus.textContent = loginError(error);
      setLoginBusy(false);
    }
  });

  gate.querySelector("#chiko-claim-robot").addEventListener("submit", async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const error = gate.querySelector("#chiko-claim-error");
    const robotId = String(form.get("robotId") || "").trim();
    if (!user) {
      error.textContent = "Sign in before linking a robot.";
      return;
    }
    if (!/^[A-Za-z0-9_-]{20,128}$/.test(robotId)) {
      error.textContent = "Enter the robot ID shown on its display.";
      return;
    }
    error.textContent = "Checking robot ID...";
    try {
      const ownerRef = firebase.database().ref(`robots/${robotId}/ownerUid`);
      const result = await ownerRef.transaction(
        (currentOwner) => currentOwner == null ? user.uid : undefined,
        null,
        false,
      );
      if (!result.committed && result.snapshot.val() !== user.uid) {
        throw new Error("This robot is already linked to another account.");
      }
      await firebase.database().ref(`users/${user.uid}/robotIds/${robotId}`).set(true);
      window.localStorage.setItem(`chikoRobot:${user.uid}`, robotId);
      window.location.reload();
    } catch (claimError) {
      error.textContent = claimError.message || "Unable to link this robot.";
    }
  });

  gate.querySelector("#chiko-claim-back").addEventListener("click", async () => {
    if (root) {
      gate.hidden = true;
      gate.querySelector("#chiko-claim-robot").hidden = true;
      document.body.classList.remove("cloud-locked");
      return;
    }
    try {
      await auth.signOut();
    } catch (error) {
      gate.querySelector("#chiko-claim-error").textContent =
        `Unable to sign out: ${error.message}`;
    }
  });

  accountBar.querySelector("#chiko-add-robot").addEventListener("click", () => {
    gate.hidden = false;
    gate.querySelector("#chiko-login").hidden = true;
    gate.querySelector("#chiko-claim-robot").hidden = false;
    gate.querySelector("#chiko-claim-back").textContent = "Cancel";
    gate.querySelector("#chiko-claim-error").textContent = "";
  });
  accountBar.querySelector("#chiko-robot-select").addEventListener("change", (event) => {
    if (!user || !robotIds.includes(event.currentTarget.value)) return;
    window.localStorage.setItem(`chikoRobot:${user.uid}`, event.currentTarget.value);
    window.location.reload();
  });
  accountBar.querySelector("#chiko-sign-out").addEventListener("click", () => auth.signOut());

  async function loadDashboard() {
    const status = document.getElementById("cloud-status");
    const details = document.getElementById("cloud-details");
    if (!status || !details) return;
    try {
      const state = await getState();
      const online = state.lastSeen && Date.now() - Number(state.lastSeen) < 45000;
      status.textContent = online ? "Robot connected" : "Waiting for robot";
      status.dataset.online = online ? "true" : "false";
      status.parentElement.querySelector(".status-dot").classList.toggle("online", Boolean(online));
      details.textContent = online
        ? `${state.robotName || "Chikobot"} · ${state.ip || "Wi-Fi connected"} · ${state.jointsEnabled ? "Joints enabled" : "Joints disabled"}`
        : "Connect the robot to Wi-Fi and wait for its Firebase heartbeat.";
    } catch (error) {
      status.textContent = "Unable to load robot status";
      details.textContent = error.message;
    }
  }
})();
