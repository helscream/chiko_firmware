(() => {
  const accessStatus = document.getElementById("admin-access-status");
  const workspace = document.getElementById("admin-workspace");
  const productForm = document.getElementById("product-form");
  const productStatus = document.getElementById("product-status");
  const productImageSelect = document.getElementById("product-image-select");
  const productVideoSelect = document.getElementById("product-video-select");
  const productImagePreview = document.getElementById("product-image-preview");
  const productVideoPreview = document.getElementById("product-video-preview");
  const productMediaStatus = document.getElementById("product-media-status");
  const refreshProductMediaButton = document.getElementById("refresh-product-media");
  const productsRoot = document.getElementById("admin-products");
  const ordersRoot = document.getElementById("admin-orders");
  const ordersStatus = document.getElementById("orders-status");
  const inventorySearch = document.getElementById("inventory-search");
  const inventoryFilter = document.getElementById("inventory-filter");
  const inventorySummary = document.getElementById("inventory-summary");
  const superAdminNavLink = document.getElementById("super-admin-nav-link");
  const storeCatalogEnabled = document.getElementById("store-catalog-enabled");
  const storeMaintenanceMode = document.getElementById("store-maintenance-mode");
  const storeSettingsStatus = document.getElementById("store-settings-status");
  const storeStatusBadge = document.getElementById("store-status-badge");
  const inventoryProductCount = document.getElementById("inventory-product-count");
  const inventoryPublishedCount = document.getElementById("inventory-published-count");
  const inventoryLowCount = document.getElementById("inventory-low-count");
  const inventoryOutCount = document.getElementById("inventory-out-count");
  const productRef = firebase.database().ref("robotShop/products");
  const ordersRef = firebase.database().ref("robotShop/orders");
  const storeSettingsRef = firebase.database().ref("robotShop/storeSettings");
  const defaultStoreSettings = {catalogEnabled: true, maintenanceMode: false};
  let products = {};
  let orders = [];
  let storeSettings = {...defaultStoreSettings};
  let orderFilter = "all";
  let currentUser = null;
  let isAdmin = false;
  let isSuperUser = false;
  let saveBusy = false;
  let listenersAttached = false;
  let storeSettingsLoaded = false;
  let storeSettingsWriteBusy = false;
  let authGeneration = 0;
  const inventoryBusy = new Set();

  function stopListeners() {
    if (listenersAttached) {
      productRef.off();
      ordersRef.off();
      storeSettingsRef.off();
    }
    listenersAttached = false;
  }

  function showStatus(element, message, state) {
    element.textContent = message;
    element.dataset.state = state || "";
  }

  function populateProductMedia(select, items, placeholder) {
    const selectedUrl = select.value;
    const placeholderOption = document.createElement("option");
    placeholderOption.value = "";
    placeholderOption.textContent = placeholder;
    select.replaceChildren(placeholderOption);
    for (const item of items) {
      const option = document.createElement("option");
      option.value = item.url;
      option.textContent = item.name;
      select.appendChild(option);
    }
    if (selectedUrl && !items.some((item) => item.url === selectedUrl)) {
      const option = document.createElement("option");
      option.value = selectedUrl;
      option.textContent = "Current media (not in folder)";
      select.appendChild(option);
    }
    select.value = selectedUrl || "";
  }

  function selectProductMedia(select, url, label) {
    if (typeof url === "string" && url.startsWith("/assets/products/") &&
        !Array.from(select.children).some((option) => option.value === url)) {
      const option = document.createElement("option");
      option.value = url;
      option.textContent = label;
      select.appendChild(option);
    }
    select.value = url || "";
  }

  function renderProductMediaPreviews() {
    const imageUrl = productImageSelect.value.startsWith("/assets/products/")
      ? productImageSelect.value : "";
    const videoUrl = productVideoSelect.value.startsWith("/assets/products/")
      ? productVideoSelect.value : "";
    productImagePreview.src = imageUrl || "about:blank";
    productImagePreview.hidden = !imageUrl;
    productVideoPreview.src = videoUrl || "about:blank";
    productVideoPreview.hidden = !videoUrl;
  }

  async function loadProductMedia(generation) {
    refreshProductMediaButton.disabled = true;
    showStatus(productMediaStatus, "Loading product media…");
    try {
      const response = await fetch("/assets/products/media-index.json", {cache: "no-cache"});
      if (!response.ok) throw new Error(`Media list request failed (${response.status}).`);
      const media = await response.json();
      if (generation !== authGeneration) return;
      const validList = (items) => Array.isArray(items) && items.every((item) =>
        item && typeof item.name === "string" && item.name.length > 0 &&
        typeof item.url === "string" &&
        item.url.startsWith("/assets/products/"));
      if (!media || !validList(media.images) || !validList(media.videos)) {
        throw new Error("The product media list has an invalid format.");
      }
      populateProductMedia(productImageSelect, media.images, "No image selected");
      populateProductMedia(productVideoSelect, media.videos, "No video selected");
      productImageSelect.disabled = false;
      productVideoSelect.disabled = false;
      const imageCount = media.images.length;
      const videoCount = media.videos.length;
      productMediaStatus.textContent = imageCount || videoCount
        ? `${imageCount} image${imageCount === 1 ? "" : "s"} and ${videoCount} video${videoCount === 1 ? "" : "s"} available.`
        : "No product media found. Add files to WebServer/public/assets/products and regenerate the media list.";
      productMediaStatus.dataset.state = "";
      renderProductMediaPreviews();
    } catch (error) {
      if (generation !== authGeneration) return;
      productImageSelect.disabled = true;
      productVideoSelect.disabled = true;
      showStatus(productMediaStatus, `Unable to load product media: ${error.message}`, "error");
    } finally {
      if (generation === authGeneration) refreshProductMediaButton.disabled = false;
    }
  }

  function renderStoreSettings() {
    storeCatalogEnabled.checked = storeSettings.catalogEnabled;
    storeMaintenanceMode.checked = storeSettings.maintenanceMode;
    storeCatalogEnabled.disabled = !storeSettingsLoaded || storeSettingsWriteBusy;
    storeMaintenanceMode.disabled = !storeSettingsLoaded || storeSettingsWriteBusy;
    if (storeSettings.maintenanceMode) {
      storeStatusBadge.textContent = "Maintenance mode";
      storeStatusBadge.dataset.state = "low";
    } else if (!storeSettings.catalogEnabled) {
      storeStatusBadge.textContent = "Catalog hidden";
      storeStatusBadge.dataset.state = "hidden";
    } else {
      storeStatusBadge.textContent = "Store open";
      storeStatusBadge.dataset.state = "published";
    }
  }

  function validateStoreSettings(value) {
    return value && typeof value === "object" &&
      typeof value.catalogEnabled === "boolean" &&
      typeof value.maintenanceMode === "boolean";
  }

  function describeStoreSettings() {
    if (storeSettings.maintenanceMode) {
      return "Maintenance mode is active; shoppers see the maintenance notice.";
    }
    return storeSettings.catalogEnabled
      ? "The storefront catalog is available to shoppers."
      : "The catalog is hidden from shoppers.";
  }

  async function updateStoreSetting(key, enabled) {
    if (!isAdmin || !storeSettingsLoaded || storeSettingsWriteBusy) return;
    const generation = authGeneration;
    storeSettingsWriteBusy = true;
    storeCatalogEnabled.disabled = true;
    storeMaintenanceMode.disabled = true;
    showStatus(storeSettingsStatus, "Saving store settings…");
    try {
      const result = await storeSettingsRef.transaction((current) => {
        const next = current === null ? {...defaultStoreSettings} : current;
        if (!validateStoreSettings(next)) return;
        return {...next, [key]: enabled};
      });
      if (generation !== authGeneration) return;
      if (!result.committed) {
        throw new Error("The store settings changed or are invalid. Reload and try again.");
      }
      const saved = result.snapshot.val();
      if (!validateStoreSettings(saved)) {
        throw new Error("The saved store settings are incomplete.");
      }
      storeSettings = saved;
      storeSettingsLoaded = true;
      showStatus(storeSettingsStatus, `Store settings saved. ${describeStoreSettings()}`, "success");
    } catch (error) {
      if (generation !== authGeneration) return;
      showStatus(storeSettingsStatus, `Unable to save store settings: ${error.message}`, "error");
    } finally {
      if (generation === authGeneration) {
        storeSettingsWriteBusy = false;
        renderStoreSettings();
      }
    }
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
    productForm.elements.image.value = "";
    productForm.elements.video.value = "";
    productForm.elements.currency.value = "SEK";
    productForm.elements.stock.value = "1";
    productForm.elements.reorderPoint.value = "3";
    productForm.elements.active.checked = true;
    document.getElementById("product-form-heading").textContent = "Add a robot";
    productForm.querySelector("button[type=submit]").textContent = "Save product";
    document.getElementById("cancel-product-edit").hidden = true;
    renderProductMediaPreviews();
  }

  async function editProduct(id) {
    const product = products[id];
    if (!product) return;
    const generation = authGeneration;
    const sourceCurrency = product.currency || "SEK";
    let priceCents = product.priceCents;
    if (sourceCurrency !== "SEK") {
      showStatus(productStatus, `Converting this legacy ${sourceCurrency} price to SEK…`);
      try {
        const rates = await window.ChikoShopCurrency.loadRates();
        if (generation !== authGeneration || products[id] !== product) return;
        priceCents = window.ChikoShopCurrency.convertPriceCentsToSEK(
          product.priceCents, sourceCurrency, rates.rates);
        showStatus(productStatus,
          `Converted the legacy ${sourceCurrency} price using the latest exchange rate. Save to migrate this product to SEK.`,
          "success");
      } catch (error) {
        if (generation !== authGeneration || products[id] !== product) return;
        showStatus(productStatus, `Unable to convert this legacy price to SEK: ${error.message}`, "error");
        return;
      }
    }
    productForm.elements.productId.value = id;
    productForm.elements.name.value = product.name;
    productForm.elements.summary.value = product.summary;
    productForm.elements.description.value = product.description;
    productForm.elements.price.value = (priceCents / 100).toFixed(2);
    productForm.elements.currency.value = "SEK";
    productForm.elements.stock.value = product.stock;
    productForm.elements.reorderPoint.value = product.reorderPoint ?? 3;
    productForm.elements.active.checked = product.active;
    selectProductMedia(productImageSelect, product.image, "Current image (not in media list)");
    selectProductMedia(productVideoSelect, product.video, "Current video (not in media list)");
    document.getElementById("product-form-heading").textContent = "Edit robot";
    productForm.querySelector("button[type=submit]").textContent = "Save changes";
    document.getElementById("cancel-product-edit").hidden = false;
    renderProductMediaPreviews();
    productForm.elements.name.focus();
  }

  function renderProducts() {
    productsRoot.replaceChildren();
    const entries = Object.entries(products)
      .filter(([, product]) => product && typeof product === "object");
    const publishedCount = entries.filter(([, product]) => product.active === true).length;
    const lowCount = entries.filter(([, product]) => Number(product.stock) > 0 &&
      Number(product.stock) <= Number(product.reorderPoint ?? 3)).length;
    const outCount = entries.filter(([, product]) => Number(product.stock) <= 0).length;
    inventoryProductCount.textContent = String(entries.length);
    inventoryPublishedCount.textContent = String(publishedCount);
    inventoryLowCount.textContent = String(lowCount);
    inventoryOutCount.textContent = String(outCount);
    const query = inventorySearch.value.trim().toLocaleLowerCase();
    const filter = inventoryFilter.value;
    const visible = entries.filter(([id, product]) => {
      const stock = Number(product.stock);
      const low = stock > 0 && stock <= Number(product.reorderPoint ?? 3);
      if (filter === "low" && !low) return false;
      if (filter === "out" && stock > 0) return false;
      if (filter === "published" && product.active !== true) return false;
      if (filter === "hidden" && product.active === true) return false;
      return `${product.name} ${product.summary} ${id}`.toLocaleLowerCase().includes(query);
    }).sort((left, right) => left[1].name.localeCompare(right[1].name));
    showStatus(inventorySummary, `Showing ${visible.length} of ${entries.length} products.`);
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "admin-empty chiko-empty";
      empty.textContent = entries.length
        ? "No products match this search or filter."
        : "No products yet. Add the first robot using the form.";
      productsRoot.appendChild(empty);
      return;
    }
    for (const [id, product] of visible) {
      const row = document.createElement("article");
      row.className = "admin-row chiko-list-card";
      const heading = document.createElement("div");
      heading.className = "admin-row-head";
      const title = document.createElement("h3");
      title.textContent = product.name;
      const stock = Number(product.stock);
      const reorderPoint = Number(product.reorderPoint ?? 3);
      const stockState = stock <= 0 ? "out" : (stock <= reorderPoint ? "low" : "");
      const stockBadge = document.createElement("span");
      stockBadge.className = "inventory-badge chiko-badge";
      stockBadge.dataset.state = stockState || "normal";
      stockBadge.textContent = stock <= 0 ? "Out of stock"
        : (stock <= reorderPoint ? "Low stock" : "In stock");
      const visibility = document.createElement("span");
      visibility.className = "inventory-badge chiko-badge";
      visibility.dataset.state = product.active ? "published" : "hidden";
      visibility.textContent = product.active ? "Published" : "Hidden";
      heading.append(title, stockBadge, visibility);
      const summary = document.createElement("p");
      summary.textContent = product.summary;
      const details = document.createElement("p");
      details.textContent =
        `${formatPrice(product)} · ${stock} in stock · Alert at ${reorderPoint}`;
      const stockControls = document.createElement("div");
      stockControls.className = "stock-adjust";
      const quantityLabel = document.createElement("label");
      quantityLabel.textContent = "Quantity";
      const quantity = document.createElement("input");
      quantity.type = "number";
      quantity.min = "1";
      quantity.max = "9999";
      quantity.step = "1";
      quantity.value = "1";
      quantity.className = "stock-adjust-input chiko-control";
      quantity.setAttribute("aria-label", `Stock adjustment quantity for ${product.name}`);
      quantityLabel.appendChild(quantity);
      const addStock = document.createElement("button");
      addStock.type = "button";
      addStock.className = "admin-action chiko-button chiko-button-secondary";
      addStock.textContent = "Add stock";
      addStock.addEventListener("click", () =>
        adjustStock(id, quantity.value, 1, [addStock, removeStock]));
      const removeStock = document.createElement("button");
      removeStock.type = "button";
      removeStock.className = "admin-action chiko-button chiko-button-secondary";
      removeStock.textContent = "Remove stock";
      removeStock.addEventListener("click", () =>
        adjustStock(id, quantity.value, -1, [addStock, removeStock]));
      stockControls.append(quantityLabel, addStock, removeStock);
      const edit = document.createElement("button");
      edit.type = "button";
      edit.className = "admin-action chiko-button chiko-button-secondary";
      edit.textContent = "Edit product";
      edit.addEventListener("click", () => editProduct(id));
      row.append(heading, summary, details, stockControls, edit);
      productsRoot.appendChild(row);
    }
  }

  async function adjustStock(id, quantityValue, direction, buttons) {
    const quantity = Number(quantityValue);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 9999) {
      showStatus(productStatus, "Enter a whole-number stock adjustment from 1 to 9999.", "error");
      return;
    }
    if (inventoryBusy.has(id)) return;
    inventoryBusy.add(id);
    buttons.forEach((button) => { button.disabled = true; });
    try {
      const result = await productRef.child(id).transaction((current) => {
        if (!current || !Number.isInteger(Number(current.stock))) return;
        const stock = Number(current.stock) + direction * quantity;
        if (stock < 0 || stock > 9999) return;
        const reorderPoint = Number.isInteger(Number(current.reorderPoint))
          ? Number(current.reorderPoint) : 3;
        return {...current, reorderPoint, stock, updatedAt: Date.now()};
      });
      if (!result.committed) {
        showStatus(productStatus, "Stock was not changed; check the current quantity and the 0–9999 limit.", "error");
      } else {
        showStatus(productStatus, `Stock updated for ${products[id]?.name || "product"}.`, "success");
      }
    } catch (error) {
      showStatus(productStatus, `Unable to adjust stock: ${error.message}`, "error");
    } finally {
      inventoryBusy.delete(id);
      buttons.forEach((button) => { button.disabled = false; });
    }
  }

  function renderOrders() {
    ordersRoot.replaceChildren();
    const visible = orders.filter((order) =>
      orderFilter === "all" || order.status === orderFilter);
    if (!visible.length) {
      const empty = document.createElement("div");
      empty.className = "admin-empty chiko-empty";
      empty.textContent = orders.length
        ? "No orders match this filter."
        : "No order requests yet.";
      ordersRoot.appendChild(empty);
      return;
    }
    for (const order of visible) {
      const row = document.createElement("article");
      row.className = "admin-row chiko-list-card";
      const heading = document.createElement("div");
      heading.className = "admin-row-head";
      const title = document.createElement("h3");
      title.textContent = `${order.productName} × ${order.quantity}`;
      const status = document.createElement("span");
      status.className = "chiko-badge";
      status.dataset.state = order.status;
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
      statusSelect.className = "order-status-select chiko-control";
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
      paymentSelect.className = "order-status-select chiko-control";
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
    const reorderPoint = Number(productForm.elements.reorderPoint.value);
    if (!Number.isInteger(priceCents) || priceCents < 1 ||
        !Number.isInteger(stock) || stock < 0 || stock > 9999 ||
        !Number.isInteger(reorderPoint) || reorderPoint < 0 || reorderPoint > 9999) {
      showStatus(productStatus, "Enter a valid price, stock quantity, and low-stock threshold.", "error");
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
      currency: "SEK",
      stock,
      reorderPoint,
      ...(productForm.elements.image.value
        ? {image: productForm.elements.image.value} : {}),
      ...(productForm.elements.video.value
        ? {video: productForm.elements.video.value} : {}),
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

  inventorySearch.addEventListener("input", renderProducts);
  inventoryFilter.addEventListener("change", renderProducts);
  productImageSelect.addEventListener("change", renderProductMediaPreviews);
  productVideoSelect.addEventListener("change", renderProductMediaPreviews);
  refreshProductMediaButton.addEventListener("click", () =>
    loadProductMedia(authGeneration));
  storeCatalogEnabled.addEventListener("change", () =>
    updateStoreSetting("catalogEnabled", storeCatalogEnabled.checked));
  storeMaintenanceMode.addEventListener("change", () =>
    updateStoreSetting("maintenanceMode", storeMaintenanceMode.checked));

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
    workspace.hidden = true;
    superAdminNavLink.hidden = true;
    products = {};
    orders = [];
    storeSettings = {...defaultStoreSettings};
    storeSettingsLoaded = false;
    storeSettingsWriteBusy = false;
    renderStoreSettings();
    showStatus(storeSettingsStatus, "Checking store settings…");
    isAdmin = false;
    isSuperUser = false;
    renderProducts();
    renderOrders();
    currentUser = user;
    if (!user) {
      isAdmin = false;
      showStatus(accessStatus, "Sign in through the dashboard, then return here.", "error");
      return;
    }
    try {
      const [token, accountSnapshot] = await Promise.all([
        user.getIdTokenResult(true),
        firebase.database().ref(`users/${user.uid}`).once("value"),
      ]);
      if (generation !== authGeneration) return;
      const account = accountSnapshot.val() || {};
      isSuperUser = account.superUser === true;
      isAdmin = token.claims.shopAdmin === true || account.shopAdmin === true || isSuperUser;
    } catch (error) {
      if (generation !== authGeneration) return;
      showStatus(accessStatus, `Unable to verify shop access: ${error.message}`, "error");
      return;
    }
    if (!isAdmin) {
      showStatus(accessStatus,
        "Shop-admin access is required. Ask a super-user to grant shop access.", "error");
      return;
    }
    showStatus(accessStatus, `Signed in as ${currentUser.email || "shop owner"}.`, "success");
    workspace.hidden = false;
    superAdminNavLink.hidden = !isSuperUser;
    void loadProductMedia(generation);
    listenersAttached = true;
    storeSettingsRef.on("value", (snapshot) => {
      if (generation !== authGeneration) return;
      const value = snapshot.val();
      if (value === null) {
        storeSettings = {...defaultStoreSettings};
      } else if (!validateStoreSettings(value)) {
        storeSettingsLoaded = false;
        renderStoreSettings();
        showStatus(storeSettingsStatus,
          "Unable to use store settings: the saved settings are incomplete.", "error");
        return;
      } else {
        storeSettings = value;
      }
      storeSettingsLoaded = true;
      renderStoreSettings();
      if (!storeSettingsWriteBusy) {
        showStatus(storeSettingsStatus, `Store settings loaded. ${describeStoreSettings()}`, "success");
      }
    }, (error) => {
      if (generation !== authGeneration) return;
      storeSettingsLoaded = false;
      renderStoreSettings();
      showStatus(storeSettingsStatus, `Unable to load store settings: ${error.message}`, "error");
    });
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
