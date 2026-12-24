(() => {
  const itemsRoot = document.getElementById("store-items");
  const itemsStatus = document.getElementById("items-status");
  const publishItemsRoot = document.getElementById("publish-items");
  const publishStatus = document.getElementById("publish-status");
  let items = [];
  let sources = {faces: [], actions: [], acts: []};
  let publicName = "";
  let hasRobot = false;
  let busy = false;

  async function request(path, values, method) {
    const options = {method: method || (values ? "POST" : "GET")};
    if (values) {
      options.headers = {"Content-Type": "application/x-www-form-urlencoded;charset=UTF-8"};
      options.body = new URLSearchParams(values).toString();
    }
    const response = await fetch(path, options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "The request could not be completed.");
    return result;
  }

  function status(element, message, state) {
    element.textContent = message;
    element.dataset.state = state || "";
  }

  function createButton(label, action, intent, icon) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = intent
      ? "chiko-button chiko-button-primary"
      : "chiko-button chiko-button-secondary";
    button.dataset.action = action;
    if (intent) button.dataset.intent = intent;
    if (icon) {
      const iconElement = document.createElement("span");
      window.ChikoIcons.setUiIcon(iconElement, icon);
      button.appendChild(iconElement);
    }
    const text = document.createElement("span");
    text.textContent = label;
    button.appendChild(text);
    return button;
  }

  function createIconButton(icon, label, action, intent) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "chiko-button";
    button.dataset.action = action;
    if (intent) button.dataset.intent = intent;
    window.ChikoIcons.set(button, icon, label);
    return button;
  }

  function setCategoryBadge(element, type) {
    const labels = {faces: "Face", actions: "Action", acts: "Act"};
    const icon = document.createElement("span");
    window.ChikoIcons.setContentIcon(icon, type);
    element.setAttribute("role", "img");
    element.setAttribute("aria-label", labels[type]);
    element.title = labels[type];
    element.append(icon);
  }

  function renderItems() {
    itemsRoot.replaceChildren();
    const selectedType = document.getElementById("store-filter").value;
    const visible = selectedType === "all" ? items : items.filter((item) => item.type === selectedType);
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "store-empty chiko-empty";
      empty.textContent = items.length ? "No items in this category yet." : "No creations have been published yet.";
      itemsRoot.appendChild(empty);
      return;
    }
    for (const item of visible) {
      const card = document.createElement("article");
      card.className = "store-card chiko-list-card";
      const heading = document.createElement("div");
      heading.className = "store-card-head";
      const title = document.createElement("h3");
      title.textContent = item.name;
      const kind = document.createElement("span");
      kind.className = "store-kind chiko-badge";
      kind.dataset.type = item.type;
      setCategoryBadge(kind, item.type);
      heading.append(title, kind);
      card.appendChild(heading);

      const author = document.createElement("p");
      author.className = "store-card-meta";
      const date = item.createdAt ? new Date(item.createdAt).toLocaleDateString() : "";
      author.textContent = `by @${item.authorHandle}${date ? ` · ${date}` : ""}`;
      card.appendChild(author);
      const summary = document.createElement("p");
      summary.textContent = item.summary || "Shared creation";
      card.appendChild(summary);

      const controls = document.createElement("div");
      controls.className = "store-card-actions";
      const vote = createButton(String(item.votes), "vote", null, "thumbsUp");
      vote.setAttribute("aria-pressed", String(item.voted));
      vote.setAttribute("aria-label", `${item.voted ? "Remove your thumbs-up" : "Give a thumbs-up"}; ${item.votes} total`);
      vote.disabled = busy || item.owned;
      if (item.owned) vote.title = "Authors cannot rate their own listings.";
      vote.addEventListener("click", async () => {
        await runItemAction(vote, async () => {
          await request("/api/store/vote", {
            type: item.type, id: item.id, vote: item.voted ? "0" : "1",
          });
        });
      });
      controls.appendChild(vote);

      const importButton = createButton("Import to robot", "import", "positive", "load");
      importButton.disabled = busy || !hasRobot;
      importButton.title = hasRobot ? "" : "Select or link a robot to import this item.";
      importButton.addEventListener("click", async () => {
        await runItemAction(importButton, async () => {
          const result = await request("/api/store/import", {type: item.type, id: item.id});
          const copied = [
            ...(result.importedFaceSlots || []).map((slot) => `Face slot ${slot + 1}`),
            ...(result.importedActionNames || []),
            result.importedActName,
          ].filter(Boolean);
          return `Imported ${copied.length ? copied.join(", ") : item.name}` +
            (result.faceSyncPending ? ". Face sync is queued." : ".");
        });
      });
      controls.appendChild(importButton);
      if (item.owned) {
        const remove = createButton("Remove listing", "delete", null, "delete");
        remove.addEventListener("click", async () => {
          if (!window.confirm(`Remove "${item.name}" from the public store?`)) return;
          await runItemAction(remove, async () => {
            await request("/api/store/unpublish", {type: item.type, id: item.id});
          });
        });
        controls.appendChild(remove);
      }
      card.appendChild(controls);
      itemsRoot.appendChild(card);
    }
  }

  async function runItemAction(button, action) {
    if (busy) return;
    busy = true;
    button.disabled = true;
    renderSources();
    try {
      const message = await action();
      await loadItems();
      if (message) status(itemsStatus, message, "success");
    } catch (error) {
      status(itemsStatus, error.message || "The store request failed.", "error");
    } finally {
      busy = false;
      renderItems();
      renderSources();
    }
  }

  async function loadItems() {
    const result = await request("/api/store/items");
    items = result.items;
    renderItems();
    status(itemsStatus, `${items.length} shared item${items.length === 1 ? "" : "s"}.`);
  }

  function renderSources() {
    publishItemsRoot.replaceChildren();
    const entries = ["faces", "actions", "acts"].flatMap((type) =>
      (sources[type] || []).map((entry) => ({...entry, type})));
    if (!hasRobot || !entries.length) {
      const empty = document.createElement("div");
      empty.className = "store-empty chiko-empty";
      empty.textContent = hasRobot
        ? "No Faces, Actions, or Acts created or modified by you are available to publish."
        : "Select a robot to see its publishable library items.";
      publishItemsRoot.appendChild(empty);
      return;
    }
    for (const entry of entries) {
      const card = document.createElement("article");
      card.className = "store-card store-library-card chiko-list-card";
      card.dataset.type = entry.type;
      const title = document.createElement("h3");
      title.textContent = entry.name;
      const source = document.createElement("span");
      source.className = "store-card-meta";
      source.textContent = entry.modified ? "Modified by you" : "Created by you";
      const details = document.createElement("div");
      details.className = "store-library-details";
      details.append(title, source);
      const kind = document.createElement("span");
      kind.className = "store-kind chiko-badge";
      kind.dataset.type = entry.type;
      setCategoryBadge(kind, entry.type);
      const publishButton = createIconButton(
        "publish", `Publish ${entry.type.slice(0, -1)} ${entry.name} to everyone`, "publish", "positive");
      publishButton.disabled = busy || !publicName;
      publishButton.title = publicName ? "" : "Save a screen name in your profile before publishing.";
      publishButton.addEventListener("click", async () => {
        if (busy) return;
        busy = true;
        renderSources();
        try {
          if (!publicName) throw new Error("Save a screen name in your profile before publishing.");
          const result = await request("/api/store/publish", {
            type: entry.type, slot: entry.slot,
          });
          status(publishStatus, `"${result.name}" is now published as ${publicName}.`, "success");
          await loadItems();
        } catch (error) {
          status(publishStatus, error.message || "Unable to publish this item.", "error");
        } finally {
          busy = false;
          renderSources();
        }
      });
      card.append(details, kind, publishButton);
      publishItemsRoot.appendChild(card);
    }
  }

  async function loadSources() {
    try {
      sources = await request("/api/store/sources");
      hasRobot = true;
    } catch (error) {
      hasRobot = false;
      sources = {faces: [], actions: [], acts: []};
      status(publishStatus, error.message, "error");
    }
    renderSources();
  }

  document.getElementById("store-filter").addEventListener("change", renderItems);

  async function initialize() {
    try {
      const profile = await request("/api/store/profile");
      publicName = typeof profile.screenName === "string" ? profile.screenName.trim() : "";
      if (!publicName) {
        status(publishStatus, "Save a screen name in your profile before publishing.", "error");
      }
    } catch (error) {
      status(publishStatus, error.message || "Unable to load your profile.", "error");
    }
    try {
      await loadItems();
    } catch (error) {
      status(itemsStatus, error.message || "Unable to load the public store.", "error");
    }
    await loadSources();
  }

  initialize();
})();
