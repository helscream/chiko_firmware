(function () {
  const form = document.querySelector("#avatar-form");
  const preview = document.querySelector("#avatar-preview");
  const status = document.querySelector("#avatar-status");
  const selects = [...form.querySelectorAll("select")];
  let user = null;
  let screenName = "";
  let avatar = window.ChikoAvatar.normalize();

  if (!window.firebase || !firebase.apps || firebase.apps.length === 0) {
    status.textContent = "The cloud service could not start. Please try again later.";
    status.dataset.state = "error";
    return;
  }

  function selectedAvatar() {
    return Object.fromEntries(selects.map((select) => [select.name, select.value]));
  }

  function errorMessage(error) {
    return error.code === "PERMISSION_DENIED"
      ? "Firebase denied profile access. Deploy the updated database rules from WebServer, then retry."
      : error.message || "Please try again.";
  }

  function renderPreview() {
    avatar = window.ChikoAvatar.normalize(selectedAvatar());
    window.ChikoAvatar.render(preview, avatar);
  }

  firebase.auth().onAuthStateChanged(async (signedInUser) => {
    if (!signedInUser) return;
    user = signedInUser;
    try {
      const snapshot = await firebase.database().ref(`users/${user.uid}/profile`).once("value");
      const profile = snapshot.val() || {};
      screenName = typeof profile.screenName === "string" && profile.screenName
        ? profile.screenName
        : user.displayName || (user.email ? user.email.split("@")[0] : "Chiko user");
      avatar = window.ChikoAvatar.normalize(profile.avatar);
      selects.forEach((select) => {
        select.value = avatar[select.name];
      });
      renderPreview();
    } catch (error) {
      screenName = user.displayName || (user.email ? user.email.split("@")[0] : "Chiko user");
      selects.forEach((select) => {
        select.value = avatar[select.name];
      });
      renderPreview();
      status.textContent = `Unable to load your profile: ${errorMessage(error)}`;
      status.dataset.state = "error";
    }
  });

  selects.forEach((select) => select.addEventListener("change", renderPreview));
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (!user) {
      status.textContent = "Sign in before saving an avatar.";
      status.dataset.state = "error";
      return;
    }
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    try {
      const profileRef = firebase.database().ref(`users/${user.uid}/profile`);
      const profile = {screenName, avatar: window.ChikoAvatar.normalize(selectedAvatar())};
      await profileRef.set(profile);
      avatar = profile.avatar;
      window.dispatchEvent(new CustomEvent("chiko:user-profile", {detail: profile}));
      status.textContent = "Avatar saved.";
      status.dataset.state = "success";
    } catch (error) {
      status.textContent = `Unable to save your avatar: ${errorMessage(error)}`;
      status.dataset.state = "error";
    } finally {
      button.disabled = false;
    }
  });
})();
