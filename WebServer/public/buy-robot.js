(() => {
  const productsRoot = document.getElementById("shop-products");
  const productsStatus = document.getElementById("shop-products-status");
  const orderPanel = document.getElementById("order-panel");
  const orderForm = document.getElementById("shop-order-form");
  const orderStatus = document.getElementById("shop-order-status");
  const selectedProductLabel = document.getElementById("selected-product");
  const shopAccount = document.getElementById("shop-account");
  const shopAuthForm = document.getElementById("shop-auth-form");
  const shopAuthStatus = document.getElementById("shop-auth-status");
  const shopAdminLink = document.getElementById("shop-admin-link");
  const productsRef = firebase.database().ref("robotShop/products");
  let products = {};
  let selectedProductId = "";
  let currentUser = null;
  let submitting = false;
  let authGeneration = 0;

  function showOrderForm(product) {
    selectedProductLabel.textContent =
      `${product.name} · ${formatPrice(product)} each`;
    orderForm.elements.quantity.max = String(Math.min(10, product.stock));
    orderForm.elements.quantity.value = "1";
    orderPanel.hidden = false;
    orderStatus.textContent = "";
    orderPanel.scrollIntoView({behavior: "smooth", block: "start"});
    orderForm.elements.customerName.focus();
  }

  function formatPrice(product) {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: product.currency,
    }).format(product.priceCents / 100);
  }

  function renderProducts() {
    productsRoot.replaceChildren();
    productsStatus.dataset.state = "";
    const available = Object.entries(products).filter(([, product]) =>
      product && product.active === true);
    productsStatus.textContent = `${available.length} robot${available.length === 1 ? "" : "s"} listed.`;
    if (!available.length) {
      const empty = document.createElement("p");
      empty.className = "shop-empty";
      empty.textContent = "No robots are listed right now. Please check back soon.";
      productsRoot.appendChild(empty);
      orderPanel.hidden = true;
      return;
    }
    for (const [id, product] of available) {
      const card = document.createElement("article");
      card.className = "shop-card";
      const title = document.createElement("h2");
      title.textContent = product.name;
      const summary = document.createElement("p");
      summary.textContent = product.summary;
      const description = document.createElement("p");
      description.textContent = product.description;
      const price = document.createElement("p");
      price.className = "shop-price";
      price.textContent = formatPrice(product);
      const stock = document.createElement("p");
      stock.className = "shop-stock";
      stock.dataset.stock = product.stock > 0 ? "in" : "out";
      stock.textContent = product.stock > 0
        ? `${product.stock} in stock`
        : "Currently out of stock";
      const button = document.createElement("button");
      button.type = "button";
      button.className = "shop-button";
      button.textContent = "Request this robot";
      button.disabled = product.stock < 1;
      button.addEventListener("click", () => {
        selectedProductId = id;
        if (!currentUser) {
          shopAuthStatus.textContent =
            "Sign in or create an account to request this robot.";
          shopAuthStatus.dataset.state = "error";
          shopAccount.scrollIntoView({behavior: "smooth", block: "center"});
          shopAuthForm.elements.email.focus();
          return;
        }
        showOrderForm(product);
      });
      card.append(title, summary, description, price, stock, button);
      productsRoot.appendChild(card);
    }
  }

  orderForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    const product = products[selectedProductId];
    if (!currentUser || !product || product.active !== true || product.stock < 1) {
      orderStatus.dataset.state = "error";
      orderStatus.textContent = "This robot is no longer available. Refresh the catalog and try again.";
      return;
    }
    const quantity = Number(orderForm.elements.quantity.value);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 10 ||
        quantity > product.stock) {
      orderStatus.dataset.state = "error";
      orderStatus.textContent = "Choose a quantity within the available stock.";
      return;
    }
    submitting = true;
    orderForm.querySelector("button[type=submit]").disabled = true;
    orderStatus.dataset.state = "";
    orderStatus.textContent = "Sending your order request…";
    try {
      const orderRef = firebase.database()
        .ref(`robotShop/orders/${currentUser.uid}`).push();
      await orderRef.set({
        customerName: orderForm.elements.customerName.value.trim(),
        customerEmail: orderForm.elements.customerEmail.value.trim(),
        shippingAddress: orderForm.elements.shippingAddress.value.trim(),
        productId: selectedProductId,
        productName: product.name,
        currency: product.currency,
        quantity,
        unitPriceCents: product.priceCents,
        totalCents: product.priceCents * quantity,
        status: "new",
        paymentStatus: "unpaid",
        createdAt: firebase.database.ServerValue.TIMESTAMP,
      });
      orderStatus.dataset.state = "success";
      orderStatus.textContent =
        "Request received. The owner will confirm stock and contact you about payment.";
      orderForm.reset();
    } catch (error) {
      orderStatus.dataset.state = "error";
      orderStatus.textContent = error.message ||
        "We could not send your request. Check your connection and try again.";
    } finally {
      submitting = false;
      orderForm.querySelector("button[type=submit]").disabled = false;
    }
  });

  firebase.auth().onAuthStateChanged((user) => {
    const generation = ++authGeneration;
    currentUser = user;
    shopAdminLink.hidden = true;
    if (!user) {
      orderPanel.hidden = true;
      orderForm.reset();
      orderForm.elements.customerEmail.value = "";
      orderForm.elements.customerName.value = "";
      orderForm.elements.shippingAddress.value = "";
      selectedProductId = "";
      return;
    }
    orderForm.elements.customerEmail.value = user.email || "";
    user.getIdTokenResult(true).then((token) => {
      if (generation === authGeneration)
        shopAdminLink.hidden = token.claims.shopAdmin !== true;
    }).catch((error) => {
      if (generation !== authGeneration) return;
      shopAuthStatus.textContent = `Unable to verify shop owner access: ${error.message}`;
      shopAuthStatus.dataset.state = "error";
    });
    firebase.database().ref(`users/${user.uid}/profile/screenName`).once("value")
      .then((snapshot) => {
        if (generation === authGeneration && snapshot.val() &&
            !orderForm.elements.customerName.value)
          orderForm.elements.customerName.value = snapshot.val();
      })
      .catch((error) => {
        if (generation !== authGeneration) return;
        shopAuthStatus.dataset.state = "error";
        shopAuthStatus.textContent = `Unable to load your profile: ${error.message}`;
      });
  });

  productsRef.on("value", (snapshot) => {
    products = snapshot.val() || {};
    renderProducts();
  }, (error) => {
    productsStatus.dataset.state = "error";
    productsStatus.textContent = `Unable to load the catalog: ${error.message}`;
  });
})();
