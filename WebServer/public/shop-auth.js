(() => {
  const form = document.getElementById("shop-auth-form");
  const signedInPanel = document.getElementById("shop-signed-in");
  const accountName = document.getElementById("shop-account-name");
  const accountStatus = document.getElementById("shop-auth-status");
  const password = form.elements.password;
  const confirmation = form.elements.confirmPassword;
  const confirmationLabel = document.getElementById("shop-confirm-label");
  const submit = document.getElementById("shop-auth-submit");
  const toggle = document.getElementById("shop-auth-toggle");
  const signOut = document.getElementById("shop-sign-out");
  let creatingAccount = false;

  toggle.addEventListener("click", () => {
    creatingAccount = !creatingAccount;
    confirmationLabel.hidden = !creatingAccount;
    confirmation.required = creatingAccount;
    confirmation.value = "";
    password.autocomplete = creatingAccount ? "new-password" : "current-password";
    password.minLength = creatingAccount ? 6 : 0;
    submit.textContent = creatingAccount ? "Create account" : "Sign in";
    toggle.textContent = creatingAccount
      ? "Already have an account? Sign in"
      : "Create an account";
    accountStatus.textContent = "";
    accountStatus.dataset.state = "";
  });

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (creatingAccount && password.value !== confirmation.value) {
      accountStatus.textContent = "Passwords do not match.";
      accountStatus.dataset.state = "error";
      return;
    }
    const buttons = Array.from(form.querySelectorAll("button"));
    buttons.forEach((button) => { button.disabled = true; });
    accountStatus.textContent = creatingAccount ? "Creating account…" : "Signing in…";
    accountStatus.dataset.state = "";
    try {
      const email = form.elements.email.value.trim();
      if (creatingAccount) {
        await firebase.auth().createUserWithEmailAndPassword(email, password.value);
      } else {
        await firebase.auth().signInWithEmailAndPassword(email, password.value);
      }
    } catch (error) {
      accountStatus.textContent = error.message || "Unable to sign in. Please try again.";
      accountStatus.dataset.state = "error";
    } finally {
      buttons.forEach((button) => { button.disabled = false; });
    }
  });

  signOut.addEventListener("click", async () => {
    signOut.disabled = true;
    try {
      await firebase.auth().signOut();
    } catch (error) {
      accountStatus.textContent = error.message || "Unable to sign out. Please try again.";
      accountStatus.dataset.state = "error";
    } finally {
      signOut.disabled = false;
    }
  });

  firebase.auth().onAuthStateChanged((user) => {
    form.hidden = Boolean(user);
    signedInPanel.hidden = !user;
    accountName.textContent = user ? `Signed in as ${user.email || "your account"}.` : "";
    if (!user) {
      accountStatus.textContent = "Sign in or create an account to place an order.";
      accountStatus.dataset.state = "";
    } else {
      accountStatus.textContent = "";
      accountStatus.dataset.state = "";
    }
  });
})();
