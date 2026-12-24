(function () {
  const nativeFetch = window.fetch.bind(window);
  const defaultSettings = {
    timezoneOffsetMinutes: 60,
    daylightOffsetMinutes: 60,
    batteryMinVoltage: 3.3,
    maxJointSpeedDegreesPerSecond: 300,
    jointMaxAngles: [90, 90, 90, 90],
    powerButtonStopEnabled: true,
    powerButtonSleepEnabled: true,
    powerButtonOffHoldSeconds: 3,
    powerButtonOnHoldSeconds: 1,
    servoIdleSeconds: 30,
    statusLedEnabled: true,
    statusLedBrightnessPercent: 70,
    statusLedActivityEnabled: true,
    accelerometerRangeG: 2,
    accelerometerBandwidthCode: 12,
    accelerometerTapThreshold: 2,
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
  let stateListeners = [];
  let robotState = null;
  let stateError = "";
  let jointBusy = false;
  let jointTarget = null;
  let jointAwaitingUpdate = false;
  let jointTimer = null;
  let commandEnqueueBarrier = Promise.resolve();

  const brandMarkup = `<a class="chiko-brand" href="/" aria-label="Chikobot home">
    <img class="chiko-brand-icon" src="/assets/brand.svg" alt=""><img class="chiko-brand-title" src="/assets/chikobot-title.svg" alt=""></a>`;
  const gate = document.createElement("section");
  gate.id = "chiko-auth-gate";
  gate.innerHTML = `
    <form id="chiko-login" hidden aria-labelledby="chiko-login-intro">
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <p id="chiko-login-intro">Sign in to manage your robots.</p>
      <label>Email<input name="email" type="email" autocomplete="username" required></label>
      <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
      <label id="chiko-confirm-label" hidden>Confirm password<input name="confirmPassword" type="password" autocomplete="new-password"></label>
      <button id="chiko-email-submit" data-intent="proceed" type="submit">Sign in</button>
      <button id="chiko-toggle-account" class="chiko-link" data-intent="positive" type="button">Create an account</button>
      <p id="chiko-login-error" role="status"></p>
    </form>
    <form id="chiko-claim-robot" hidden>
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <h1>Add a robot</h1>
      <h2>Accept invitation</h2>
      <p>Enter the invitation code created by the robot admin.</p>
      <label>Invitation code<input name="inviteCode" autocomplete="off"
        autocapitalize="characters" spellcheck="false"
        pattern="[A-Z2-9]{10}" maxlength="10"></label>
      <button id="chiko-accept-invitation" data-intent="positive" type="button">Accept invitation</button>
      <h2>Link robot by ID</h2>
      <p>Double-tap the robot’s back to display its robot ID, then enter it below.</p>
      <p class="chiko-claim-warning">Anyone who sees the ID can claim an unlinked robot. Only share it with the person who should own it.</p>
      <label>Robot ID<input name="robotId" autocomplete="off" autocapitalize="none"
        spellcheck="false" pattern="[A-Za-z0-9_\\-]{20,128}" required></label>
      <button data-icon="link" data-intent="positive" type="submit">Link robot</button>
      <button id="chiko-claim-back" class="chiko-secondary" data-icon="signOut" type="button">Sign out</button>
      <p id="chiko-claim-error" role="status"></p>
    </form>
    <div id="chiko-loading">
      <div class="chiko-auth-brand">${brandMarkup}</div>
      <h1>Chikobot Cloud</h1>
      <p id="chiko-loading-status" role="status">Loading your robots...</p>
      <button id="chiko-retry" data-icon="retry" type="button" hidden>Retry</button>
      <button id="chiko-loading-sign-out" data-icon="signOut" type="button">Sign out</button>
    </div>`;
  const gateStyle = document.createElement("style");
  gateStyle.textContent = `
    #chiko-auth-gate{position:fixed;inset:0;z-index:10000;display:flex;overflow-y:auto;
      padding:16px;background:var(--overlay);color:var(--text);font:16px system-ui,sans-serif}
    #chiko-auth-gate[hidden]{display:none}
    #chiko-login,#chiko-claim-robot,#chiko-loading{width:min(100%,420px);margin:auto;padding:24px;border:1px solid var(--border);
      border-radius:20px;background:var(--surface);box-shadow:var(--shadow)}
    #chiko-claim-robot h2{margin:20px 0 6px;font-size:1rem}
    #chiko-claim-robot h2 + p{margin-top:0}
    #chiko-claim-robot #chiko-accept-invitation{margin-bottom:18px}
    #chiko-claim-robot h1,#chiko-loading h1{margin-top:0}
    .chiko-auth-brand{margin-bottom:20px}
    #chiko-login .chiko-auth-brand{display:flex;justify-content:center;margin:6px 0 16px}
    #chiko-login .chiko-brand{font-size:clamp(1.4rem,7vw,2rem);gap:12px}
    #chiko-login .chiko-brand-icon{width:52px;height:52px}
    #chiko-login p,#chiko-claim-robot p,#chiko-loading p{color:var(--muted);line-height:1.5}
    #chiko-login #chiko-login-intro{text-align:center;font-size:.9rem;margin:0 0 18px}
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
    #chiko-auth-gate button.chiko-icon{width:48px;height:48px;min-height:48px;padding:12px}
    #chiko-auth-gate button.chiko-icon + button.chiko-icon{margin:0 0 0 8px}
    #chiko-login-error,#chiko-claim-error{color:var(--routine-exit)!important}
  `;
  document.head.appendChild(gateStyle);
  document.body.prepend(gate);
  window.ChikoIcons.apply(gate);

  const accountBar = document.createElement("div");
  accountBar.id = "chiko-account-bar";
  accountBar.hidden = true;
  accountBar.innerHTML = `<div class="chiko-account-heading">${brandMarkup}
    <div class="chiko-account-actions">
      <div id="chiko-user-menu-wrap" class="chiko-user-menu-wrap">
        <button id="chiko-user-menu-button" type="button" aria-label="User menu" aria-haspopup="menu"
          aria-controls="chiko-user-menu" aria-expanded="false">
          <span id="chiko-user-avatar" class="chiko-user-avatar" aria-hidden="true"></span>
        </button>
        <div id="chiko-user-menu" role="menu" aria-label="User menu" hidden>
          <span id="chiko-user-menu-name" class="chiko-user-menu-name">User</span>
          <a href="/profile" role="menuitem">Modify profile</a>
          <a id="chiko-shop-admin-link" href="/shop-admin.html" role="menuitem" hidden>Shop admin portal</a>
          <a id="chiko-superuser-link" href="/super-admin.html" role="menuitem" hidden>Super-user portal</a>
          <p id="chiko-portal-status" class="chiko-portal-status" role="status" aria-live="polite"></p>
          <button id="chiko-add-robot" role="menuitem" type="button">Add robot</button>
          <button id="chiko-remove-robot" role="menuitem" type="button" hidden>Remove current robot</button>
          <button id="chiko-sign-out" role="menuitem" type="button">Log out</button>
        </div>
      </div>
    </div></div>
    <div class="chiko-dashboard-strip">
    <div class="chiko-dashboard-content">
    <nav id="chiko-nav" class="chiko-nav" aria-label="Dashboard navigation">
      <a href="/remote" data-page="remote"><span data-ui-icon="play"></span><span class="chiko-nav-label">Playground</span></a>
      <a href="/face-painter" data-page="face-painter"><span data-content-icon="faces"></span><span class="chiko-nav-label">Face Painter</span></a>
      <a href="/actions" data-page="actions"><span data-content-icon="actions"></span><span class="chiko-nav-label">Actions</span></a>
      <a href="/acts" data-page="acts"><span data-content-icon="acts"></span><span class="chiko-nav-label">Acts</span></a>
      <a href="/store" data-page="store"><span data-ui-icon="layers"></span><span class="chiko-nav-label">Store</span></a>
      <a href="/settings" data-page="settings"><span data-ui-icon="settings"></span><span class="chiko-nav-label">Settings</span></a>
    </nav>
    <section id="chiko-robot-status" aria-label="Robot status">
      <div id="chiko-robot-select-wrapper" title="Robot status: Connecting">
        <span id="chiko-online" aria-hidden="true" data-online="false"></span>
        <select id="chiko-robot-select" aria-label="Select robot. Robot status: Connecting"></select>
      </div>
      <span id="chiko-battery" class="chiko-status-item" role="img" tabindex="0" aria-label="Battery unavailable"></span>
      <span id="chiko-wifi" class="chiko-status-item" role="img" tabindex="0" aria-label="Wi-Fi unavailable"></span>
      <button id="chiko-joints" type="button" disabled aria-label="Joint power unavailable"></button>
    </section></div>
    <span id="chiko-status-message" class="chiko-status-message" role="status"></span></div>`;
  document.body.insertBefore(accountBar, document.querySelector("main"));
  window.ChikoIcons.apply(accountBar);

  function renderUserProfile(profile) {
    const name = typeof profile?.screenName === "string" && profile.screenName.trim()
      ? profile.screenName.trim() : (user?.displayName || "User");
    const menuName = accountBar.querySelector("#chiko-user-menu-name");
    const menuButton = accountBar.querySelector("#chiko-user-menu-button");
    menuName.textContent = name;
    menuButton.title = `User menu for ${name}`;
    menuButton.setAttribute("aria-label", `User menu for ${name}`);
    const avatar = accountBar.querySelector("#chiko-user-avatar");
    if (window.ChikoAvatar) window.ChikoAvatar.render(avatar, profile?.avatar);
  }

  const userMenuButton = accountBar.querySelector("#chiko-user-menu-button");
  const userMenu = accountBar.querySelector("#chiko-user-menu");
  const userMenuWrap = accountBar.querySelector("#chiko-user-menu-wrap");
  const shopAdminMenuLink = accountBar.querySelector("#chiko-shop-admin-link");
  const superUserMenuLink = accountBar.querySelector("#chiko-superuser-link");
  function setUserMenuOpen(open) {
    userMenu.hidden = !open;
    userMenuButton.setAttribute("aria-expanded", String(open));
  }
  setUserMenuOpen(false);
  userMenuButton.addEventListener("click", () => {
    setUserMenuOpen(userMenu.hidden);
  });
  window.addEventListener("click", (event) => {
    if (!userMenuWrap.contains || !userMenuWrap.contains(event.target)) setUserMenuOpen(false);
  });
  window.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !userMenu.hidden) {
      setUserMenuOpen(false);
      userMenuButton.focus();
    }
  });
  window.addEventListener("chiko:user-profile", (event) => renderUserProfile(event.detail || {}));
  async function updatePortalMenu(signedInUser, generation) {
    const [accountResult, tokenResult] = await Promise.all([
      firebase.database().ref(`users/${signedInUser.uid}`).once("value")
        .then((snapshot) => ({account: snapshot.val() || {}}), (error) => ({error})),
      typeof signedInUser.getIdTokenResult === "function"
        ? signedInUser.getIdTokenResult()
          .then((token) => ({claims: token.claims || {}}), (error) => ({error}))
        : Promise.resolve({claims: {}}),
    ]);
    if (generation !== authGeneration) return;
    const account = accountResult.account || {};
    const isSuperUser = account.superUser === true;
    superUserMenuLink.hidden = !isSuperUser;
    shopAdminMenuLink.hidden = !isSuperUser &&
      account.shopAdmin !== true && tokenResult.claims?.shopAdmin !== true;
    const error = accountResult.error || tokenResult.error;
    if (error) {
      accountBar.querySelector("#chiko-portal-status").textContent =
        `Unable to verify portal access: ${publicError(error, "Please try again.")}`;
    }
  }
  userMenu.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      setUserMenuOpen(false);
      userMenuButton.focus();
    }
  });

  const dashboardStrip = accountBar.querySelector(".chiko-dashboard-strip");
  window.ChikoLayout.bind(dashboardStrip, {
    visibilityTarget: accountBar,
    accountHeading: accountBar.querySelector(".chiko-account-heading"),
  });
  const statusMessage = accountBar.querySelector("#chiko-status-message");
  const pageStatuses = document.querySelectorAll('main [role="status"]');
  const portalStatus = accountBar.querySelector("#chiko-portal-status");
  window.ChikoStatus.observe(dashboardStrip, statusMessage,
    [...pageStatuses, portalStatus]);
  const page = window.location.pathname.replace(/\/$/, "").replace(/\.html$/, "").split("/").pop();
  const activePage = page === "calibration" ? "settings" : page;
  window.ChikoNavigation.bind(accountBar.querySelector("#chiko-nav"), {activePage});

  function stopStateListeners() {
    stateListeners.forEach(({ ref, callback }) => ref.off("value", callback));
    stateListeners = [];
    clearTimeout(jointTimer);
    robotState = null;
    stateError = "";
    jointBusy = false;
    jointTarget = null;
    jointAwaitingUpdate = false;
  }

  function hasFreshRobotState(state) {
    const lastSeen = Number(state?.lastSeen);
    if (!Number.isFinite(lastSeen) || lastSeen <= 0) return false;
    const age = Date.now() - lastSeen;
    return age >= -45000 && age < 45000;
  }

  function renderRobotStatus() {
    const state = robotState;
    const online = hasFreshRobotState(state);
    const onlineLabel = accountBar.querySelector("#chiko-online");
    const status = stateError ? "Status unavailable"
      : (online ? "Online" : (state ? "Offline · last reported" : "Offline"));
    onlineLabel.dataset.online = online && !stateError ? "true" : "false";
    const statusDescription = `Robot status: ${status}`;
    const selector = accountBar.querySelector("#chiko-robot-select");
    selector.setAttribute("aria-label", `Select robot. ${statusDescription}`);
    selector.title = statusDescription;
    accountBar.querySelector("#chiko-robot-select-wrapper").title = statusDescription;
    const lastReported = online ? "" : " (last reported)";
    const battery = accountBar.querySelector("#chiko-battery");
    const batteryAvailable = state && state.batteryAvailable && typeof state.batteryVoltage === "number" &&
      Number.isFinite(state.batteryVoltage);
    const batteryLevel = batteryAvailable
      ? Math.round(Math.max(0, Math.min(100, (state.batteryVoltage - 3.3) / 0.9 * 100)))
      : null;
    const batteryValue = batteryAvailable ? `${state.batteryVoltage.toFixed(2)} V` : "";
    const batteryLabel = batteryAvailable
      ? `Battery${lastReported}: approximately ${batteryLevel}% (${batteryValue})${state.charging === true ? ", charging" : (state.charging === false ? ", not charging" : "")}`
      : "Battery unavailable";
    battery.dataset.level = batteryLevel === null ? "unknown" : (batteryLevel <= 10 ? "critical" : (batteryLevel <= 20 ? "low" : "normal"));
    battery.innerHTML = window.ChikoIcons.battery(batteryLevel, batteryAvailable && state.charging === true);
    battery.setAttribute("aria-label", batteryLabel);
    battery.title = batteryLabel;

    const wifi = accountBar.querySelector("#chiko-wifi");
    const wifiKnown = state && typeof state.wifiConnected === "boolean";
    const signalKnown = wifiKnown && state.wifiConnected && typeof state.rssi === "number" && Number.isFinite(state.rssi);
    const signal = signalKnown ? (state.rssi >= -60 ? "strong" : (state.rssi >= -75 ? "fair" : "weak")) : "";
    const wifiIcon = !wifiKnown ? "wifiUnknown" : (!state.wifiConnected ? "wifiOff"
      : (!signalKnown ? "wifiUnknown" : `wifi${signal[0].toUpperCase()}${signal.slice(1)}`));
    const wifiValue = signalKnown ? `${state.rssi} dBm` : (wifiKnown && state.wifiConnected ? "?" : "—");
    const wifiLabel = !wifiKnown ? "Wi-Fi unavailable" : (state.wifiConnected
      ? `Wi-Fi${lastReported}: ${signalKnown ? `${signal} signal, ${wifiValue}` : "connected, signal unavailable"}`
      : `Wi-Fi${lastReported}: disconnected`);
    wifi.innerHTML = window.ChikoIcons.svg(wifiIcon);
    wifi.setAttribute("aria-label", wifiLabel);
    wifi.title = wifiLabel;
    const button = accountBar.querySelector("#chiko-joints");
    const known = state && typeof state.jointsEnabled === "boolean";
    button.disabled = !known || !online || Boolean(stateError) || jointBusy || jointTarget !== null || jointAwaitingUpdate;
    const jointLabel = known
      ? `Joints${lastReported}: ${state.jointsEnabled ? "enabled" : "disabled"}${button.disabled ? "" : `. ${state.jointsEnabled ? "Disable" : "Enable"} joints`}`
      : "Joint power unavailable";
    window.ChikoIcons.set(button, known && state.jointsEnabled ? "powerOn" : "powerOff", jointLabel);
    button.dataset.intent = known ? (state.jointsEnabled ? "danger" : "positive") : "";
    if (known) button.setAttribute("aria-pressed", String(state.jointsEnabled));
    else button.removeAttribute("aria-pressed");
    button.setAttribute("aria-busy", String(jointBusy || jointTarget !== null));
  }

  function watchRobotStates(generation) {
    const selector = accountBar.querySelector("#chiko-robot-select");
    robotIds.forEach((robotId, index) => {
      const option = selector.options[index];
      const ref = firebase.database().ref(`robots/${robotId}/state/robotName`);
      const callback = (snapshot) => {
        if (generation !== authGeneration) return;
        const name = snapshot.val();
        option.textContent = typeof name === "string" && name.trim() ? name.trim() : `Robot ${index + 1} (name unavailable)`;
      };
      stateListeners.push({ ref, callback });
      ref.on("value", callback, () => {
        if (generation === authGeneration) option.textContent = `Robot ${index + 1} (name could not be loaded)`;
      });
    });
    const ref = root.child("state");
    const callback = (snapshot) => {
      if (generation !== authGeneration) return;
      robotState = snapshot.val();
      stateError = "";
      jointAwaitingUpdate = false;
      if (!jointBusy && jointTarget !== null && robotState && robotState.jointsEnabled === jointTarget) {
        jointTarget = null;
        clearTimeout(jointTimer);
        accountBar.querySelector("#chiko-status-message").textContent = "Joint power updated.";
      }
      renderRobotStatus();
      window.dispatchEvent(new window.CustomEvent("chiko:robot-state", {detail: robotState}));
    };
    stateListeners.push({ ref, callback });
    ref.on("value", callback, (error) => {
      if (generation !== authGeneration) return;
      robotState = null;
      stateError = publicError(error, "Check your connection and try again.");
      accountBar.querySelector("#chiko-status-message").textContent = `Unable to load robot status: ${stateError}`;
      renderRobotStatus();
      window.dispatchEvent(new window.CustomEvent("chiko:robot-state-error",
        {detail: stateError}));
    });
  }

  setInterval(() => { if (root) renderRobotStatus(); }, 5000);
  accountBar.querySelector("#chiko-joints").addEventListener("click", async () => {
    if (!root || !robotState || typeof robotState.jointsEnabled !== "boolean") return;
    const generation = authGeneration;
    const target = !robotState.jointsEnabled;
    jointBusy = true;
    jointTarget = target;
    const message = accountBar.querySelector("#chiko-status-message");
    message.textContent = "Sending joint power command...";
    renderRobotStatus();
    try {
      await sendCommand({ type: "jointPower", enabled: target });
      if (generation !== authGeneration) return;
      jointBusy = false;
      if (robotState && robotState.jointsEnabled === target) {
        jointTarget = null;
        message.textContent = "Joint power updated.";
      } else {
        message.textContent = "Command confirmed; waiting for robot status.";
        jointTimer = setTimeout(() => {
          jointTarget = null;
          jointAwaitingUpdate = true;
          message.textContent = "Robot status has not updated. Check the robot before retrying.";
          renderRobotStatus();
        }, 15000);
      }
    } catch (error) {
      if (generation !== authGeneration) return;
      jointBusy = false;
      jointTarget = null;
      jointAwaitingUpdate = true;
      message.textContent = `Unable to confirm joint power: ${publicError(error, "Check the robot before retrying.")}`;
    }
    renderRobotStatus();
  });

  function publicError(error, fallback) {
    const message = error && typeof error.message === "string" ? error.message : "";
    return /firebase|firebasedatabase/i.test(message) ? fallback : (message || fallback);
  }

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
    const { powerButtonHoldSeconds, ...storedSettings } = config.settings || {};
    return {
      ...defaultSettings,
      ...storedSettings,
      powerButtonOffHoldSeconds: storedSettings.powerButtonOffHoldSeconds ??
        powerButtonHoldSeconds ?? defaultSettings.powerButtonOffHoldSeconds,
      powerButtonOnHoldSeconds: storedSettings.powerButtonOnHoldSeconds ??
        defaultSettings.powerButtonOnHoldSeconds,
    };
  }

  function getConfiguredAlarms(settings) {
    if (Array.isArray(settings.alarms)) {
      return settings.alarms.map((alarm, index) => ({
        ...alarm,
        name: typeof alarm?.name === "string" && alarm.name.trim()
          ? alarm.name.trim() : `Alarm ${index + 1}`,
        runCount: alarm?.type === "act" ? 1 : alarm?.runCount,
      }));
    }
    const alarmTime = settings.alarmTime || "07:00";
    const runCount = settings.alarmRunCount ?? 1;
    if (settings.alarmEnabled || settings.alarmTarget ||
        alarmTime !== "07:00" || runCount !== 1 || settings.alarmType === "act") {
      return [{
        name: "Alarm 1",
        enabled: Boolean(settings.alarmEnabled),
        time: alarmTime,
        type: settings.alarmType === "act" ? "act" : "action",
        target: settings.alarmTarget || "",
        runCount: settings.alarmType === "act" ? 1 : runCount,
        days: 127,
      }];
    }
    return [];
  }

  function configuredAlarmsMatch(current, desired) {
    if (!Array.isArray(current) || current.length !== desired.length) return false;
    return desired.every((alarm, index) => {
      const applied = current[index];
      return applied && applied.enabled === alarm.enabled &&
        applied.time === alarm.time && applied.type === alarm.type &&
        applied.target === alarm.target && applied.runCount === alarm.runCount &&
        applied.days === alarm.days;
    });
  }

  function reportedAlarms(settings) {
    if (Array.isArray(settings.alarms)) return settings.alarms;
    if (settings.alarms !== undefined && settings.alarms !== null) return null;
    const reportsNoAlarms = settings.alarmEnabled === false &&
      settings.alarmTime === "07:00" && settings.alarmType === "action" &&
      settings.alarmTarget === "" && settings.alarmRunCount === 1;
    return reportsNoAlarms ? [] : null;
  }

  function alarmSyncStatusFromState(alarms, state) {
    if (!hasFreshRobotState(state)) return "unavailable";
    if (!(state.alarmVersion >= 2)) return "unsupported";
    const settings = state.settings;
    if (!settings || typeof settings !== "object") return "pending";
    const current = reportedAlarms(settings);
    if (current === null) return "pending";
    return configuredAlarmsMatch(current, alarms)
      ? "synchronized" : "pending";
  }

  function reportedAccelerometerSettings(state) {
    const sensor = state?.accelerometer;
    if (sensor && Number.isInteger(sensor.rangeG) &&
        Number.isInteger(sensor.bandwidthCode) &&
        Number.isInteger(sensor.tapThreshold)) {
      return {
        accelerometerRangeG: sensor.rangeG,
        accelerometerBandwidthCode: sensor.bandwidthCode,
        accelerometerTapThreshold: sensor.tapThreshold,
      };
    }
    return state?.settings && typeof state.settings === "object"
      ? state.settings : null;
  }

  window.ChikoAlarmSync = {statusFromState: alarmSyncStatusFromState};
  window.ChikoRobotState = {
    isFresh: hasFreshRobotState,
    reportedAccelerometerSettings,
    accelerometerSettingsSyncStatus,
  };

  function settingsSyncStatus(settings, state) {
    if (!hasFreshRobotState(state)) return "unavailable";
    const current = state.settings;
    if (!current || typeof current !== "object") return "pending";
    const scalarFields = [
      "timezoneOffsetMinutes", "daylightOffsetMinutes", "batteryMinVoltage",
      "maxJointSpeedDegreesPerSecond", "powerButtonStopEnabled",
      "powerButtonSleepEnabled", "powerButtonOffHoldSeconds",
      "powerButtonOnHoldSeconds",
    ];
    if (state.servoIdleVersion === 1 &&
        current.servoIdleSeconds !== settings.servoIdleSeconds)
      return "pending";
    if (state.robotName !== settings.robotName) return "pending";
    if (scalarFields.some((field) => current[field] !== settings[field]))
      return "pending";
    if (state.statusLedVersion === 1 &&
        ["statusLedEnabled", "statusLedBrightnessPercent",
          "statusLedActivityEnabled"].some((field) =>
          current[field] !== settings[field]))
      return "pending";
    if (state.accelerometerSettingsVersion === 1 &&
        ["accelerometerRangeG", "accelerometerBandwidthCode",
          "accelerometerTapThreshold"].some((field) =>
          current[field] !== settings[field]))
      return "pending";
    if (state.alarmVersion >= 2 &&
        !configuredAlarmsMatch(current.alarms || [],
          getConfiguredAlarms(settings)))
      return "pending";
    if (!Array.isArray(current.jointMaxAngles) ||
        current.jointMaxAngles.length !== 4 ||
        current.jointMaxAngles.some((angle, index) =>
          angle !== settings.jointMaxAngles[index]))
      return "pending";
    return "synchronized";
  }

  function accelerometerSettingsSyncStatus(settings, state) {
    if (!hasFreshRobotState(state)) return "unavailable";
    if (state.accelerometerSettingsVersion !== 1) return "unsupported";
    const current = reportedAccelerometerSettings(state);
    if (!current || typeof current !== "object") return "pending";
    return [
      "accelerometerRangeG",
      "accelerometerBandwidthCode",
      "accelerometerTapThreshold",
    ].every((field) => current[field] === settings[field])
      ? "synchronized" : "pending";
  }

  function alarmSyncStatus(settings, state) {
    return alarmSyncStatusFromState(getConfiguredAlarms(settings), state);
  }

  async function getConfig() {
    const snapshot = await root.child("config").once("value");
    const config = snapshot.val() || {};
    const slots = {};
    for (const key of ["actions", "acts"]) {
      const source = config[key];
      if (source != null && typeof source !== "object")
        throw new Error(`Invalid ${key} collection.`);
      const entries = Object.entries(source || {}).filter(([, value]) => value != null);
      if (entries.some(([slot, value]) => !/^[0-5]$/.test(slot) ||
          !value || typeof value !== "object" || Array.isArray(value)))
        throw new Error(`Invalid ${key} collection.`);
      entries.sort(([left], [right]) => Number(left) - Number(right));
      slots[key] = entries.map(([slot]) => Number(slot));
      config[key] = entries.map(([, value]) => value);
    }
    Object.defineProperty(config, "_slots", {value: slots});
    return config;
  }

  const doubleTapInputCount = 6;

  function getDoubleTapBindings(config) {
    const stored = config.playground?.doubleTapBindings;
    if (stored != null && typeof stored !== "object") {
      throw new Error("Invalid double-tap assignments.");
    }
    if (stored != null) {
      let entries;
      if (Array.isArray(stored)) {
        entries = stored;
      } else {
        const keys = Object.keys(stored).sort((left, right) =>
          Number(left) - Number(right));
        if (keys.some((key, index) => key !== String(index))) {
          throw new Error("Invalid double-tap assignments.");
        }
        entries = keys.map((key) => stored[key]);
      }
      if (entries.length !== doubleTapInputCount ||
          entries.some((binding) => !binding || typeof binding !== "object" ||
            Array.isArray(binding) || !Number.isInteger(Number(binding.type)))) {
        throw new Error("Invalid double-tap assignments.");
      }
      return entries.map((binding) => {
        const type = Number(binding?.type ?? 0);
        return {
          type,
          target: binding?.target ?? "",
          loopCount: type === 1 || type === 3
            ? Number(binding?.loopCount ?? 1) : 1,
        };
      });
    }

    const bindings = Array.from({length: doubleTapInputCount}, () =>
      ({type: 0, target: "", loopCount: 1}));
    for (const action of config.actions || []) {
      const face = Number(action.gestureFace ?? -1);
      if (Number.isInteger(face) && face >= 0 && face < doubleTapInputCount) {
        bindings[face] = {type: 1, target: action.name, loopCount: 1};
      }
    }
    return bindings;
  }

  function doubleTapTarget(binding, config, faceMeta) {
    if (binding.type === 1) {
      return (config.actions || []).find((action) => action.name === binding.target) || null;
    }
    if (binding.type === 2) {
      return (config.acts || []).find((act) => act.name === binding.target) || null;
    }
    if (binding.type === 3) {
      const slot = Number(binding.target);
      if (!Number.isInteger(slot) || slot < 0 || slot >= 6) return null;
      const face = faceMeta[`slot${slot}`];
      return face && !face.deleted ? {...face, slot} : null;
    }
    return null;
  }

  async function getState() {
    const snapshot = await root.child("state").once("value");
    return snapshot.val() || {};
  }

  const firmwareChannels = ["release", "beta"];
  const maximumFirmwareSize = 0x330000;

  function validateFirmwareManifest(manifest, channel) {
    const channelPrefix = channel === "release" ? "r" : "b";
    if (!manifest || manifest.target !== "chiko_main" ||
        manifest.channel !== channel ||
        typeof manifest.version !== "string" ||
        !new RegExp(`^${channelPrefix}[0-9]{12}$`).test(manifest.version) ||
        manifest.binary !== `${manifest.version}.bin` ||
        !Number.isSafeInteger(manifest.size) || manifest.size < 1 ||
        manifest.size > maximumFirmwareSize ||
        typeof manifest.sha256 !== "string" ||
        !/^[a-f0-9]{64}$/.test(manifest.sha256)) {
      throw new Error("Firmware manifest is invalid.");
    }
    return manifest;
  }

  async function fetchFirmwareManifest(channel) {
    const url = new URL(`/firmware/${channel}/manifest.json`, window.location.origin);
    url.searchParams.set("check", Date.now().toString());
    const response = await nativeFetch(url, {cache: "no-store"});
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Could not load ${channel} firmware manifest.`);
    return validateFirmwareManifest(await response.json(), channel);
  }

  async function fetchFirmwareCatalog(channel) {
    const url = new URL(`/firmware/${channel}/catalog.json`, window.location.origin);
    url.searchParams.set("check", Date.now().toString());
    const response = await nativeFetch(url, {cache: "no-store"});
    if (response.status === 404) {
      const latest = await fetchFirmwareManifest(channel);
      return latest ? [latest] : [];
    }
    if (!response.ok) throw new Error(`Could not load ${channel} firmware catalog.`);
    const catalog = await response.json();
    if (!catalog || catalog.target !== "chiko_main" ||
        catalog.channel !== channel || !Array.isArray(catalog.versions) ||
        catalog.versions.length < 1 || catalog.versions.length > 3) {
      throw new Error("Firmware catalog is invalid.");
    }
    const versions = catalog.versions.map((manifest) =>
      validateFirmwareManifest(manifest, channel));
    if (new Set(versions.map((manifest) => manifest.version)).size !== versions.length) {
      throw new Error("Firmware catalog contains duplicate versions.");
    }
    return versions;
  }

  async function getFirmwareCatalog(preferredChannel) {
    if (!firmwareChannels.includes(preferredChannel))
      throw new Error("Firmware update channel setting is invalid.");
    const channels = preferredChannel === "beta"
      ? ["release", "beta"] : ["release"];
    const catalogs = await Promise.all(channels.map(fetchFirmwareCatalog));
    return catalogs.flat().sort((left, right) =>
      right.version.slice(1).localeCompare(left.version.slice(1)) ||
      (left.channel === "release" ? -1 : 1));
  }

  async function checkFirmwareUpdate(state, preferredChannel) {
    const manifests = await getFirmwareCatalog(preferredChannel);
    if (manifests.length === 0)
      throw new Error("No firmware release has been published for this channel.");

    const latest = manifests[0];
    const currentVersion = typeof state.firmwareVersion === "string"
      ? state.firmwareVersion : "unavailable";
    const currentMatch = /^[abr][0-9]{12}$/.exec(currentVersion);
    const updateAvailable = !currentMatch ||
      latest.version.slice(1) > currentVersion.slice(1);
    return {
      currentVersion,
      preferredChannel,
      available: updateAvailable,
      manifest: updateAvailable ? latest : null,
      latestVersion: latest.version,
      versions: manifests,
    };
  }

  async function getAccess() {
    const owner = (await root.child("ownerUid").once("value")).val();
    const member = owner === user.uid ? null : (await root.child(`members/${user.uid}`).once("value")).val();
    let role = owner === user.uid ? "admin" : member?.role;
    if (!role) {
      const key = (await firebase.database().ref(`users/${user.uid}/robotIds/${root.key}`).once("value")).val();
      if (typeof key === "string") {
        const invitation = (await firebase.database().ref(`invitationsByCode/${key}`).once("value")).val();
        if (invitation?.robotId === root.key &&
            ["admin", "member"].includes(invitation.role) &&
            Number(invitation.expiresAt) > Date.now()) role = invitation.role;
      }
    }
    if (role !== "admin" && role !== "member") throw new Error("Robot access is unavailable.");
    return {owner, role};
  }

  function canModify(item, access) {
    return access.role === "admin" || (item.createdBy || access.owner) === user.uid;
  }

  function createInvitationCode() {
    const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const bytes = new Uint8Array(10);
    window.crypto.getRandomValues(bytes);
    return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  }

  async function transact(ref, update) {
    let listener;
    try {
      await new Promise((resolve, reject) => { listener = ref.on("value", resolve, reject); });
      const result = await ref.transaction(update, undefined, false);
      if (!result.committed) throw new Error("The item changed; reload and try again.");
      return result.snapshot.val();
    } finally {
      if (listener) ref.off("value", listener);
    }
  }

  async function ensureCollectionsVersion(config, access) {
    const state = await getState();
    if (state.collectionsVersion !== 1)
      throw new Error("Update the robot firmware and connect it before changing actions or Acts.");
    if (config.collectionsVersion !== 1) {
      if (access.role !== "admin")
        throw new Error("An admin must migrate this robot before members can change actions or Acts.");
      await root.child("config/collectionsVersion").set(1);
    }
  }

  async function enqueueConfigSync(section, revision) {
    const commandRef = root.child("commands").push();
    if (!commandRef.key) {
      console.warn("Could not create a live config sync notification.");
      return false;
    }
    const createdAt = Date.now();
    const payload = {
      type: "syncConfig", section, revision, createdBy: user.uid,
      createdAt, expiresAt: createdAt + 120000,
    };
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await commandRef.set(payload);
        return true;
      } catch (error) {
        lastError = error;
        if (attempt < 2)
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    console.warn("Config revision was saved, but its live notification failed:", lastError);
    return false;
  }

  async function writeConfigRevision(section) {
    const revision = root.child("configRevision").child(section).push().key;
    if (!revision) throw new Error("Unable to create a configuration revision.");
    let lastError;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await root.child(`configRevision/${section}`).set(revision);
        return {
          revision,
          notificationQueued: await enqueueConfigSync(section, revision),
        };
      } catch (error) {
        lastError = error;
        if (attempt < 2)
          await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    throw new Error(`The ${section} change was saved, but its sync revision could not be recorded. The robot will recover during its next full reconciliation. ${lastError.message}`);
  }

  async function ensureConfigRevision(section) {
    const revisionRef = root.child("configRevision").child(section);
    const currentRevision = (await revisionRef.once("value")).val();
    if (typeof currentRevision === "string" && currentRevision.length > 0)
      return currentRevision;

    const revision = revisionRef.push().key;
    if (!revision) throw new Error("Unable to create a configuration revision.");
    const transaction = await revisionRef.transaction((current) =>
      typeof current === "string" && current.length > 0 ? current : revision,
    undefined, false);
    const resolvedRevision = transaction.snapshot.val();
    if (typeof resolvedRevision !== "string" || resolvedRevision.length === 0)
      throw new Error(`Unable to initialize the ${section} sync revision.`);
    if (transaction.committed)
      await enqueueConfigSync(section, resolvedRevision);
    return resolvedRevision;
  }

  async function updateRobotData(operation, payload) {
    const access = await getAccess();
    let syncInfo = {};
    if (operation === "setConfig") {
      if (access.role !== "admin" || !["settings", "playground/dpadBindings", "playground/buttons"].includes(payload.path))
        throw new Error("Administrator access is required.");
      const section = payload.path === "settings" ? "settings" : "playground";
      const revision = root.child("configRevision").child(section).push().key;
      if (!revision) throw new Error("Unable to create a configuration revision.");
      await root.update({
        [`config/${payload.path}`]: payload.value,
        [`configRevision/${section}`]: revision,
      });
      syncInfo = {
        section, revision,
        notificationQueued: await enqueueConfigSync(section, revision),
      };
    } else if (operation === "setDoubleTapBindings") {
      const revision = root.child("configRevision/playground").push().key;
      if (!revision) throw new Error("Unable to create a configuration revision.");
      await root.update({
        "config/playground/doubleTapBindings": payload.value,
        "configRevision/playground": revision,
      });
      syncInfo = {
        section: "playground", revision,
        notificationQueued: await enqueueConfigSync("playground", revision),
      };
    } else if (["putAction", "deleteAction", "putAct", "deleteAct"].includes(operation)) {
      const key = operation.endsWith("Action") ? "actions" : "acts";
      const config = await getConfig();
      await ensureCollectionsVersion(config, access);
      const index = payload.index;
      const slot = index === -1 ? [0, 1, 2, 3, 4, 5].find((candidate) =>
        !config._slots[key].includes(candidate)) : config._slots[key][index];
      if (slot === undefined) throw new Error("Item list is full or the item no longer exists.");
      await transact(root.child(`config/${key}/${slot}`), (current) => {
        if (index === -1 ? current != null : !current || current.name !== payload.expectedName)
          return undefined;
        if (current && !canModify(current, access))
          throw new Error("You can only change items you created.");
        if (operation.startsWith("delete")) return null;
        return {
          ...payload.item,
          createdBy: current?.createdBy || (current ? access.owner : user.uid),
          modifiedBy: user.uid,
        };
      });
      syncInfo = {section: key, ...await writeConfigRevision(key)};
    } else if (operation === "saveFace" || operation === "deleteFace") {
      const state = await getState();
      if (state.faceStorageVersion !== 1)
        throw new Error("Update the robot firmware and connect it before changing faces.");
      const slot = operation === "saveFace" ? payload.face.slot : payload.slot;
      const key = `slot${slot}`;
      const previous = (await root.child(`faceMeta/${key}`).once("value")).val();
      const active = previous && !previous.deleted ? previous : null;
      if ((active?.revision || null) !== (payload.expectedRevision || null))
        throw new Error("The face changed; reload and try again.");
      if (active && !canModify(active, access))
        throw new Error("You can only change faces you created.");
      if (operation === "deleteFace" && !active) throw new Error("Face not found.");
      const revision = root.child("faceMeta").push().key;
      const createdBy = active?.createdBy || (active ? access.owner : user.uid);
      const meta = operation === "saveFace" ? {
        name: payload.face.name.trim(), counts: payload.face.counts,
        durations: payload.face.durations, revision, createdBy, modifiedBy: user.uid,
      } : {deleted: true, revision, createdBy, modifiedBy: user.uid};
      if (previous?.revision) meta.previousRevision = previous.revision;
      const frames = {revision};
      if (operation === "saveFace") payload.face.frames.forEach((frame, index) => {
        frames[`frame${index}`] = frame;
      });
      if (operation === "saveFace" && payload.face.layerMeta) {
        frames.layerMeta = payload.face.layerMeta;
        payload.face.layerFrames.forEach((text, index) => { frames[`layers${index}`] = text; });
      }
      const syncCommand = root.child("commands").push();
      const createdAt = Date.now();
      await root.update({
        [`faceMeta/${key}`]: meta,
        [`faceData/${key}`]: frames,
        [`commands/${syncCommand.key}`]: {
          type: "syncFaces", createdBy: user.uid, createdAt, expiresAt: createdAt + 30000,
        },
      });
      return {ok: true, revision};
    } else if (operation === "setMember" ||
               operation === "removeMember") {
      if (access.role !== "admin") throw new Error("Administrator access is required.");
      const uid = String(payload.uid || "");
      if (!uid || uid === user.uid || uid === access.owner)
        throw new Error("Invalid member account.");
      if (operation === "removeMember") {
        await root.child(`members/${uid}`).remove();
      } else {
        const existing = (await root.child(`members/${uid}`).once("value")).val();
        if (!existing?.email) throw new Error("Member account not found.");
        if (!["admin", "member"].includes(payload.role))
          throw new Error("Invalid role.");
        await root.child(`members/${uid}`).set({email: existing.email,
          role: payload.role});
      }
    } else if (operation === "createInvitation" ||
               operation === "removeInvitation") {
      if (access.role !== "admin") throw new Error("Administrator access is required.");
      if (operation === "removeInvitation") {
        const code = String(payload.code || "");
        if (!/^[A-Z2-9]{10}$/.test(code))
          throw new Error("Invalid invitation code.");
        await firebase.database().ref().update({
          [`robots/${root.key}/inviteCodes/${code}`]: null,
          [`invitationsByCode/${code}`]: null,
        });
      } else {
        if (!["admin", "member"].includes(payload.role))
          throw new Error("Invalid role.");
        const code = createInvitationCode();
        const createdAt = Date.now();
        const expiresAt = createdAt + 7 * 24 * 60 * 60 * 1000;
        await firebase.database().ref().update({
          [`robots/${root.key}/inviteCodes/${code}`]: {
            role: payload.role, createdAt, expiresAt,
          },
          [`invitationsByCode/${code}`]: {
            robotId: root.key, role: payload.role, createdAt, expiresAt,
            createdBy: user.uid,
          },
        });
        return {ok: true, code};
      }
    } else {
      throw new Error("Unknown robot operation.");
    }
    return {ok: true, ...syncInfo};
  }

  async function saveConfigPart(name, value) {
    await updateRobotData("setConfig", {path: name, value});
  }

  function parseRoutine(value) {
    if (!value) return [];
    return value.split(";").map((source) => {
      const fields = source.split(":");
      if (fields[0] === "j" &&
          (fields.length === 5 || fields.length === 6 || fields.length === 7)) {
        const target = Number(fields[1]);
        const angle = Number(fields[2]);
        const speed = Number(fields[3]);
        const easeIn = fields.length === 7 ? Number(fields[4]) :
          fields.length === 6 ? Number(fields[4]) : 0;
        const easeOut = fields.length === 7 ? Number(fields[5]) :
          fields.length === 6 ? Number(fields[4]) : 0;
        const blocking = Number(fields[fields.length - 1]);
        if (![target, angle, speed, easeIn, easeOut, blocking].every(Number.isInteger) ||
            target < 0 || target > 3 || angle < -90 || angle > 90 ||
            speed < 1 || speed > 100 || easeIn < 0 || easeIn > 100 ||
            easeOut < 0 || easeOut > 100 ||
            (blocking !== 0 && blocking !== 1)) {
          throw new Error("Invalid joint command in action routine.");
        }
        return { type: "joint", target, angle, speed, easeIn, easeOut,
          blocking: blocking === 1 };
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
      if (fields[0] === "d" && fields.length === 2) {
        const milliseconds = Number(fields[1]);
        if (!Number.isInteger(milliseconds) || milliseconds < 0 || milliseconds > 3600000) {
          throw new Error("Invalid delay in action routine.");
        }
        return { type: "delay", milliseconds };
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
      const faceSlot = (fields.length === 5 || fields.length === 6) &&
        fields[4] !== "" && fields[4] !== "-1" ? Number(fields[4]) : null;
      const delayMilliseconds = fields.length === 6 ? Number(fields[5]) : 0;
      if ((fields.length !== 4 && fields.length !== 5 && fields.length !== 6) || !fields[0] ||
          ![loopCount, runEnter, runExit].every(Number.isInteger) ||
          loopCount < 0 || loopCount > 100 ||
          (runEnter !== 0 && runEnter !== 1) ||
          (runExit !== 0 && runExit !== 1) ||
          (faceSlot !== null && (!Number.isInteger(faceSlot) || faceSlot < 0 || faceSlot >= 6)) ||
          !Number.isInteger(delayMilliseconds) ||
          delayMilliseconds < 0 || delayMilliseconds > 3600000) {
        throw new Error("Invalid Act step.");
      }
      return {
        actionName: fields[0],
        loopCount,
        runEnter: runEnter === 1,
        runExit: runExit === 1,
        ...(faceSlot === null ? {} : {faceSlot}),
        delayMilliseconds,
      };
    });
  }

  async function sendCommand(command, timeoutMilliseconds, ticket) {
    if (ticket) await ticket.before;
    const commandRef = root.child("commands").push();
    const resultRef = root.child(`results/${commandRef.key}`);
    const payload = {
      ...command,
      createdBy: user.uid,
      createdAt: Date.now(),
      expiresAt: Date.now() + 30000,
    };
    try {
      await commandRef.set(payload);
    } finally {
      if (ticket) ticket.release();
    }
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

  async function runAction(index, ticket) {
    const config = await getConfig();
    const action = (config.actions || [])[index];
    if (!action) throw new Error("Action not found.");
    return sendCommand({ type: "runAction", name: action.name }, undefined, ticket);
  }

  async function runAct(index, ticket) {
    const config = await getConfig();
    const act = (config.acts || [])[index];
    if (!act) throw new Error("Act not found.");
    await validateActFaces(act.steps);
    return sendCommand({ type: "runAct", name: act.name }, undefined, ticket);
  }

  async function validateActFaces(steps, requireSynced = true) {
    if (!steps.some((step) => step.faceSlot !== undefined)) return;
    const state = await getState();
    if (state.actFaceVersion !== 1 || !hasFreshRobotState(state))
      throw new Error("Connect a robot with firmware that supports Act faces.");
    const meta = (await root.child("faceMeta").once("value")).val() || {};
    for (const step of steps) {
      if (step.faceSlot === undefined) continue;
      const face = meta[`slot${step.faceSlot}`];
      if (!face || face.deleted) throw new Error("An Act step face is unavailable.");
      if (requireSynced && state.faceRevisions?.[`slot${step.faceSlot}`] !== face.revision)
        throw new Error("Wait for the Act step face to synchronize with the robot.");
    }
  }

  async function previewRoutine(form, ticket) {
    const config = await getConfig();
    const commands = parseRoutine(form.commands);
    if (!commands.length || commands.length > 12)
      throw new Error("Select between 1 and 12 commands.");
    const limits = getSettings(config).jointMaxAngles;
    const faceMeta = (await root.child("faceMeta").once("value")).val() || {};
    for (const command of commands) {
      if (command.type === "joint" &&
          Math.abs(command.angle) > Number(limits[command.target] ?? 90))
        throw new Error("A joint command exceeds its configured angle limit.");
      if (command.type === "face" &&
          (!faceMeta[`slot${command.target}`] || faceMeta[`slot${command.target}`].deleted))
        throw new Error("The selected face is unavailable.");
    }
    return sendCommand({type: "previewRoutine", commands}, undefined, ticket);
  }

  async function previewAct(form, ticket) {
    const config = await getConfig();
    const steps = parseActSteps(form.steps);
    if (steps.length > 12) throw new Error("Select at most 12 action steps.");
    for (const step of steps) {
      if (!(config.actions || []).some(action => action.name === step.actionName))
        throw new Error("An action in the selection is no longer available.");
    }
    await validateActFaces(steps);
    return sendCommand({type: "previewAct", steps}, undefined, ticket);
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
    const existingActionName = index >= 0 ? actions[index].name : "";
    const existingGestureFace = index >= 0
      ? Number(actions[index].gestureFace ?? -1) : -1;
    const doubleTapBindings = getDoubleTapBindings(config);
    const existingGestureEnabled = doubleTapBindings.some((binding) =>
      binding.type === 1 && binding.target === existingActionName);
    let gestureEnabled;
    if (form.gestureEnabled !== undefined) {
      if (form.gestureEnabled !== "0" && form.gestureEnabled !== "1") {
        throw new Error("Invalid double-tap setting.");
      }
      gestureEnabled = form.gestureEnabled === "1";
    } else {
      const requestedGestureFace = Number(form.gesture);
      if (!Number.isInteger(requestedGestureFace) ||
          requestedGestureFace < -1 || requestedGestureFace > 5) {
        throw new Error("Invalid double-tap gesture.");
      }
      gestureEnabled = requestedGestureFace >= 0;
      if (gestureEnabled && requestedGestureFace !== existingGestureFace &&
          !existingGestureEnabled) {
        throw new Error("Assign or change double-tap faces in Playground.");
      }
    }
    if (gestureEnabled && !existingGestureEnabled) {
      throw new Error("Assign a double-tap face in Playground before enabling this trigger.");
    }
    const name = form.name.trim();
    if (existingGestureEnabled && name !== existingActionName) {
      throw new Error("Unassign this Action in Playground before renaming it.");
    }
    if (index >= 0 && name !== existingActionName &&
        getConfiguredAlarms(getSettings(config)).some((alarm) =>
          alarm.enabled && alarm.type === "action" &&
          alarm.target === existingActionName)) {
      throw new Error("Change the alarm Action before renaming it.");
    }
    const action = {
      name,
      gestureFace: -1,
      enter: parseRoutine(form.enter),
      loop: parseRoutine(form.loop),
      exit: parseRoutine(form.exit),
    };
    if (form.notes) {
      window.ChikoSeparators.parse(form.notes, {
        enter: action.enter.length, loop: action.loop.length, exit: action.exit.length,
      });
      action.editorNotes = form.notes;
    }
    validateAction(action, actions, index);
    const faceMeta = (await root.child("faceMeta").once("value")).val() || {};
    for (const phase of ["enter", "loop", "exit"]) {
      for (const command of action[phase]) {
        if (command.type === "face" && (!faceMeta[`slot${command.target}`] ||
            faceMeta[`slot${command.target}`].deleted)) {
          throw new Error("Save the selected face before adding it to an action.");
        }
      }
    }
    const nextBindings = gestureEnabled ? doubleTapBindings :
      doubleTapBindings.map((binding) =>
        binding.type === 1 && binding.target === existingActionName
          ? {type: 0, target: ""} : binding);
    if (config.playground?.doubleTapBindings == null ||
        (existingGestureEnabled && !gestureEnabled)) {
      await updateRobotData("setDoubleTapBindings", {value: nextBindings});
    }
    return updateRobotData("putAction", {
      index, expectedName: actions[index]?.name, item: action,
    });
  }

  async function updateDoubleTapAssignments(form) {
    const access = await getAccess();
    const [config, state, faceMeta] = await Promise.all([
      getConfig(),
      getState(),
      root.child("faceMeta").once("value").then((snapshot) => snapshot.val() || {}),
    ]);
    if (state.doubleTapBindingsVersion !== 2 ||
        !hasFreshRobotState(state)) {
      throw new Error("Connect a robot with firmware that supports double-tap assignments.");
    }
    const currentBindings = getDoubleTapBindings(config);
    let bindings;
    if (form.index !== undefined) {
      const index = Number(form.index);
      if (!Number.isInteger(index) || index < 0 ||
          index >= doubleTapInputCount) {
        throw new Error("Choose a valid double-tap face.");
      }
      bindings = currentBindings.map((binding) => ({...binding}));
      bindings[index] = JSON.parse(form.binding || "null");
    } else {
      bindings = JSON.parse(form.bindings || "null");
      if (!Array.isArray(bindings) || bindings.length !== doubleTapInputCount) {
        throw new Error("Choose an assignment for each double-tap face.");
      }
    }
    const normalized = bindings.map((binding, index) => {
      const type = Number(binding?.type);
      if (!Number.isInteger(type) || type < 0 || type > 3) {
        throw new Error("Invalid double-tap target type.");
      }
      if (type === 0) return {type: 0, target: "", loopCount: 1};
      const target = type === 3 ? Number(binding.target) : String(binding.target || "");
      if ((type === 1 || type === 2) &&
          (!target || target.length > 24 || !/^[A-Za-z0-9 _-]+$/.test(target))) {
        throw new Error("Select a valid saved Action or Act.");
      }
      if (type === 3 && (!Number.isInteger(target) || target < 0 || target >= 6)) {
        throw new Error("Select a valid saved Face.");
      }
      const loopCount = type === 1 || type === 3
        ? Number(binding?.loopCount ?? 1) : 1;
      if ((type === 1 || type === 3) &&
          (!Number.isInteger(loopCount) || loopCount < 1 || loopCount > 5)) {
        throw new Error("Choose a loop count from 1 to 5 for each Action or Face.");
      }
      const normalizedBinding = {
        type,
        target: type === 3 ? target : String(target),
        loopCount,
      };
      const unchanged = currentBindings[index].type === type &&
        String(currentBindings[index].target) === normalizedBinding.target &&
        Number(currentBindings[index].loopCount ?? 1) === loopCount;
      const existingTarget = doubleTapTarget(currentBindings[index], config, faceMeta);
      const nextTarget = doubleTapTarget(normalizedBinding, config, faceMeta);
      if (type !== 0 && !nextTarget && !unchanged) {
        throw new Error("The selected Action, Act, or Face is unavailable.");
      }
      if (!unchanged && ((!access.role || access.role !== "admin") &&
          ((existingTarget && !canModify(existingTarget, access)) ||
           (nextTarget && !canModify(nextTarget, access))))) {
        throw new Error("You can only change assignments for content you created.");
      }
      return normalizedBinding;
    });
    for (let index = 0; index < normalized.length; index += 1) {
      const faceTarget = normalized[index];
      const previous = currentBindings[index];
      const unchanged = previous.type === faceTarget.type &&
        String(previous.target) === String(faceTarget.target) &&
        Number(previous.loopCount ?? 1) === faceTarget.loopCount;
      if (faceTarget.type !== 3 || unchanged) continue;
      const slot = faceTarget.target;
      const meta = faceMeta[`slot${slot}`];
      if (state.faceStorageVersion !== 1 ||
          state.faceRevisions?.[`slot${slot}`] !== meta.revision) {
        throw new Error("Sync the selected Face to the robot before assigning it.");
      }
    }
    await updateRobotData("setDoubleTapBindings", {value: normalized});
    return {ok: true, bindings: normalized};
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
    const playground = config.playground || {};
    if ((playground.buttons || []).some((button) =>
      button.type === 1 && button.actionName === actions[index].name) ||
        (playground.dpadBindings || []).some((binding) =>
          binding.type === 1 && binding.actionName === actions[index].name)) {
      throw new Error("Unassign this action from the Playground before deleting it.");
    }
    if (getDoubleTapBindings(config).some((binding) =>
      binding.type === 1 && binding.target === actions[index].name)) {
      throw new Error("Unassign this Action from double-tap in Playground before deleting it.");
    }
    if (getConfiguredAlarms(getSettings(config)).some((alarm) =>
      alarm.enabled && alarm.type === "action" &&
      alarm.target === actions[index].name)) {
      throw new Error("Change or disable the alarm before deleting this Action.");
    }
    return updateRobotData("deleteAction", {index, expectedName: actions[index].name});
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
    if (form.notes) {
      window.ChikoSeparators.parse(form.notes, {steps: act.steps.length});
      act.editorNotes = form.notes;
    }
    if (!act.name || act.name.length > 24 ||
        !/^[A-Za-z0-9 _-]+$/.test(act.name)) {
      throw new Error("Act name must use letters, numbers, spaces, - or _ (max 24).");
    }
    if (act.steps.length > 12 ||
        act.steps.some((step) =>
          !(config.actions || []).some((action) => action.name === step.actionName))) {
      throw new Error("Act steps must refer to saved actions (max 12 steps).");
    }
    await validateActFaces(act.steps, false);
    if (acts.some((saved, savedIndex) =>
      savedIndex !== index && saved.name === act.name)) {
      throw new Error("Act names must be unique.");
    }
    if (index >= 0 && acts[index].name !== act.name &&
        getDoubleTapBindings(config).some((binding) =>
          binding.type === 2 && binding.target === acts[index].name)) {
      throw new Error("Unassign this Act in Playground before renaming it.");
    }
    if (index >= 0 && acts[index].name !== act.name &&
        getConfiguredAlarms(getSettings(config)).some((alarm) =>
          alarm.enabled && alarm.type === "act" &&
          alarm.target === acts[index].name)) {
      throw new Error("Change the alarm Act before renaming this Act.");
    }
    return updateRobotData("putAct", {index, expectedName: acts[index]?.name, item: act});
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
    if (getDoubleTapBindings(config).some((binding) =>
      binding.type === 2 && binding.target === acts[index].name)) {
      throw new Error("Unassign this Act from double-tap in Playground before deleting it.");
    }
    if (getConfiguredAlarms(getSettings(config)).some((alarm) =>
      alarm.enabled && alarm.type === "act" && alarm.target === acts[index].name)) {
      throw new Error("Change or disable the alarm before deleting this Act.");
    }
    return updateRobotData("deleteAct", {index, expectedName: acts[index].name});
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

  const publicStoreTypes = ["faces", "actions", "acts"];

  function validateFaceContent(face) {
    if (!face || typeof face.name !== "string" || !face.name.trim() ||
        face.name.trim().length > 24 || !Array.isArray(face.counts) ||
        face.counts.length !== 3 ||
        face.counts.some((count) => !Number.isInteger(count) || count < 0 || count > 8) ||
        face.counts[0] + face.counts[1] === 0) {
      throw new Error("Face data is invalid.");
    }
    const total = face.counts.reduce((sum, count) => sum + count, 0);
    if (!Array.isArray(face.durations) || face.durations.length !== total ||
        face.durations.some((duration) => !Number.isInteger(duration) || duration < 20 || duration > 60000) ||
        !Array.isArray(face.frames) || face.frames.length !== total ||
        face.frames.some((frame) => typeof frame !== "string" || !frame.length ||
          frame.length > 1376 || !/^[A-Za-z0-9+/]*={0,2}$/.test(frame))) {
      throw new Error("Face frames or durations are invalid.");
    }
    if (!window.ChikoFaceCodec) throw new Error("Face codec is unavailable.");
    for (const frame of face.frames) {
      const bytes = window.ChikoFaceCodec.fromBase64(frame);
      if (window.ChikoFaceCodec.toBase64(bytes) !== frame)
        throw new Error("Invalid face frame encoding.");
      window.ChikoFaceCodec.decode(bytes);
    }
    if (face.layerMeta !== undefined || face.layerFrames !== undefined) {
      if (!window.ChikoFaceLayers || typeof face.layerMeta !== "string" ||
          !Array.isArray(face.layerFrames) || face.layerFrames.some((text) => typeof text !== "string")) {
        throw new Error("Face layers are invalid.");
      }
      window.ChikoFaceLayers.validate(
        window.ChikoFaceCodec, face.layerMeta, face.layerFrames, face.frames);
    }
  }

  function publicStoreRoot() {
    return firebase.database().ref("publicStore");
  }

  function storeType(type) {
    if (!publicStoreTypes.includes(type)) throw new Error("Invalid store item type.");
    return type;
  }

  function storeId(id) {
    if (typeof id !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(id))
      throw new Error("Invalid store item.");
    return id;
  }

  function storeSourceAuthor(item, access) {
    return item.createdBy || access.owner;
  }

  function canPublishStoreSource(item, access) {
    return storeSourceAuthor(item, access) === user.uid || item.modifiedBy === user.uid;
  }

  async function getCurrentScreenName() {
    const snapshot = await firebase.database().ref(`users/${user.uid}/profile/screenName`).once("value");
    const screenName = snapshot.val();
    return typeof screenName === "string" && screenName.trim().length <= 32
      ? screenName.trim() : "";
  }

  async function getStoreHandle(uid) {
    if (!uid) return "Community member";
    const snapshot = await publicStoreRoot().child(`profiles/${uid}/screenName`).once("value");
    const screenName = snapshot.val();
    return typeof screenName === "string" && screenName.trim()
      ? screenName.trim() : "Community member";
  }

  async function captureStoreFace(slot, access) {
    const key = `slot${slot}`;
    const meta = (await root.child(`faceMeta/${key}`).once("value")).val();
    const frames = (await root.child(`faceData/${key}`).once("value")).val();
    const latest = (await root.child(`faceMeta/${key}`).once("value")).val();
    if (!meta || meta.deleted || !frames || !latest || latest.revision !== meta.revision) {
      throw new Error(`Face slot ${slot + 1} is missing or changed; refresh and try again.`);
    }
    const total = Array.isArray(meta.counts)
      ? meta.counts.reduce((sum, count) => sum + count, 0) : 0;
    const face = {
      name: meta.name, counts: meta.counts, durations: meta.durations,
      frames: Array.from({length: total}, (_, index) => frames[`frame${index}`]),
    };
    if (frames.layerMeta !== undefined) {
      face.layerMeta = frames.layerMeta;
      face.layerFrames = Array.from({length: total}, (_, index) => frames[`layers${index}`]);
    }
    validateFaceContent(face);
    const authorUid = meta.createdBy || access.owner;
    return {
      sourceSlot: slot, authorUid, authorHandle: await getStoreHandle(authorUid), item: face,
    };
  }

  function actionFaceSlots(action) {
    const slots = new Set();
    for (const phase of ["enter", "loop", "exit"]) {
      for (const command of action[phase] || []) {
        if (command.type === "face") slots.add(command.target);
      }
    }
    return slots;
  }

  function publicActionSnapshot(action) {
    const snapshot = {
      name: action.name, gestureFace: action.gestureFace,
      enter: action.enter || [], loop: action.loop || [], exit: action.exit || [],
    };
    if (action.editorNotes) {
      window.ChikoSeparators.parse(action.editorNotes, {
        enter: snapshot.enter.length, loop: snapshot.loop.length, exit: snapshot.exit.length,
      });
      snapshot.editorNotes = action.editorNotes;
    }
    return snapshot;
  }

  function publicActSnapshot(act) {
    const snapshot = {name: act.name, steps: act.steps || []};
    if (act.editorNotes) {
      window.ChikoSeparators.parse(act.editorNotes, {steps: snapshot.steps.length});
      snapshot.editorNotes = act.editorNotes;
    }
    return snapshot;
  }

  async function publishStoreItem(form) {
    if (!root) throw new Error("Select a robot before publishing its content.");
    const type = storeType(form.type);
    const slot = Number(form.slot);
    if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
      throw new Error("Select a valid library item.");
    const authorHandle = await getCurrentScreenName();
    if (!authorHandle) throw new Error("Save a screen name in your profile before publishing.");
    const access = await getAccess();
    const config = await getConfig();
    let name;
    let content;
    if (type === "faces") {
      const faceMeta = (await root.child(`faceMeta/slot${slot}`).once("value")).val();
      if (!faceMeta || faceMeta.deleted) throw new Error("Face not found.");
      if (!canPublishStoreSource(faceMeta, access))
        throw new Error("You can publish only content you created or modified.");
      const dependency = await captureStoreFace(slot, access);
      name = dependency.item.name;
      content = {item: dependency.item, sourceSlot: slot, dependencies: {actions: [], faces: []}};
    } else if (type === "actions") {
      const index = config._slots.actions.indexOf(slot);
      const action = index >= 0 ? config.actions[index] : null;
      if (!action) throw new Error("Action not found.");
      if (!canPublishStoreSource(action, access))
        throw new Error("You can publish only content you created or modified.");
      const dependencies = [];
      for (const faceSlot of actionFaceSlots(action)) {
        dependencies.push(await captureStoreFace(faceSlot, access));
      }
      name = action.name;
      content = {
        item: publicActionSnapshot(action),
        dependencies: {actions: [], faces: dependencies},
      };
    } else {
      const index = config._slots.acts.indexOf(slot);
      const act = index >= 0 ? config.acts[index] : null;
      if (!act) throw new Error("Act not found.");
      if (!canPublishStoreSource(act, access))
        throw new Error("You can publish only content you created or modified.");
      const actions = [];
      const faceSlots = new Set();
      for (const step of act.steps || []) {
        const dependency = config.actions.find((action) => action.name === step.actionName);
        if (!dependency) throw new Error(`Action "${step.actionName}" is unavailable.`);
        if (!actions.some((entry) => entry.item.name === dependency.name)) {
          actions.push({
            authorUid: storeSourceAuthor(dependency, access),
            authorHandle: await getStoreHandle(storeSourceAuthor(dependency, access)),
            item: publicActionSnapshot(dependency),
          });
          actionFaceSlots(dependency).forEach((faceSlot) => faceSlots.add(faceSlot));
        }
        if (step.faceSlot !== undefined) faceSlots.add(step.faceSlot);
      }
      const faces = [];
      for (const faceSlot of faceSlots) {
        faces.push(await captureStoreFace(faceSlot, access));
      }
      name = act.name;
      content = {
        item: publicActSnapshot(act),
        dependencies: {actions, faces},
      };
    }
    const itemRef = publicStoreRoot().child(`items/${type}`).push();
    const item = {
      name, authorUid: user.uid, authorHandle, createdAt: Date.now(), content,
    };
    await itemRef.set(item);
    return jsonResponse({ok: true, id: itemRef.key, type, name});
  }

  function storeItemSummary(type, content) {
    const item = content && content.item;
    if (!item) return "Shared content";
    if (type === "faces") {
      const count = Array.isArray(item.counts) ? item.counts.reduce((sum, value) => sum + value, 0) : 0;
      return `${count} frame${count === 1 ? "" : "s"}`;
    }
    if (type === "actions") {
      const count = ["enter", "loop", "exit"].reduce((sum, phase) =>
        sum + (Array.isArray(item[phase]) ? item[phase].length : 0), 0);
      const faces = content.dependencies?.faces?.length || 0;
      return `${count} routine command${count === 1 ? "" : "s"}${faces ? ` · ${faces} face${faces === 1 ? "" : "s"} included` : ""}`;
    }
    const steps = Array.isArray(item.steps) ? item.steps.length : 0;
    const actions = content.dependencies?.actions?.length || 0;
    const faces = content.dependencies?.faces?.length || 0;
    return `${steps} step${steps === 1 ? "" : "s"} · ${actions} action${actions === 1 ? "" : "s"} · ${faces} face${faces === 1 ? "" : "s"} included`;
  }

  function validateImportedAction(action, name, faceMap, existingActions, config) {
    if (!action || typeof action.name !== "string" ||
        !Number.isInteger(action.gestureFace) || action.gestureFace < -1 ||
        action.gestureFace > 5 || action.gestureFace === 4) {
      throw new Error("A bundled action is invalid.");
    }
    const result = {name, gestureFace: action.gestureFace};
    for (const phase of ["enter", "loop", "exit"]) {
      if (!Array.isArray(action[phase]) || action[phase].length > 12)
        throw new Error(`The bundled action has an invalid ${phase} routine.`);
      result[phase] = action[phase].map((command) => {
        if (!command || typeof command !== "object")
          throw new Error("A bundled routine command is invalid.");
        const easeIn = command.easeIn ?? command.smoothness ?? 0;
        const easeOut = command.easeOut ?? command.smoothness ?? 0;
        if (command.type === "joint" &&
            [command.target, command.angle, command.speed,
              easeIn, easeOut].every(Number.isInteger) &&
            command.target >= 0 && command.target < 4 &&
            command.angle >= -90 && command.angle <= 90 &&
            command.speed >= 1 && command.speed <= 100 &&
            easeIn >= 0 && easeIn <= 100 &&
            easeOut >= 0 && easeOut <= 100 &&
            typeof command.blocking === "boolean") {
          return {
            type: "joint", target: command.target, angle: command.angle,
            speed: command.speed, easeIn, easeOut,
            blocking: command.blocking,
          };
        }
        if (command.type === "eyes" && Number.isInteger(command.target) &&
            command.target >= 0 && command.target <= 7) {
          return {type: "eyes", target: command.target};
        }
        if (command.type === "face" && Number.isInteger(command.target) &&
            faceMap.has(command.target)) {
          return {type: "face", target: faceMap.get(command.target)};
        }
        throw new Error("A bundled action contains an invalid command or missing face.");
      });
    }
    if (action.editorNotes !== undefined) {
      if (typeof action.editorNotes !== "string" || !action.editorNotes.length)
        throw new Error("The shared Action has invalid editor notes.");
      window.ChikoSeparators.parse(action.editorNotes, {
        enter: result.enter.length, loop: result.loop.length, exit: result.exit.length,
      });
      result.editorNotes = action.editorNotes;
    }
    if (result.gestureFace >= 0 &&
        existingActions.some((saved) => saved.gestureFace === result.gestureFace)) {
      result.gestureFace = -1;
    }
    configCache = config;
    validateAction(result, existingActions, existingActions.length);
    return result;
  }

  function makeUniqueStoreCopyName(name, names) {
    if (typeof name !== "string" || !name.trim())
      throw new Error("A bundled item is missing its name.");
    for (let index = 1; index <= 12; index++) {
      const suffix = index === 1 ? " copy" : ` copy ${index}`;
      const candidate = `${name.slice(0, 24 - suffix.length).trimEnd()}${suffix}`;
      if (/^[A-Za-z0-9 _-]{1,24}$/.test(candidate) && !names.includes(candidate))
        return candidate;
    }
    throw new Error(`Could not make a unique copy of "${name}".`);
  }

  async function importStoreItem(form) {
    if (!root) throw new Error("Select a robot before importing content.");
    const type = storeType(form.type);
    const id = storeId(form.id);
    const storeItem = (await publicStoreRoot().child(`items/${type}/${id}`).once("value")).val();
    if (!storeItem || !storeItem.content || !storeItem.content.item)
      throw new Error("Store item not found or is invalid.");
    const access = await getAccess();
    const config = await getConfig();
    const state = await getState();
    const content = storeItem.content;
    const actionsToImport = type === "actions" ? [{item: content.item}] :
      type === "acts" ? content.dependencies?.actions : [];
    if (!Array.isArray(actionsToImport))
      throw new Error("This Act is missing its bundled Actions.");
    const facesToImport = type === "faces" ?
      [{sourceSlot: content.sourceSlot, item: content.item}] :
      content.dependencies?.faces || [];
    if (!Array.isArray(facesToImport))
      throw new Error("The shared content has invalid face dependencies.");
    if (actionsToImport.length > 6 || facesToImport.length > 6)
      throw new Error("The shared bundle exceeds this robot's library capacity.");
    if (type === "acts" && (!content.item || !Array.isArray(content.item.steps) ||
        content.item.steps.length < 1 || content.item.steps.length > 12))
      throw new Error("The shared Act is invalid.");

    const existingActionSlots = new Set(config._slots.actions);
    const freeActionSlots = [0, 1, 2, 3, 4, 5].filter((slot) => !existingActionSlots.has(slot));
    if (actionsToImport.length > freeActionSlots.length)
      throw new Error("Not enough empty Action slots. Nothing was imported.");
    const existingActSlots = new Set(config._slots.acts);
    const freeActSlot = [0, 1, 2, 3, 4, 5].find((slot) => !existingActSlots.has(slot));
    if (type === "acts" && freeActSlot === undefined)
      throw new Error("No empty Act slot is available. Nothing was imported.");

    const currentFaces = (await root.child("faceMeta").once("value")).val() || {};
    const freeFaceSlots = [0, 1, 2, 3, 4, 5].filter((slot) =>
      !currentFaces[`slot${slot}`] || currentFaces[`slot${slot}`].deleted);
    if (facesToImport.length > freeFaceSlots.length)
      throw new Error("Not enough empty Face slots. Nothing was imported.");
    if (facesToImport.length && state.faceStorageVersion !== 1)
      throw new Error("Connect a robot with face-storage support before importing this bundle.");

    const faceMap = new Map();
    facesToImport.forEach((dependency, index) => {
      if (!dependency || !Number.isInteger(dependency.sourceSlot) ||
          dependency.sourceSlot < 0 || dependency.sourceSlot >= 6 ||
          !dependency.item || faceMap.has(dependency.sourceSlot)) {
        throw new Error("The shared bundle has invalid or duplicate face dependencies.");
      }
      validateFaceContent(dependency.item);
      faceMap.set(dependency.sourceSlot, freeFaceSlots[index]);
    });

    const actionNames = (config.actions || []).map((action) => action.name);
    const importedActions = [];
    const actionNameMap = new Map();
    for (const dependency of actionsToImport) {
      if (!dependency || !dependency.item || actionNameMap.has(dependency.item.name))
        throw new Error("The shared bundle has invalid or duplicate Action dependencies.");
      const name = makeUniqueStoreCopyName(dependency.item.name, actionNames);
      const action = validateImportedAction(
        dependency.item, name, faceMap, [...config.actions, ...importedActions], config);
      actionNames.push(name);
      actionNameMap.set(dependency.item.name, name);
      importedActions.push(action);
    }
    if (type === "acts") {
      for (const step of content.item.steps) {
        if (!step || !actionNameMap.has(step.actionName) ||
            !Number.isInteger(step.loopCount) || step.loopCount < 0 || step.loopCount > 100 ||
            typeof step.runEnter !== "boolean" || typeof step.runExit !== "boolean" ||
            (step.faceSlot !== undefined && !faceMap.has(step.faceSlot))) {
          throw new Error("The shared Act contains invalid or missing dependencies.");
        }
      }
    }
    if (importedActions.length) await ensureCollectionsVersion(config, access);
    if (type === "acts" && content.item.steps.some((step) => step.faceSlot !== undefined) &&
        (state.actFaceVersion !== 1 || !hasFreshRobotState(state))) {
      throw new Error("Connect a robot with firmware that supports Act faces.");
    }

    if (facesToImport.length) {
      const updates = {};
      for (let index = 0; index < facesToImport.length; index++) {
        const destination = freeFaceSlots[index];
        const face = facesToImport[index].item;
        const previous = currentFaces[`slot${destination}`];
        const revision = root.child("faceMeta").push().key;
        const metadata = {
          name: face.name.trim(), counts: face.counts, durations: face.durations,
          revision, createdBy: user.uid,
        };
        if (previous?.revision) metadata.previousRevision = previous.revision;
        const frames = {revision};
        face.frames.forEach((frame, frameIndex) => { frames[`frame${frameIndex}`] = frame; });
        if (face.layerMeta !== undefined) {
          frames.layerMeta = face.layerMeta;
          face.layerFrames.forEach((frame, frameIndex) => {
            frames[`layers${frameIndex}`] = frame;
          });
        }
        updates[`faceMeta/slot${destination}`] = metadata;
        updates[`faceData/slot${destination}`] = frames;
      }
      const syncCommand = root.child("commands").push();
      const createdAt = Date.now();
      updates[`commands/${syncCommand.key}`] = {
        type: "syncFaces", createdBy: user.uid, createdAt, expiresAt: createdAt + 30000,
      };
      await root.update(updates);
    }

    let importedActionNames = [];
    if (importedActions.length) {
      try {
        for (let index = 0; index < importedActions.length; index++) {
          const action = importedActions[index];
          await transact(root.child(`config/actions/${freeActionSlots[index]}`), (current) =>
            current == null ? {...action, createdBy: user.uid} : undefined);
          importedActionNames.push(action.name);
          await writeConfigRevision("actions");
        }
      } catch (error) {
        const alreadyCopied = [
          ...facesToImport.map((_, index) => `Face slot ${freeFaceSlots[index] + 1}`),
          ...importedActionNames,
        ];
        if (alreadyCopied.length)
          throw new Error(`Already copied ${alreadyCopied.join(", ")}; remaining Actions were not imported: ${error.message}`);
        throw error;
      }
    }

    let importedActName = "";
    if (type === "acts") {
      try {
        const steps = content.item.steps.map((step) => ({
          actionName: actionNameMap.get(step.actionName),
          loopCount: step.loopCount, runEnter: step.runEnter, runExit: step.runExit,
          ...(step.faceSlot === undefined ? {} : {faceSlot: faceMap.get(step.faceSlot)}),
        }));
        await validateActFaces(steps, false);
        const name = makeUniqueStoreCopyName(
          content.item.name, (config.acts || []).map((act) => act.name));
        const act = {name, steps};
        if (content.item.editorNotes !== undefined) {
          if (typeof content.item.editorNotes !== "string" || !content.item.editorNotes.length)
            throw new Error("The shared Act has invalid editor notes.");
          window.ChikoSeparators.parse(content.item.editorNotes, {steps: steps.length});
          act.editorNotes = content.item.editorNotes;
        }
        await updateRobotData("putAct", {index: -1, item: act});
        importedActName = name;
      } catch (error) {
        const copied = [
          ...facesToImport.map((_, index) => `Face slot ${freeFaceSlots[index] + 1}`),
          ...importedActionNames,
        ];
        const prefix = copied.length ? `Copied ${copied.join(", ")}, but ` : "";
        throw new Error(`${prefix}the Act could not be imported: ${error.message}`);
      }
    }
    return jsonResponse({
      ok: true, type, importedActionNames, importedActName,
      importedFaceSlots: facesToImport.map((_, index) => freeFaceSlots[index]),
      faceSyncPending: facesToImport.length > 0,
    });
  }

  async function publicStoreRequest(path, method, form) {
    const store = publicStoreRoot();
    if (path === "/api/store/profile" && method === "GET") {
      const screenName = await getCurrentScreenName();
      return jsonResponse({screenName});
    }
    if (path === "/api/store/items" && method === "GET") {
      const [snapshots, profilesSnapshot] = await Promise.all([
        Promise.all(publicStoreTypes.map((type) => store.child(`items/${type}`).once("value"))),
        store.child("profiles").once("value"),
      ]);
      const profiles = profilesSnapshot.val() || {};
      const hasOwnListings = snapshots.some((snapshot) =>
        Object.values(snapshot.val() || {}).some((item) => item?.authorUid === user.uid));
      const publicProfileRef = store.child(`profiles/${user.uid}`);
      if (hasOwnListings) {
        const screenName = await getCurrentScreenName();
        if (screenName && profiles[user.uid]?.screenName !== screenName) {
          await publicProfileRef.set({screenName});
          profiles[user.uid] = {screenName};
        }
      } else if (profiles[user.uid]) {
        await publicProfileRef.remove();
        delete profiles[user.uid];
      }
      const items = [];
      snapshots.forEach((snapshot, typeIndex) => {
        const type = publicStoreTypes[typeIndex];
        const values = snapshot.val() || {};
        Object.entries(values).forEach(([id, item]) => {
          if (!item || typeof item !== "object") return;
          const votes = item.votes && typeof item.votes === "object" ? item.votes : {};
          const currentName = profiles[item.authorUid]?.screenName;
          items.push({
            id, type, name: typeof item.name === "string" ? item.name : "Shared item",
            authorHandle: typeof currentName === "string" && currentName.trim()
              ? currentName.trim()
              : (typeof item.authorHandle === "string" ? item.authorHandle : "unknown"),
            createdAt: Number(item.createdAt) || 0,
            votes: Object.keys(votes).length, voted: Boolean(votes[user.uid]),
            owned: item.authorUid === user.uid,
            summary: storeItemSummary(type, item.content),
          });
        });
      });
      items.sort((left, right) => right.createdAt - left.createdAt);
      return jsonResponse({items});
    }
    if (path === "/api/store/sources" && method === "GET") {
      if (!root) throw new Error("Select a robot to publish or import its content.");
      const [config, access, metadata] = await Promise.all([
        getConfig(), getAccess(), root.child("faceMeta").once("value"),
      ]);
      const source = (item, slot) => ({
        slot,
        name: item.name,
        modified: item.modifiedBy === user.uid && storeSourceAuthor(item, access) !== user.uid,
      });
      const faces = metadata.val() || {};
      return jsonResponse({
        faces: Array.from({length: 6}, (_, slot) => {
          const face = faces[`slot${slot}`];
          return face && !face.deleted && canPublishStoreSource(face, access)
            ? source(face, slot) : null;
        }).filter(Boolean),
        actions: config.actions.map((action, index) =>
          canPublishStoreSource(action, access)
            ? source(action, config._slots.actions[index]) : null).filter(Boolean),
        acts: config.acts.map((act, index) =>
          canPublishStoreSource(act, access)
            ? source(act, config._slots.acts[index]) : null).filter(Boolean),
      });
    }
    if (path === "/api/store/publish" && method === "POST")
      return publishStoreItem(form);
    if (path === "/api/store/vote" && method === "POST") {
      const type = storeType(form.type), id = storeId(form.id);
      const voteRef = store.child(`items/${type}/${id}/votes/${user.uid}`);
      const item = (await store.child(`items/${type}/${id}`).once("value")).val();
      if (!item)
        throw new Error("Store item not found.");
      if (item.authorUid === user.uid) throw new Error("You cannot rate your own listing.");
      if (form.vote === "1") await voteRef.set(true);
      else if (form.vote === "0") await voteRef.remove();
      else throw new Error("Invalid rating.");
      return jsonResponse({ok: true});
    }
    if (path === "/api/store/unpublish" && method === "POST") {
      const type = storeType(form.type), id = storeId(form.id);
      const itemRef = store.child(`items/${type}/${id}`);
      const item = (await itemRef.once("value")).val();
      if (!item) throw new Error("Store item not found.");
      if (item.authorUid !== user.uid)
        throw new Error("Only the author can remove a store listing.");
      await itemRef.remove();
      return jsonResponse({ok: true});
    }
    if (path === "/api/store/import" && method === "POST")
      return importStoreItem(form);
    return errorResponse("Not found.", 404);
  }

  async function apiRequest(path, init, ticket) {
    await authReady;
    if (!user) return errorResponse("Sign in to control your robot.", 401);
    const method = (init && init.method || "GET").toUpperCase();
    const form = parseFormBody(init);
    try {
      if (path.startsWith("/api/store/")) {
        return await publicStoreRequest(path, method, form);
      }
      if (!root) return errorResponse("Link or select a robot before using this page.", 409);
      const config = await getConfig();
      const state = await getState();
      const settings = getSettings(config);
      const requireAdminOnlineRobot = async () => {
        const access = await getAccess();
        if (access.role !== "admin") throw new Error("Administrator access is required.");
        if (!hasFreshRobotState(state))
          throw new Error("Connect to the robot before using this control.");
      };
      if (path === "/api/firmware" && method === "GET") {
        const access = await getAccess();
        const storedChannel = (await root.child("firmware/channel").once("value")).val();
        const channel = storedChannel || "release";
        if (!firmwareChannels.includes(channel))
          throw new Error("Firmware update channel setting is invalid.");
        return jsonResponse({
          channel,
          isAdmin: access.role === "admin",
          otaSupported: state.otaSupported === 1,
          otaCatalogSupported: state.otaCatalogSupported === 1,
          firmwareVersion: typeof state.firmwareVersion === "string"
            ? state.firmwareVersion : "unavailable",
          firmwareUpdate: state.firmwareUpdate || {},
          online: hasFreshRobotState(state),
        });
      }
      if (path === "/api/firmware/channel" && method === "POST") {
        const access = await getAccess();
        if (access.role !== "admin")
          throw new Error("Administrator access is required.");
        if (!firmwareChannels.includes(form.channel))
          return errorResponse("Choose release-only or beta-accepted updates.", 400);
        await root.child("firmware/channel").set(form.channel);
        return jsonResponse({ok: true, channel: form.channel});
      }
      if (path === "/api/firmware/check" && method === "POST") {
        const access = await getAccess();
        if (access.role !== "admin")
          throw new Error("Administrator access is required.");
        const storedChannel = (await root.child("firmware/channel").once("value")).val();
        const channel = storedChannel || "release";
        if (!firmwareChannels.includes(channel))
          throw new Error("Firmware update channel setting is invalid.");
        return jsonResponse(await checkFirmwareUpdate(state, channel));
      }
      if (path === "/api/firmware/install" && method === "POST") {
        await requireAdminOnlineRobot();
        if (state.otaSupported !== 1)
          throw new Error("The connected firmware does not support OTA updates.");
        const storedChannel = (await root.child("firmware/channel").once("value")).val();
        const channel = storedChannel || "release";
        if (!firmwareChannels.includes(channel))
          throw new Error("Firmware update channel setting is invalid.");
        const versions = await getFirmwareCatalog(channel);
        const selected = versions.find((manifest) =>
          manifest.channel === form.channel && manifest.version === form.version);
        if (!selected)
          throw new Error("That firmware version is no longer available. Check the catalog again.");
        if (state.otaCatalogSupported !== 1 &&
            (versions[0].channel !== selected.channel ||
             versions[0].version !== selected.version))
          throw new Error("Update the robot firmware before selecting a historical version.");
        await sendCommand({
          type: "updateFirmware",
          channel: selected.channel,
          version: selected.version,
        }, 45000, ticket);
        return jsonResponse({ok: true, manifest: selected}, 202);
      }
      if (path === "/api/device/power-off" && method === "POST") {
        await requireAdminOnlineRobot();
        return jsonResponse(await sendCommand({ type: "powerOff" }, undefined, ticket), 202);
      }
      if (path === "/api/device/reboot" && method === "POST") {
        await requireAdminOnlineRobot();
        return jsonResponse(await sendCommand({ type: "reboot" }, undefined, ticket), 202);
      }
      if (path === "/api/settings/reset" && method === "POST") {
        await requireAdminOnlineRobot();
        await saveConfigPart("settings", {
          robotName: "CHIKO_AP",
          servoIdleSeconds: 30,
          timezoneOffsetMinutes: 60,
          daylightOffsetMinutes: 60,
          batteryMinVoltage: 3.3,
          maxJointSpeedDegreesPerSecond: 300,
          jointMaxAngles: [90, 90, 90, 90],
          powerButtonStopEnabled: true,
          powerButtonSleepEnabled: true,
          powerButtonOffHoldSeconds: 3,
          powerButtonOnHoldSeconds: 1,
          statusLedEnabled: true,
          statusLedBrightnessPercent: 70,
          statusLedActivityEnabled: true,
          accelerometerRangeG: 2,
          accelerometerBandwidthCode: 12,
          accelerometerTapThreshold: 2,
        });
        await sendCommand({ type: "resetSettings" }, undefined, ticket);
        return jsonResponse({ ok: true }, 202);
      }
      if (path === "/api/faces" && method === "GET") {
        const access = await getAccess();
        const meta = (await root.child("faceMeta").once("value")).val() || {};
        const faces = Array.from({ length: 6 }, (_, slot) => {
          const face = meta[`slot${slot}`];
          return face && !face.deleted ? {
            slot, ...face, canModify: canModify(face, access),
            synced: state.faceRevisions?.[`slot${slot}`] === face.revision,
          } : null;
        });
        return jsonResponse({ faces, lastSeen: Number(state.lastSeen || 0),
          runningFaceIndex: Number.isInteger(state.runningFaceIndex) ? state.runningFaceIndex : null,
          pendingFaceIndex: Number.isInteger(state.pendingFaceIndex) ? state.pendingFaceIndex : null });
      }
      if (path === "/api/faces/load" && method === "POST") {
        const slot = Number(form.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
          throw new Error("Invalid face slot.");
        const key = `slot${slot}`;
        const meta = (await root.child(`faceMeta/${key}`).once("value")).val();
        const frames = (await root.child(`faceData/${key}`).once("value")).val();
        const latest = (await root.child(`faceMeta/${key}`).once("value")).val();
        if (!meta || meta.deleted || !frames || !latest || latest.revision !== meta.revision)
          throw new Error("Face is missing or changed while loading; try again.");
        return jsonResponse({ meta, frames });
      }
      if (path === "/api/faces/save" && method === "POST") {
        const face = JSON.parse(form.face || "null");
        if (!face || !Number.isInteger(face.slot) || face.slot < 0 || face.slot >= 6)
          throw new Error("Invalid face slot.");
        validateFaceContent(face);
        return jsonResponse(await updateRobotData("saveFace", {face, expectedRevision: form.expectedRevision || null}));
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
        if ((config.acts || []).some((act) => (act.steps || []).some((step) => step.faceSlot === slot)))
          throw new Error("Remove this face from its Acts before deleting it.");
        if (getDoubleTapBindings(config).some((binding) =>
          binding.type === 3 && Number(binding.target) === slot)) {
          throw new Error("Unassign this Face from double-tap in Playground before deleting it.");
        }
        return jsonResponse(await updateRobotData("deleteFace", {slot, expectedRevision: form.expectedRevision || null}));
      }
      if (path === "/api/faces/run" && method === "POST") {
        const slot = Number(form.slot);
        if (!Number.isInteger(slot) || slot < 0 || slot >= 6)
          throw new Error("Invalid face slot.");
        const face = (await root.child(`faceMeta/slot${slot}`).once("value")).val();
        if (!face || face.deleted) throw new Error("Face not found.");
        return jsonResponse({ ok: true, ...(await sendCommand({ type: "runFace", slot, revision: face.revision }, undefined, ticket)) });
      }
      if (path === "/api/faces/stop" && method === "POST") {
        return jsonResponse({ ok: true, ...(await sendCommand({ type: "stopFace" }, undefined, ticket)) });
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
        const access = await getAccess();
        const doubleTapBindings = getDoubleTapBindings(config);
        return jsonResponse({
          actions: (config.actions || []).map((action) => ({
            ...action,
            gestureEnabled: doubleTapBindings.some((binding) =>
              binding.type === 1 && binding.target === action.name),
            canModify: canModify(action, access),
          })),
          runningIndex: Number(state.runningIndex ?? -1),
          runningActIndex: Number(state.runningActIndex ?? -1),
          lastSeen: Number(state.lastSeen ?? 0),
        });
      }
      if (path === "/api/actions/status" && method === "GET") {
        const desiredActionRevision = await ensureConfigRevision("actions");
        const appliedActionRevision =
          state.appliedConfigRevisions?.actions || "";
        const lastSeen = Number(state.lastSeen ?? 0);
        return jsonResponse({
          runningIndex: Number(state.runningIndex ?? -1),
          runningActIndex: Number(state.runningActIndex ?? -1),
          lastSeen,
          actionSyncAvailable: state.configSyncVersion === 1 &&
            hasFreshRobotState(state) &&
            typeof desiredActionRevision === "string" &&
            desiredActionRevision.length > 0,
          desiredActionRevision,
          appliedActionRevision,
        });
      }
      if (path === "/api/actions" && method === "POST") {
        return jsonResponse(await updateAction(form));
      }
      if (path === "/api/playground/gestures" && method === "GET") {
        const access = await getAccess();
        const faceMeta = (await root.child("faceMeta").once("value")).val() || {};
        return jsonResponse({
          bindings: getDoubleTapBindings(config),
          inputs: [
            {name: "Top", defaultBehavior: "Look up"},
            {name: "Bottom", defaultBehavior: "Look down"},
            {name: "Left", defaultBehavior: "Show clock"},
            {name: "Right", defaultBehavior: "Show Wi-Fi"},
            {name: "Back", defaultBehavior: "Show robot ID"},
            {name: "Front", defaultBehavior: "Start built-in dance"},
          ],
          actions: (config.actions || []).map((action) => ({
            name: action.name, canModify: canModify(action, access),
          })),
          acts: (config.acts || []).map((act) => ({
            name: act.name, canModify: canModify(act, access),
          })),
          faces: Object.entries(faceMeta).flatMap(([key, face]) => {
            const slot = Number(key.replace("slot", ""));
            return /^slot[0-5]$/.test(key) && face && !face.deleted
              ? [{
                slot, name: face.name, canModify: canModify(face, access),
                synced: state.faceRevisions?.[key] === face.revision,
              }]
              : [];
          }),
          supported: state.doubleTapBindingsVersion === 2,
          online: hasFreshRobotState(state),
          lastSeen: Number(state.lastSeen || 0),
        });
      }
      if (path === "/api/playground/gestures" && method === "POST") {
        return jsonResponse(await updateDoubleTapAssignments(form));
      }
      if (path === "/api/actions/delete" && method === "POST") {
        return jsonResponse(await deleteAction(form));
      }
      if (path === "/api/actions/run" && method === "POST") {
        const result = await runAction(Number(form.index), ticket);
        return jsonResponse({ ok: true, stopping: false, ...result }, 202);
      }
      if (path === "/api/actions/preview" && method === "POST") {
        return jsonResponse({ok: true, ...(await previewRoutine(form, ticket))}, 202);
      }
      if (path === "/api/actions/stop" && method === "POST") {
        const result = await sendCommand({ type: "stopAction" }, undefined, ticket);
        return jsonResponse({ ok: true, stopping: true, ...result }, 202);
      }
      if (path === "/api/actions/reset" && method === "POST") {
        const result = await sendCommand({ type: "resetPose" }, undefined, ticket);
        return jsonResponse({ ok: true, ...result }, 202);
      }
      if (path === "/api/acts" && method === "GET") {
        const access = await getAccess();
        return jsonResponse({
          acts: (config.acts || []).map((act) => ({...act, canModify: canModify(act, access)})),
          runningIndex: Number(state.runningActIndex ?? -1),
          runningActionIndex: Number(state.runningActionIndex ?? -1),
          lastSeen: Number(state.lastSeen ?? 0),
        });
      }
      if (path === "/api/acts/status" && method === "GET") {
        const desiredActRevision = await ensureConfigRevision("acts");
        const appliedActRevision =
          state.appliedConfigRevisions?.acts || "";
        const lastSeen = Number(state.lastSeen ?? 0);
        return jsonResponse({
          runningIndex: Number(state.runningActIndex ?? -1),
          runningActionIndex: Number(state.runningActionIndex ?? -1),
          lastSeen,
          actSyncAvailable: state.configSyncVersion === 1 &&
            hasFreshRobotState(state) &&
            typeof desiredActRevision === "string" &&
            desiredActRevision.length > 0,
          desiredActRevision,
          appliedActRevision,
        });
      }
      if (path === "/api/acts" && method === "POST") {
        return jsonResponse(await updateAct(form));
      }
      if (path === "/api/acts/delete" && method === "POST") {
        return jsonResponse(await deleteAct(form));
      }
      if (path === "/api/acts/run" && method === "POST") {
        const result = await runAct(Number(form.index), ticket);
        return jsonResponse({ ok: true, stopping: false, ...result }, 202);
      }
      if (path === "/api/acts/preview" && method === "POST") {
        return jsonResponse({ok: true, ...(await previewAct(form, ticket))}, 202);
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
      if (path === "/api/playground/alarm" && method === "GET") {
        const access = await getAccess();
        return jsonResponse({
          alarms: getConfiguredAlarms(settings),
          timezoneOffsetMinutes: settings.timezoneOffsetMinutes,
          daylightOffsetMinutes: settings.daylightOffsetMinutes,
          alarmSupported: state.alarmVersion >= 2,
          isAdmin: access.role === "admin",
          settingsSync: settingsSyncStatus(settings, state),
          alarmSyncStatus: alarmSyncStatus(settings, state),
          actions: (config.actions || []).map((action) => action.name),
          acts: (config.acts || []).map((act) => act.name),
        });
      }
      if (path === "/api/playground/alarm" && method === "POST") {
        const access = await getAccess();
        if (access.role !== "admin")
          return errorResponse("Administrator access is required.", 403);
        if (!(state.alarmVersion >= 2))
          return errorResponse("Update the robot firmware before configuring the alarm.", 409);
        let alarms;
        if (typeof form.alarms !== "string" || form.alarms.length > 5000)
          return errorResponse("Alarm list is missing or too large.", 400);
        try {
          alarms = JSON.parse(form.alarms);
        } catch (_error) {
          return errorResponse("Alarm list must be valid JSON.", 400);
        }
        if (!Array.isArray(alarms) || alarms.length > 8)
          return errorResponse("You can save up to 8 alarms.", 400);
        const savedAlarms = [];
        for (const alarm of alarms) {
          if (!alarm || typeof alarm !== "object" || Array.isArray(alarm) ||
              typeof alarm.enabled !== "boolean" ||
              (alarm.name !== undefined &&
                (typeof alarm.name !== "string" || !alarm.name.trim() ||
                  alarm.name.trim().length > 32)) ||
              !/^([01]\d|2[0-3]):[0-5]\d$/.test(alarm.time || "") ||
              !["action", "act"].includes(alarm.type) ||
              typeof alarm.target !== "string" || alarm.target.length > 24 ||
              !Number.isInteger(alarm.runCount) || alarm.runCount < 1 ||
              alarm.runCount > 5 || !Number.isInteger(alarm.days) ||
              alarm.days < 1 || alarm.days > 127)
            return errorResponse("One or more alarm settings are invalid.", 400);
          const name = alarm.name === undefined
            ? `Alarm ${savedAlarms.length + 1}` : alarm.name.trim();
          const targets = alarm.type === "act" ? config.acts || [] : config.actions || [];
          if (alarm.enabled &&
              (!alarm.target || !targets.some((target) => target.name === alarm.target)))
            return errorResponse("Each enabled alarm must use an existing Action or Act.", 400);
          savedAlarms.push({
            name,
            enabled: alarm.enabled, time: alarm.time, type: alarm.type,
            target: alarm.target,
            runCount: alarm.type === "act" ? 1 : alarm.runCount,
            days: alarm.days,
          });
        }
        const firstAlarm = savedAlarms[0];
        const nextSettings = {
          ...settings,
          alarms: savedAlarms,
          alarmEnabled: Boolean(firstAlarm && firstAlarm.enabled),
          alarmTime: firstAlarm ? firstAlarm.time : "07:00",
          alarmType: firstAlarm ? firstAlarm.type : "action",
          alarmTarget: firstAlarm ? firstAlarm.target : "",
          alarmRunCount: firstAlarm ? firstAlarm.runCount : 1,
        };
        await saveConfigPart("settings", nextSettings);
        return jsonResponse({
          ok: true,
          settingsSync: settingsSyncStatus(nextSettings, state),
          alarmSyncStatus: alarmSyncStatus(nextSettings, state),
        });
      }
      if (path === "/api/settings" && method === "GET") {
        const access = await getAccess();
        return jsonResponse({
          ...settings,
          settingsSync: settingsSyncStatus(settings, state),
          isAdmin: access.role === "admin",
          robotName: settings.robotName || state.robotName || "CHIKO_AP",
          servoIdleSupported: state.servoIdleVersion === 1,
          statusLedSupported: state.statusLedVersion === 1,
          accelerometerSettingsSupported:
            state.accelerometerSettingsVersion === 1,
          firmwareVersion: typeof state.firmwareVersion === "string" && state.firmwareVersion ? state.firmwareVersion : "unavailable",
          wifiBootMode: 0,
          captivePortalEnabled: false,
          apOpen: false,
          stationSsid: "",
        });
      }
      if (path === "/api/accelerometer" && method === "GET") {
        const access = await getAccess();
        return jsonResponse({
          isAdmin: access.role === "admin",
          supported: state.accelerometerSettingsVersion === 1,
          online: hasFreshRobotState(state),
          settingsSync: accelerometerSettingsSyncStatus(settings, state),
          accelerometerRangeG: settings.accelerometerRangeG,
          accelerometerBandwidthCode: settings.accelerometerBandwidthCode,
          accelerometerTapThreshold: settings.accelerometerTapThreshold,
          diagnostics: state.accelerometer &&
            typeof state.accelerometer === "object" ? state.accelerometer : null,
        });
      }
      if (path === "/api/accelerometer" && method === "POST") {
        const access = await getAccess();
        if (access.role !== "admin")
          return errorResponse("Administrator access is required.", 403);
        if (state.accelerometerSettingsVersion !== 1)
          return errorResponse(
            "Update the robot firmware before configuring the accelerometer.",
            409);
        const rangeG = Number(form.accelerometerRangeG);
        const bandwidthCode = Number(form.accelerometerBandwidthCode);
        const tapThreshold = Number(form.accelerometerTapThreshold);
        if (![2, 4, 8, 16].includes(rangeG) ||
            !Number.isInteger(bandwidthCode) ||
            bandwidthCode < 8 || bandwidthCode > 15 ||
            !Number.isInteger(tapThreshold) ||
            tapThreshold < 1 || tapThreshold > 31) {
          return errorResponse("Accelerometer settings are invalid.", 400);
        }
        const nextSettings = {
          ...settings,
          accelerometerRangeG: rangeG,
          accelerometerBandwidthCode: bandwidthCode,
          accelerometerTapThreshold: tapThreshold,
        };
        await saveConfigPart("settings", nextSettings);
        return jsonResponse({
          ok: true,
          settingsSync: accelerometerSettingsSyncStatus(nextSettings, state),
        });
      }
      if (path === "/api/access" && method === "GET") {
        const access = await getAccess();
        const members = access.role === "admin" ? (await root.child("members").once("value")).val() || {} : {};
        const invites = access.role === "admin"
          ? (await root.child("inviteCodes").once("value")).val() || {} : {};
        return jsonResponse({role: access.role, owner: access.owner, members,
          invites, uid: user.uid});
      }
      if (path === "/api/access" && method === "POST") {
        const operation = form.action === "create" ? "createInvitation" :
          form.action === "remove" && form.code ? "removeInvitation" :
          form.action === "remove" ? "removeMember" : "setMember";
        return jsonResponse(await updateRobotData(operation,
          {code: form.code, uid: form.uid, role: form.role}));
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
          robotName: form.robotName === undefined
            ? (settings.robotName || state.robotName || "CHIKO_AP") : form.robotName,
          alarms: getConfiguredAlarms(settings),
          servoIdleSeconds: form.servoIdleSeconds === undefined
            ? settings.servoIdleSeconds : Number(form.servoIdleSeconds),
          timezoneOffsetMinutes: Number(form.timezoneOffsetMinutes),
          daylightOffsetMinutes: Number(form.daylightOffsetMinutes),
          batteryMinVoltage: Number(form.batteryMinVoltage),
          maxJointSpeedDegreesPerSecond: Number(form.maxJointSpeedDegreesPerSecond),
          jointMaxAngles,
          powerButtonStopEnabled: form.powerButtonStopEnabled === "1",
          powerButtonSleepEnabled: form.powerButtonSleepEnabled === "1",
          powerButtonOffHoldSeconds: Number(form.powerButtonOffHoldSeconds),
          powerButtonOnHoldSeconds: Number(form.powerButtonOnHoldSeconds),
          statusLedEnabled: form.statusLedEnabled === undefined
            ? settings.statusLedEnabled : form.statusLedEnabled === "1",
          statusLedBrightnessPercent: form.statusLedBrightnessPercent === undefined
            ? settings.statusLedBrightnessPercent
            : Number(form.statusLedBrightnessPercent),
          statusLedActivityEnabled: form.statusLedActivityEnabled === undefined
            ? settings.statusLedActivityEnabled
            : form.statusLedActivityEnabled === "1",
          accelerometerRangeG: settings.accelerometerRangeG,
          accelerometerBandwidthCode: settings.accelerometerBandwidthCode,
          accelerometerTapThreshold: settings.accelerometerTapThreshold,
        };
        if (state.servoIdleVersion !== 1 &&
            (nextSettings.robotName !== (settings.robotName || state.robotName || "CHIKO_AP") ||
             nextSettings.servoIdleSeconds !== settings.servoIdleSeconds)) {
          return errorResponse("Update the robot firmware before changing its name or servo idle timeout.", 409);
        }
        if (!/^[A-Za-z0-9 _-]{1,32}$/.test(nextSettings.robotName) ||
            !/[A-Za-z0-9_-]/.test(nextSettings.robotName) ||
            !Number.isInteger(nextSettings.servoIdleSeconds) ||
            nextSettings.servoIdleSeconds < 1 || nextSettings.servoIdleSeconds > 3600 ||
            !Number.isInteger(nextSettings.timezoneOffsetMinutes) ||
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
            !Number.isInteger(nextSettings.powerButtonOffHoldSeconds) ||
            nextSettings.powerButtonOffHoldSeconds < 1 ||
            nextSettings.powerButtonOffHoldSeconds > 30 ||
            !Number.isInteger(nextSettings.powerButtonOnHoldSeconds) ||
            nextSettings.powerButtonOnHoldSeconds < 1 ||
            nextSettings.powerButtonOnHoldSeconds > 30 ||
            !Number.isInteger(nextSettings.statusLedBrightnessPercent) ||
            nextSettings.statusLedBrightnessPercent < 0 ||
            nextSettings.statusLedBrightnessPercent > 100) {
          return errorResponse("One or more settings are invalid.", 400);
        }
        await saveConfigPart("settings", nextSettings);
        return jsonResponse({
          ok: true,
          settingsSync: settingsSyncStatus(nextSettings, state),
        });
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
      return errorResponse(publicError(error, "Cloud request failed. Check your connection and try again."), 409);
    }
  }

  window.fetch = function (input, init) {
    const rawUrl = typeof input === "string" ? input : input.url;
    const url = new URL(rawUrl, window.location.href);
    if (!url.pathname.startsWith("/api/")) {
      return nativeFetch(input, init);
    }
    const method = (init && init.method || "GET").toUpperCase();
    if (method === "POST" && ["/api/actions/run", "/api/acts/run",
      "/api/actions/preview", "/api/acts/preview",
      "/api/actions/stop", "/api/actions/reset", "/api/faces/run", "/api/faces/stop",
      "/api/device/power-off", "/api/device/reboot", "/api/settings/reset",
      "/api/firmware/install"].includes(url.pathname)) {
      const before = commandEnqueueBarrier;
      let release;
      const done = new Promise((resolve) => { release = resolve; });
      commandEnqueueBarrier = before.then(() => done);
      return apiRequest(url.pathname, init, {before, release}).finally(release);
    }
    return apiRequest(url.pathname, init);
  };

  if (!window.firebase || !firebase.apps || firebase.apps.length === 0) {
    gate.querySelector("#chiko-login").hidden = false;
    gate.querySelector("#chiko-loading").hidden = true;
    gate.querySelector("#chiko-login-error").textContent =
      "The cloud service could not start. Please try again later.";
    gate.hidden = false;
    return;
  }

  const auth = firebase.auth();
  async function accessibleRobotIds(uid) {
    const database = firebase.database();
    const snapshot = await database.ref(`users/${uid}/robotIds`).once("value");
    const linked = snapshot.val() || {};
    const candidates = Object.keys(linked);
    const permitted = await Promise.all(candidates.map(async (robotId) => {
      if (linked[robotId] === false) return false;
      const robot = database.ref(`robots/${robotId}`);
      let owner;
      try {
        owner = (await robot.child("ownerUid").once("value")).val();
      } catch (error) {
        if (error.code === "PERMISSION_DENIED") return false;
        throw error;
      }
      if (owner === uid) return true;
      if (!owner) return false;
      const member = (await robot.child(`members/${uid}`).once("value")).val();
      if (member?.role === "admin" || member?.role === "member") return true;
      const key = linked[robotId];
      if (typeof key !== "string") return false;
      try {
        const invitation = (await database.ref(`invitationsByCode/${key}`).once("value")).val();
        if (invitation?.robotId !== robotId ||
            !["admin", "member"].includes(invitation.role) ||
            Number(invitation.expiresAt) <= Date.now()) return false;
        return true;
      } catch (error) {
        if (error.code === "PERMISSION_DENIED") return false;
        throw error;
      }
    }));
    return candidates.filter((robotId, index) => permitted[index]);
  }
  auth.onAuthStateChanged(async (signedInUser) => {
    const generation = ++authGeneration;
    stopStateListeners();
    user = signedInUser;
    root = null;
    shopAdminMenuLink.hidden = true;
    superUserMenuLink.hidden = true;
    accountBar.querySelector("#chiko-portal-status").textContent = "";
    const loginForm = gate.querySelector("#chiko-login");
    const claimForm = gate.querySelector("#chiko-claim-robot");
    const loading = gate.querySelector("#chiko-loading");
    if (!user) {
      robotIds = [];
      setUserMenuOpen(false);
      gate.hidden = false;
      loginForm.hidden = false;
      claimForm.hidden = true;
      loading.hidden = true;
      accountBar.hidden = true;
      window.ChikoLayout.refresh();
      document.body.classList.add("cloud-locked");
    } else {
      updatePortalMenu(user, generation);
      if (!user.emailVerified && typeof user.reload === "function")
        await user.reload();
      loginForm.hidden = true;
      claimForm.hidden = true;
      loading.hidden = false;
      gate.hidden = false;
      document.body.classList.add("cloud-locked");
      gate.querySelector("#chiko-loading-status").textContent = "Loading your robots...";
      gate.querySelector("#chiko-retry").hidden = true;
      accountBar.hidden = false;
      window.ChikoLayout.refresh();
      try {
        const pathname = window.location.pathname.replace(/\/$/, "").replace(/\.html$/, "");
        const publicStorePage = pathname === "/store";
        const profilePage = ["/profile", "/avatar"].includes(pathname);
        const pageWithoutRobot = publicStorePage || profilePage;
        const statusMessage = accountBar.querySelector("#chiko-status-message");
        statusMessage.textContent = "";
        firebase.database().ref(`users/${user.uid}/profile`).once("value")
          .then((snapshot) => {
            if (generation === authGeneration) renderUserProfile(snapshot.val() || {});
          })
          .catch((error) => {
            if (generation === authGeneration)
              statusMessage.textContent = `Unable to load your profile: ${publicError(error, "Please try again.")}`;
          });
        let timeout;
        const accessible = await Promise.race([
          accessibleRobotIds(user.uid),
          new Promise((resolve, reject) => {
            timeout = setTimeout(() => reject(new Error("Connection timed out. Check your internet connection and try again.")), 15000);
          }),
        ]).finally(() => clearTimeout(timeout));
        if (generation !== authGeneration) return;
        robotIds = accessible;
        const savedRobotId = window.localStorage.getItem(`chikoRobot:${user.uid}`);
        const selectedRobotId = robotIds.includes(savedRobotId)
          ? savedRobotId
          : (robotIds[0] || "");
        ["#chiko-battery", "#chiko-wifi", "#chiko-joints"].forEach((selector) => {
          accountBar.querySelector(selector).hidden = !selectedRobotId;
        });
        const selector = accountBar.querySelector("#chiko-robot-select");
        selector.replaceChildren();
        if (robotIds.length === 0) {
          const option = document.createElement("option");
          option.textContent = "No linked robots";
          option.value = "";
          selector.appendChild(option);
        } else {
          robotIds.forEach((robotId, index) => {
            const option = document.createElement("option");
            option.value = robotId;
            option.textContent = `Robot ${index + 1} (loading name)`;
            selector.appendChild(option);
          });
          selector.value = selectedRobotId;
          window.localStorage.setItem(`chikoRobot:${user.uid}`, selectedRobotId);
          root = firebase.database().ref(`robots/${selectedRobotId}`);
          renderRobotStatus();
          watchRobotStates(generation);
        }
        selector.disabled = robotIds.length < 2;
        accountBar.querySelector("#chiko-remove-robot").hidden = robotIds.length === 0;
        loading.hidden = true;
        claimForm.hidden = Boolean(selectedRobotId);
        window.ChikoIcons.set(gate.querySelector("#chiko-claim-back"),
          selectedRobotId ? "cancel" : "signOut", selectedRobotId ? "Cancel" : "Sign out");
        gate.hidden = Boolean(selectedRobotId) || pageWithoutRobot;
        document.body.classList.toggle("cloud-locked", !selectedRobotId && !pageWithoutRobot);
        if (!selectedRobotId) {
          gate.querySelector("#chiko-claim-error").textContent =
            "No robots are linked to this account yet.";
        }
      } catch (error) {
        if (generation !== authGeneration) return;
        gate.hidden = false;
        document.body.classList.add("cloud-locked");
        gate.querySelector("#chiko-loading-status").textContent =
          `Unable to load your robot list: ${publicError(error, "Please check your connection and try again.")}`;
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
        `Unable to sign out: ${publicError(error, "Please try again.")}`;
    }
  });

  const loginForm = gate.querySelector("#chiko-login");
  const emailSubmit = gate.querySelector("#chiko-email-submit");
  const toggleAccount = gate.querySelector("#chiko-toggle-account");
  const loginStatus = gate.querySelector("#chiko-login-error");
  let creatingAccount = false;

  function setLoginBusy(busy) {
    emailSubmit.disabled = busy;
    toggleAccount.disabled = busy;
  }

  function loginError(error) {
    switch (error.code) {
      case "auth/account-exists-with-different-credential":
        return "An account already uses this email with another sign-in method. Sign in using that method.";
      case "auth/email-already-in-use":
        return "An account already uses this email. Sign in instead.";
      case "auth/operation-not-allowed":
        return "This sign-in method is not enabled. Contact the site administrator.";
      case "auth/unauthorized-domain":
        return "This website is not authorized for sign-in. Contact the site administrator.";
      case "auth/invalid-credential":
      case "auth/wrong-password":
      case "auth/user-not-found":
        return "Incorrect email or password.";
      case "auth/network-request-failed":
        return "Unable to connect. Check your internet connection and try again.";
      default:
        return publicError(error, "Unable to sign in. Please try again.");
    }
  }

  toggleAccount.addEventListener("click", () => {
    creatingAccount = !creatingAccount;
    emailSubmit.dataset.intent = creatingAccount ? "positive" : "proceed";
    toggleAccount.dataset.intent = creatingAccount ? "proceed" : "positive";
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

  gate.querySelector("#chiko-accept-invitation").addEventListener("click", async () => {
    const error = gate.querySelector("#chiko-claim-error");
    const form = new FormData(gate.querySelector("#chiko-claim-robot"));
    const code = String(form.get("inviteCode") || "").trim().toUpperCase();
    if (!user) {
      error.textContent = "Sign in before accepting an invitation.";
      return;
    }
    if (!/^[A-Z2-9]{10}$/.test(code)) {
      error.textContent = "Enter the 10-character invitation code.";
      return;
    }
    error.textContent = "Checking invitation...";
    try {
      const database = firebase.database();
      const invitation = (await database.ref(`invitationsByCode/${code}`).once("value")).val();
      if (!invitation?.robotId ||
          !["admin", "member"].includes(invitation.role) ||
          Number(invitation.expiresAt) <= Date.now()) {
        throw new Error("This invitation is invalid or has expired.");
      }
      await database.ref(`users/${user.uid}/robotIds/${invitation.robotId}`).set(code);
      window.localStorage.setItem(`chikoRobot:${user.uid}`, invitation.robotId);
      window.location.reload();
    } catch (acceptError) {
      error.textContent = publicError(acceptError, "Unable to accept this invitation.");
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
      const indexRef = firebase.database().ref(`users/${user.uid}/robotIds/${robotId}`);
      await indexRef.set(true);
      const ownerRef = firebase.database().ref(`robots/${robotId}/ownerUid`);
      let owner = (await ownerRef.once("value")).val();
      if (owner == null) {
        const result = await ownerRef.transaction(
          (currentOwner) => currentOwner == null ? user.uid : undefined,
          null,
          false,
        );
        owner = result.snapshot.val();
      }
      if (owner !== user.uid) {
        const member = (await firebase.database().ref(`robots/${robotId}/members/${user.uid}`).once("value")).val();
        if (!member || !["admin", "member"].includes(member.role))
          throw new Error("This robot is already linked to another account.");
      }
      window.localStorage.setItem(`chikoRobot:${user.uid}`, robotId);
      window.location.reload();
    } catch (claimError) {
      error.textContent = publicError(claimError, "Unable to link this robot.");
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
        `Unable to sign out: ${publicError(error, "Please try again.")}`;
    }
  });

  accountBar.querySelector("#chiko-add-robot").addEventListener("click", () => {
    gate.hidden = false;
    gate.querySelector("#chiko-login").hidden = true;
    gate.querySelector("#chiko-claim-robot").hidden = false;
    window.ChikoIcons.set(gate.querySelector("#chiko-claim-back"), "cancel", "Cancel");
    gate.querySelector("#chiko-claim-error").textContent = "";
  });
  accountBar.querySelector("#chiko-remove-robot").addEventListener("click", async () => {
    const robotId = accountBar.querySelector("#chiko-robot-select").value;
    if (!user || !robotId || !robotIds.includes(robotId)) return;
    try {
      await firebase.database().ref(`users/${user.uid}/robotIds/${robotId}`).set(false);
      window.localStorage.removeItem(`chikoRobot:${user.uid}`);
      window.location.reload();
    } catch (error) {
      accountBar.querySelector("#chiko-status-message").textContent =
        `Unable to remove this robot: ${publicError(error, "Please try again.")}`;
    }
  });
  accountBar.querySelector("#chiko-robot-select").addEventListener("change", (event) => {
    if (!user || !robotIds.includes(event.currentTarget.value)) return;
    window.localStorage.setItem(`chikoRobot:${user.uid}`, event.currentTarget.value);
    window.location.reload();
  });
  accountBar.querySelector("#chiko-sign-out").addEventListener("click", async () => {
    try {
      await auth.signOut();
    } catch (error) {
      accountBar.querySelector("#chiko-status-message").textContent =
        `Unable to sign out: ${publicError(error, "Please try again.")}`;
    }
  });
})();
