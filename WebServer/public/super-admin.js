(() => {
  const accessStatus = document.getElementById("super-access-status");
  const workspace = document.getElementById("super-workspace");
  const usersStatus = document.getElementById("users-status");
  const robotsStatus = document.getElementById("robots-status");
  const usersRoot = document.getElementById("super-users-list");
  const robotsRoot = document.getElementById("super-robots-list");
  const userSearch = document.getElementById("user-search");
  const userFilter = document.getElementById("user-filter");
  const robotSearch = document.getElementById("robot-search");
  const robotFilter = document.getElementById("robot-filter");
  const usersRef = firebase.database().ref("users");
  const robotsRef = firebase.database().ref("robots");
  let users = {};
  let robots = {};
  let currentUser = null;
  let listenersAttached = false;
  let authGeneration = 0;
  let freshnessTimer = null;
  let usersLoadError = "";
  let robotsLoadError = "";

  function showStatus(element, message, state) {
    element.textContent = message;
    element.dataset.state = state || "";
  }

  function isFresh(timestamp) {
    const age = Date.now() - Number(timestamp);
    return Number.isFinite(age) && age >= -45000 && age < 45000;
  }

  function userLabel(uid, user) {
    return user?.directory?.email || user?.profile?.screenName || uid;
  }

  function linkedRobotIds(uid, account) {
    return Object.entries(account?.robotIds || {})
      .filter(([, value]) => value !== false)
      .map(([robotId]) => robotId);
  }

  function robotAccounts(robotId, robot) {
    const linkedUids = new Set(Object.keys(robot?.members || {}));
    for (const [uid, account] of Object.entries(users)) {
      if (account?.robotIds?.[robotId] !== undefined &&
          account.robotIds[robotId] !== false) linkedUids.add(uid);
    }
    if (robot?.ownerUid) linkedUids.add(robot.ownerUid);
    return Array.from(linkedUids);
  }

  function matches(value, query) {
    return value.toLocaleLowerCase().includes(query);
  }

  function updateStats() {
    const accounts = Object.entries(users).filter(([, account]) =>
      account && typeof account === "object");
    const robotEntries = Object.entries(robots).filter(([, robot]) =>
      robot && typeof robot === "object");
    document.getElementById("user-count").textContent = String(accounts.length);
    document.getElementById("online-user-count").textContent = String(accounts.filter(
      ([, account]) => Object.values(account.webPresence || {}).some(isFresh)).length);
    document.getElementById("superuser-count").textContent = String(accounts.filter(
      ([, account]) => account.superUser === true).length);
    document.getElementById("online-robot-count").textContent = String(robotEntries.filter(
      ([, robot]) => isFresh(robot.state?.lastSeen)).length);
  }

  function renderUsers() {
    usersRoot.replaceChildren();
    const query = userSearch.value.trim().toLocaleLowerCase();
    const filter = userFilter.value;
    const entries = Object.entries(users).filter(([uid, account]) => {
      if (!account || typeof account !== "object") return false;
      const online = Object.values(account.webPresence || {}).some(isFresh);
      const shopAdmin = account.shopAdmin === true;
      const superUser = account.superUser === true;
      if (filter === "online" && !online) return false;
      if (filter === "shop" && !shopAdmin && !superUser) return false;
      if (filter === "super" && !superUser) return false;
      if (filter === "regular" && (shopAdmin || superUser)) return false;
      const linked = linkedRobotIds(uid, account).join(" ");
      return matches(`${userLabel(uid, account)} ${uid} ${linked}`, query);
    }).sort((left, right) =>
      userLabel(left[0], left[1]).localeCompare(userLabel(right[0], right[1])));

    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "super-empty chiko-empty";
      empty.textContent = usersLoadError ? "User list unavailable." : "No users match this search.";
      usersRoot.appendChild(empty);
      showStatus(usersStatus, usersLoadError || "No matching users.", usersLoadError ? "error" : "");
      return;
    }

    for (const [uid, account] of entries) {
      const card = document.createElement("article");
      card.className = "super-card chiko-list-card";
      const heading = document.createElement("div");
      heading.className = "super-card-head";
      const name = document.createElement("h3");
      name.textContent = userLabel(uid, account);
      const online = Object.values(account.webPresence || {}).some(isFresh);
      const badge = document.createElement("span");
      badge.className = "super-badge chiko-badge";
      badge.dataset.state = online ? "online" : "offline";
      badge.textContent = online ? "Online" : "Offline";
      heading.append(name, badge);
      const identity = document.createElement("p");
      identity.textContent = `User ID: ${uid}`;
      const linkedIds = linkedRobotIds(uid, account);
      const links = document.createElement("p");
      links.textContent = linkedIds.length
        ? `Linked robots: ${linkedIds.map((id) =>
          robots[id]?.state?.robotName || id).join(", ")}`
        : "No linked robots";
      const controls = document.createElement("div");
      controls.className = "super-controls";
      for (const [field, label] of [
        ["shopAdmin", "Shop admin"],
        ["superUser", "Super-user"],
      ]) {
        const labelNode = document.createElement("label");
        const checkbox = document.createElement("input");
        checkbox.type = "checkbox";
        checkbox.checked = account[field] === true;
        checkbox.disabled = uid === currentUser.uid;
        checkbox.setAttribute("aria-label", `${label} access for ${userLabel(uid, account)}`);
        checkbox.addEventListener("change", async () => {
          checkbox.disabled = true;
          try {
            await usersRef.child(`${uid}/${field}`).set(checkbox.checked);
            showStatus(usersStatus, `${label} access updated for ${userLabel(uid, account)}.`, "success");
          } catch (error) {
            checkbox.checked = account[field] === true;
            showStatus(usersStatus, `Unable to update access: ${error.message}`, "error");
          } finally {
            checkbox.disabled = uid === currentUser.uid;
          }
        });
        labelNode.append(checkbox, document.createTextNode(label));
        controls.appendChild(labelNode);
      }
      card.append(heading, identity, links, controls);
      usersRoot.appendChild(card);
    }
    showStatus(usersStatus, `Showing ${entries.length} of ${Object.keys(users).length} users.`,
      usersLoadError ? "error" : "");
  }

  function renderRobots() {
    robotsRoot.replaceChildren();
    const query = robotSearch.value.trim().toLocaleLowerCase();
    const filter = robotFilter.value;
    const entries = Object.entries(robots).filter(([robotId, robot]) => {
      if (!robot || typeof robot !== "object") return false;
      const linked = robotAccounts(robotId, robot);
      const online = isFresh(robot.state?.lastSeen);
      if (filter === "online" && !online) return false;
      if (filter === "offline" && online) return false;
      if (filter === "unlinked" && linked.length) return false;
      const owner = robot.ownerUid ? userLabel(robot.ownerUid, users[robot.ownerUid]) : "";
      const accounts = linked.map((uid) => userLabel(uid, users[uid])).join(" ");
      const name = robot.state?.robotName || `Robot ${robotId}`;
      return matches(`${name} ${robotId} ${owner} ${accounts}`, query);
    }).sort((left, right) => {
      const leftName = left[1].state?.robotName || left[0];
      const rightName = right[1].state?.robotName || right[0];
      return leftName.localeCompare(rightName);
    });

    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "super-empty chiko-empty";
      empty.textContent = robotsLoadError ? "Robot list unavailable." : "No robots match this search.";
      robotsRoot.appendChild(empty);
      showStatus(robotsStatus, robotsLoadError || "No matching robots.", robotsLoadError ? "error" : "");
      return;
    }

    for (const [robotId, robot] of entries) {
      const card = document.createElement("article");
      card.className = "super-card chiko-list-card";
      const heading = document.createElement("div");
      heading.className = "super-card-head";
      const name = document.createElement("h3");
      name.textContent = robot.state?.robotName || `Robot ${robotId}`;
      const online = isFresh(robot.state?.lastSeen);
      const badge = document.createElement("span");
      badge.className = "super-badge chiko-badge";
      badge.dataset.state = online ? "online" : "offline";
      badge.textContent = online ? "Online" : "Offline";
      heading.append(name, badge);
      const identity = document.createElement("p");
      identity.textContent = `Robot ID: ${robotId}`;
      const owner = robot.ownerUid ? userLabel(robot.ownerUid, users[robot.ownerUid]) : "Unlinked";
      const accounts = robotAccounts(robotId, robot)
        .map((uid) => userLabel(uid, users[uid]))
        .join(", ") || "None";
      const links = document.createElement("p");
      links.textContent = `Owner: ${owner} · Linked accounts: ${accounts}`;
      card.append(heading, identity, links);
      robotsRoot.appendChild(card);
    }
    showStatus(robotsStatus, `Showing ${entries.length} of ${Object.keys(robots).length} robots.`,
      robotsLoadError ? "error" : "");
  }

  function renderPortal() {
    updateStats();
    renderUsers();
    renderRobots();
  }

  function stopListeners() {
    if (listenersAttached) {
      usersRef.off();
      robotsRef.off();
    }
    clearInterval(freshnessTimer);
    freshnessTimer = null;
    listenersAttached = false;
  }

  [userSearch, userFilter].forEach((control) =>
    control.addEventListener("input", renderUsers));
  userFilter.addEventListener("change", renderUsers);
  robotSearch.addEventListener("input", renderRobots);
  robotFilter.addEventListener("change", renderRobots);

  firebase.auth().onAuthStateChanged(async (user) => {
    const generation = ++authGeneration;
    stopListeners();
    currentUser = user;
    workspace.hidden = true;
    users = {};
    robots = {};
    usersLoadError = "";
    robotsLoadError = "";
    renderPortal();
    if (!user) {
      showStatus(accessStatus, "Sign in through the dashboard, then return here.", "error");
      return;
    }
    try {
      const snapshot = await firebase.database().ref(`users/${user.uid}/superUser`).once("value");
      if (generation !== authGeneration) return;
      if (snapshot.val() !== true) {
        showStatus(accessStatus, "Super-user access is required. Ask an existing super-user for access.", "error");
        return;
      }
    } catch (error) {
      if (generation !== authGeneration) return;
      showStatus(accessStatus, `Unable to verify super-user access: ${error.message}`, "error");
      return;
    }

    showStatus(accessStatus, `Signed in as ${user.email || "super-user"}.`, "success");
    workspace.hidden = false;
    listenersAttached = true;
    usersRef.on("value", (snapshot) => {
      users = snapshot.val() || {};
      usersLoadError = "";
      renderPortal();
    }, (error) => {
      usersLoadError = `Unable to load users: ${error.message}`;
      renderPortal();
    });
    robotsRef.on("value", (snapshot) => {
      robots = snapshot.val() || {};
      robotsLoadError = "";
      renderPortal();
    }, (error) => {
      robotsLoadError = `Unable to load robots: ${error.message}`;
      renderPortal();
    });
    freshnessTimer = setInterval(renderPortal, 15000);
  });
})();
