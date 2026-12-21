(() => {
  const accessStatus = document.getElementById("admin-access-status");
  const adminIntro = document.getElementById("admin-intro");
  const workspace = document.getElementById("admin-workspace");
  const productForm = document.getElementById("product-form");
  const productStatus = document.getElementById("product-status");
  const productsRoot = document.getElementById("admin-products");
  const ordersRoot = document.getElementById("admin-orders");
  const ordersStatus = document.getElementById("orders-status");
  const productRef = firebase.database().ref("robotShop/products");
  const ordersRef = firebase.database().ref("robotShop/orders");
  let products = {};
  let orders = [];
  let orderFilter = "all";
  let currentUser = null;
  let isAdmin = false;
  let saveBusy = false;
  let listenersAttached = false;
  let authGeneration = 0;

  function stopListeners() {
    if (!listenersAttached) return;
    productRef.off();
    ordersRef.off();
    listenersAttached = false;
  }

  function showStatus(element, message, state) {
    element.textContent = message;
    element.dataset.state = state || "";
  }

  function priceToCents(value) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.round(parsed * 100) : NaN;
  }

  function formatPrice(product) {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: product.currency,
    }).format(product.priceCents / 100);
  }

  function resetProductForm() {
    productForm.reset();
    productForm.elements.productId.value = "";
    productForm.elements.currency.value = "EUR";
    productForm.elements.stock.value = "1";
    productForm.elements.active.checked = true;
    document.getElementById("product-form-heading").textContent = "Add a robot";
    productForm.querySelector("button[type=submit]").textContent = "Save product";
    document.getElementById("cancel-product-edit").hidden = true;
  }

  function editProduct(id) {
    const product = products[id];
    if (!product) return;
    productForm.elements.productId.value = id;
    productForm.elements.name.value = product.name;
    productForm.elements.summary.value = product.summary;
    productForm.elements.description.value = product.description;
    productForm.elements.price.value = (product.priceCents / 100).toFixed(2);
    productForm.elements.currency.value = product.currency;
    productForm.elements.stock.value = product.stock;
    productForm.elements.active.checked = product.active;
    document.getElementById("product-form-heading").textContent = "Edit robot";
    productForm.querySelector("button[type=submit]").textContent = "Save changes";
    document.getElementById("cancel-product-edit").hidden = false;
    productForm.elements.name.focus();
  }

  function renderProducts() {
    productsRoot.replaceChildren();
    const entries = Object.entries(products);
    if (!entries.length) {
      const empty = document.createElement("div");
      empty.className = "admin-empty";
      empty.textContent = "No products yet. Add the first robot using the form.";
      productsRoot.appendChild(empty);
      return;
    }
    for (const [id, product] of entries) {
      const row = document.createElement("article");
      row.className = "admin-row";
      const heading = document.createElement("div");
      heading.className = "admin-row-head";
      const title = document.createElement("h3");
      title.textContent = product.name;
      const visibility = document.createElement("span");
      visibility.textContent = product.active ? "Published" : "Hidden";
      heading.append(title, visibility);
      const summary = document.createElement("p");
      summary.textContent = product.summary;
      const details = document.createElement("p");
      details.textContent =
        `${formatPrice(product)} · ${product.stock} in stock`;
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "admin-action";
      edit.textContent = "Edit product";
      edit.addEventListener("click", () => editProduct(id));
      row.append(heading, summary, details, edit);
      productsRoot.appendChild(row);
    }
  }

  function renderOrders() {
    ordersRoot.replaceChildren();
    const visible = orders.filter((order) =>
      orderFilter === "all" || order.status === orderFilter);
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "admin-empty";
      empty.textContent = orders.length
        ? "No orders match this filter."
        : "No order requests yet.";
      ordersRoot.appendChild(empty);
      return;
    }
    for (const order of visible) {
      const row = document.createElement("article");
      row.className = "admin-row";
      const heading = document.createElement("div");
      heading.className = "admin-row-head";
      const title = document.createElement("h3");
      title.textContent = `${order.productName} × ${order.quantity}`;
      const status = document.createElement("span");
      status.textContent = `${order.status} · ${order.paymentStatus}`;
      heading.append(title, status);
      const date = Number(order.createdAt)
        ? new Date(Number(order.createdAt)).toLocaleString()
        : "Date unavailable";
      const details = document.createElement("p");
      details.textContent =
        `${formatPrice({priceCents: order.totalCents, currency: order.currency})} · ${date}`;
      const contact = document.createElement("p");
      contact.textContent = `${order.customerName} · ${order.customerEmail}`;
      const address = document.createElement("p");
      address.textContent = order.shippingAddress;
      const controls = document.createElement("div");
      controls.className = "admin-row-actions";
      const statusSelect = document.createElement("select");
      statusSelect.className = "order-status-select";
      statusSelect.setAttribute("aria-label", `Fulfilment status for ${order.productName}`);
      for (const value of ["new", "processing", "shipped", "cancelled"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = value;
        statusSelect.appendChild(option);
      }
      statusSelect.value = order.status;
      statusSelect.addEventListener("change", async () => {
        statusSelect.disabled = true;
        try {
          await ordersRef.child(`${order.userId}/${order.id}/status`).set(statusSelect.value);
          showStatus(ordersStatus, "Order status updated.", "success");
        } catch (error) {
          showStatus(ordersStatus, `Unable to update this order: ${error.message}`, "error");
          statusSelect.value = order.status;
        } finally {
          statusSelect.disabled = false;
        }
      });
      const paymentSelect = document.createElement("select");
      paymentSelect.className = "order-status-select";
      paymentSelect.setAttribute("aria-label", `Payment status for ${order.productName}`);
      for (const value of ["unpaid", "paid", "refunded"]) {
        const option = document.createElement("option");
        option.value = value;
        option.textContent = `Payment: ${value}`;
        paymentSelect.appendChild(option);
      }
      paymentSelect.value = order.paymentStatus;
      paymentSelect.addEventListener("change", async () => {
        paymentSelect.disabled = true;
        try {
          await ordersRef.child(`${order.userId}/${order.id}/paymentStatus`).set(paymentSelect.value);
          showStatus(ordersStatus, "Payment status updated.", "success");
        } catch (error) {
          showStatus(ordersStatus, `Unable to update payment status: ${error.message}`, "error");
          paymentSelect.value = order.paymentStatus;
        } finally {
          paymentSelect.disabled = false;
        }
      });
      controls.append(statusSelect, paymentSelect);
      row.append(heading, details, contact, address, controls);
      ordersRoot.appendChild(row);
    }
  }

  productForm.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (saveBusy || !isAdmin) return;
    const productId = productForm.elements.productId.value;
    const priceCents = priceToCents(productForm.elements.price.value);
    const stock = Number(productForm.elements.stock.value);
    if (!Number.isInteger(priceCents) || priceCents < 1 ||
        !Number.isInteger(stock) || stock < 0 || stock > 9999) {
      showStatus(productStatus, "Enter a valid price and whole-number inventory quantity.", "error");
      return;
    }
    saveBusy = true;
    const submit = productForm.querySelector("button[type=submit]");
    submit.disabled = true;
    showStatus(productStatus, "Saving product…");
    const previous = productId ? products[productId] : null;
    const record = {
      name: productForm.elements.name.value.trim(),
      summary: productForm.elements.summary.value.trim(),
      description: productForm.elements.description.value.trim(),
      priceCents,
      currency: productForm.elements.currency.value,
      stock,
      active: productForm.elements.active.checked,
      createdAt: previous ? previous.createdAt : firebase.database.ServerValue.TIMESTAMP,
      updatedAt: firebase.database.ServerValue.TIMESTAMP,
    };
    try {
      const ref = productId ? productRef.child(productId) : productRef.push();
      await ref.set(record);
      showStatus(productStatus, "Product saved.", "success");
      resetProductForm();
    } catch (error) {
      showStatus(productStatus, `Unable to save product: ${error.message}`, "error");
    } finally {
      saveBusy = false;
      submit.disabled = false;
    }
  });

  document.getElementById("cancel-product-edit")
    .addEventListener("click", resetProductForm);

  document.querySelectorAll("[data-order-filter]").forEach((button) => {
    button.addEventListener("click", () => {
      orderFilter = button.dataset.orderFilter;
      document.querySelectorAll("[data-order-filter]").forEach((item) =>
        item.setAttribute("aria-pressed", String(item === button)));
      renderOrders();
    });
  });

  firebase.auth().onAuthStateChanged(async (user) => {
    const generation = ++authGeneration;
    stopListeners();
    adminIntro.hidden = true;
    workspace.hidden = true;
    products = {};
    orders = [];
    isAdmin = false;
    renderProducts();
    renderOrders();
    currentUser = user;
    if (!user) {
      isAdmin = false;
      showStatus(accessStatus, "Sign in with the shop owner account to continue.", "error");
      return;
    }
    try {
      const token = await user.getIdTokenResult(true);
      if (generation !== authGeneration) return;
      isAdmin = token.claims.shopAdmin === true;
    } catch (error) {
      if (generation !== authGeneration) return;
      showStatus(accessStatus, `Unable to verify shop access: ${error.message}`, "error");
      return;
    }
    if (!isAdmin) {
      showStatus(accessStatus,
        "Owner access is required. Assign the shopAdmin custom claim to the owner account.", "error");
      return;
    }
    showStatus(accessStatus, `Signed in as ${currentUser.email || "shop owner"}.`, "success");
    adminIntro.hidden = false;
    workspace.hidden = false;
    listenersAttached = true;
    productRef.on("value", (snapshot) => {
      products = snapshot.val() || {};
      renderProducts();
      renderOrders();
    }, (error) => {
      showStatus(productStatus, `Unable to load products: ${error.message}`, "error");
    });
    ordersRef.on("value", (snapshot) => {
      const data = snapshot.val() || {};
      orders = Object.entries(data).flatMap(([userId, userOrders]) =>
        Object.entries(userOrders || {}).map(([id, order]) => ({...order, userId, id})))
        .sort((left, right) => Number(right.createdAt) - Number(left.createdAt));
      ordersStatus.textContent = `${orders.length} order${orders.length === 1 ? "" : "s"} received.`;
      renderOrders();
    }, (error) => {
      showStatus(ordersStatus, `Unable to load orders: ${error.message}`, "error");
    });
  });
})();
