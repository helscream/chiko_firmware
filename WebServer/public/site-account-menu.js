(() => {
  const actions = document.getElementById("chiko-account-actions");
  const menuButton = document.getElementById("chiko-user-menu-button");
  const menu = document.getElementById("chiko-user-menu");
  const accountName = document.getElementById("chiko-user-menu-name");
  const avatar = document.getElementById("chiko-user-avatar");
  const status = document.getElementById("chiko-portal-status");
  const shopAdminLink = document.getElementById("chiko-shop-admin-link");
  const superUserLink = document.getElementById("chiko-superuser-link");
  const signOutButton = document.getElementById("chiko-sign-out");
  const auth = firebase.auth();
  let authGeneration = 0;

  function setMenuOpen(open) {
    menu.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
  }

  menuButton.addEventListener("click", () => setMenuOpen(menu.hidden));
  document.addEventListener("click", (event) => {
    if (!actions.contains(event.target)) setMenuOpen(false);
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !menu.hidden) {
      setMenuOpen(false);
      menuButton.focus();
    }
  });

  signOutButton.addEventListener("click", async () => {
    signOutButton.disabled = true;
    status.textContent = "";
    try {
      await auth.signOut();
    } catch (error) {
      status.textContent = `Unable to sign out: ${error.message || "Please try again."}`;
    } finally {
      signOutButton.disabled = false;
    }
  });

  if (typeof window !== "undefined" && window.ChikoLayout) {
    const strip = document.querySelector(".chiko-dashboard-strip");
    if (strip) {
      window.ChikoLayout.bind(strip, {
        accountHeading: document.querySelector(".chiko-account-heading"),
      });
    }
  }

  if (typeof window !== "undefined" && window.ChikoStatus) {
    const strip = document.querySelector(".chiko-dashboard-strip");
    const message = document.getElementById("chiko-status-message");
    if (strip && message) {
      const statusNodes = Array.from(document.querySelectorAll("main [role=status]"));
      const portalStatus = document.getElementById("chiko-portal-status");
      if (portalStatus) statusNodes.push(portalStatus);
      window.ChikoStatus.observe(strip, message, statusNodes);
    }
  }

  auth.onAuthStateChanged(async (user) => {
    const generation = ++authGeneration;
    setMenuOpen(false);
    actions.hidden = !user;
    document.body.classList.toggle("chiko-user-signed-in", Boolean(user));
    shopAdminLink.hidden = true;
    superUserLink.hidden = true;
    status.textContent = "";
    if (!user) {
      accountName.textContent = "";
      avatar.replaceChildren();
      setMenuOpen(false);
      return;
    }

    accountName.textContent = user.displayName || user.email || "Account";
    try {
      const [accountResult, tokenResult] = await Promise.all([
        firebase.database().ref(`users/${user.uid}`).once("value")
          .then((snapshot) => ({account: snapshot.val() || {}}), (error) => ({error})),
        user.getIdTokenResult()
          .then((token) => ({claims: token.claims || {}}), (error) => ({error})),
      ]);
      if (generation !== authGeneration) return;
      const account = accountResult.account || {};
      const profile = account.profile || {};
      accountName.textContent = profile.screenName || user.displayName || user.email || "Account";
      menuButton.setAttribute("aria-label", `User menu for ${accountName.textContent}`);
      menuButton.title = `User menu for ${accountName.textContent}`;
      if (typeof window !== "undefined" && window.ChikoAvatar)
        window.ChikoAvatar.render(avatar, profile.avatar);
      const isSuperUser = account.superUser === true;
      superUserLink.hidden = !isSuperUser;
      shopAdminLink.hidden = !isSuperUser &&
        account.shopAdmin !== true && tokenResult.claims?.shopAdmin !== true;
      const error = accountResult.error || tokenResult.error;
      if (error) {
        status.textContent =
          `Unable to verify portal access: ${error.message || "Please try again."}`;
      }
    } catch (error) {
      if (generation !== authGeneration) return;
      status.textContent =
        `Unable to verify portal access: ${error.message || "Please try again."}`;
    }
  });
})();
