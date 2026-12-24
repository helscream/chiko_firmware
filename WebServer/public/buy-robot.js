(() => {
  const shopPage = document.getElementById("shop-page");
  const catalog = document.getElementById("shop-catalog");
  const unavailable = document.getElementById("shop-store-unavailable");
  const unavailableTitle = document.getElementById("shop-store-message-title");
  const unavailableMessage = document.getElementById("shop-store-message");
  const productsRoot = document.getElementById("shop-products");
  const productsStatus = document.getElementById("shop-products-status");
  const currencyStatus = document.getElementById("shop-currency-status");
  const productsRef = firebase.database().ref("robotShop/products");
  const settingsRef = firebase.database().ref("robotShop/storeSettings");
  let products = {};
  let productsListenerAttached = false;
  let storeAvailable = false;
  let currencyContextLoadStarted = false;
  let currencyContextReady = false;
  let currencyContext = {
    currency: "SEK",
    rates: null,
    rateDate: "",
    countryError: "",
    ratesError: "",
    unsupportedCurrency: "",
  };
  let productsValueListener = null;
  let productsErrorListener = null;

  function renderCurrencyStatus(conversionFailures) {
    if (!currencyContextReady) {
      currencyStatus.textContent = "Detecting your currency and exchange rates…";
      currencyStatus.dataset.state = "";
      return;
    }
    const warnings = [];
    if (currencyContext.countryError) {
      warnings.push("Could not detect your country; showing prices in SEK.");
    }
    if (currencyContext.ratesError) {
      warnings.push("The latest exchange rates are unavailable.");
    }
    if (currencyContext.unsupportedCurrency) {
      warnings.push(`Rates for ${currencyContext.unsupportedCurrency} are unavailable; showing prices in SEK.`);
    }
    if (conversionFailures) {
      warnings.push(`${conversionFailures} legacy product price${conversionFailures === 1 ? "" : "s"} could not be converted.`);
    }
    if (warnings.length) {
      currencyStatus.textContent = warnings.join(" ");
      currencyStatus.dataset.state = "error";
      return;
    }
    currencyStatus.textContent =
      `Prices are shown in ${currencyContext.currency}, rounded to whole units. ` +
      `Rate updated ${currencyContext.rateDate}.`;
    currencyStatus.dataset.state = "";
  }

  function showUnavailable(title, message, error) {
    storeAvailable = false;
    if (productsListenerAttached) {
      productsRef.off("value", productsValueListener);
      productsListenerAttached = false;
    }
    products = {};
    productsRoot.replaceChildren();
    catalog.hidden = true;
    unavailable.hidden = false;
    unavailableTitle.textContent = title;
    unavailableMessage.textContent = message;
    productsStatus.dataset.state = error ? "error" : "normal";
    productsStatus.textContent = error ? message : title;
  }

  function renderProducts() {
    if (!storeAvailable) return;
    productsRoot.replaceChildren();
    productsStatus.dataset.state = "";
    const available = Object.entries(products).filter(([, product]) =>
      product && product.active === true);
    productsStatus.textContent = `${available.length} robot${available.length === 1 ? "" : "s"} listed.`;
    if (!available.length) {
      renderCurrencyStatus(0);
      const empty = document.createElement("p");
      empty.className = "shop-empty chiko-empty";
      empty.textContent = "No robots are listed right now. Please check back soon.";
      productsRoot.appendChild(empty);
      return;
    }

    let conversionFailures = 0;
    for (const [, product] of available) {
      const card = document.createElement("article");
      card.className = "shop-card chiko-list-card";
      const media = document.createElement("div");
      media.className = "shop-card-media";
      if (typeof product.image === "string" &&
          product.image.startsWith("/assets/products/")) {
        const image = document.createElement("img");
        image.className = "shop-product-media";
        image.src = product.image;
        image.alt = product.name;
        image.loading = "lazy";
        media.appendChild(image);
      } else {
        const placeholder = document.createElement("div");
        placeholder.className = "shop-product-placeholder";
        placeholder.setAttribute("role", "img");
        placeholder.setAttribute("aria-label", `Product image unavailable for ${product.name}`);
        placeholder.textContent = "CHIKOBOT";
        media.appendChild(placeholder);
      }
      card.appendChild(media);
      if (typeof product.video === "string" &&
          product.video.startsWith("/assets/products/")) {
        const demo = document.createElement("details");
        demo.className = "shop-card-demo";
        const demoLabel = document.createElement("summary");
        demoLabel.textContent = "Watch product video";
        const video = document.createElement("video");
        video.className = "shop-product-video";
        video.src = product.video;
        video.controls = true;
        video.playsInline = true;
        video.preload = "metadata";
        demo.append(demoLabel, video);
        card.appendChild(demo);
      }

      const content = document.createElement("div");
      content.className = "shop-card-content";
      const heading = document.createElement("div");
      heading.className = "shop-card-heading";
      const title = document.createElement("h2");
      title.textContent = product.name;
      heading.appendChild(title);
      const summary = document.createElement("p");
      summary.className = "shop-card-summary";
      summary.textContent = product.summary;
      const descriptionDetails = document.createElement("details");
      descriptionDetails.className = "shop-card-description";
      const descriptionLabel = document.createElement("summary");
      descriptionLabel.textContent = "Product details";
      const description = document.createElement("p");
      description.textContent = product.description;
      descriptionDetails.append(descriptionLabel, description);
      const footer = document.createElement("div");
      footer.className = "shop-card-footer";
      const price = document.createElement("p");
      price.className = "shop-price";
      if (!currencyContextReady) {
        price.textContent = "Loading localized price…";
      } else {
        try {
          price.textContent = window.ChikoShopCurrency.formatPrice(
            product.priceCents, product.currency || "SEK", currencyContext);
        } catch (error) {
          price.textContent = "Price conversion unavailable";
          conversionFailures++;
        }
      }
      const stock = document.createElement("p");
      stock.className = "shop-stock chiko-badge";
      stock.dataset.stock = product.stock > 0 ? "in" : "out";
      stock.dataset.state = product.stock > 0 ? "in" : "out";
      stock.textContent = product.stock > 0
        ? `${product.stock} in stock`
        : "Currently out of stock";
      footer.append(price, stock);
      content.append(heading, summary, descriptionDetails, footer);
      card.appendChild(content);
      productsRoot.appendChild(card);
    }
    renderCurrencyStatus(conversionFailures);
  }

  function onProductsValue(snapshot) {
    if (!storeAvailable) return;
    products = snapshot.val() || {};
    renderProducts();
  }

  function onProductsError(error) {
    showUnavailable("Catalog unavailable", `Unable to load the catalog: ${error.message}`, true);
  }

  function loadCurrencyContext() {
    if (currencyContextLoadStarted) return;
    currencyContextLoadStarted = true;
    window.ChikoShopCurrency.loadDisplayContext().then((context) => {
      currencyContext = context;
      currencyContextReady = true;
      renderProducts();
    }).catch((error) => {
      currencyContext = {
        currency: "SEK",
        rates: null,
        rateDate: "",
        countryError: error.message,
        ratesError: error.message,
        unsupportedCurrency: "",
      };
      currencyContextReady = true;
      renderProducts();
    });
  }

  function attachProductsListener() {
    if (productsListenerAttached) return;
    storeAvailable = true;
    catalog.hidden = false;
    unavailable.hidden = true;
    productsStatus.dataset.state = "";
    productsStatus.textContent = "Loading the catalog…";
    loadCurrencyContext();
    productsValueListener = onProductsValue;
    productsErrorListener = onProductsError;
    productsRef.on("value", productsValueListener, productsErrorListener);
    productsListenerAttached = true;
  }

  function onSettingsValue(snapshot) {
    const value = snapshot.val();
    if (value === null) {
      attachProductsListener();
      return;
    }
    if (!value || typeof value !== "object" ||
        typeof value.catalogEnabled !== "boolean" ||
        typeof value.maintenanceMode !== "boolean") {
      showUnavailable("Store settings unavailable",
        "The store settings are incomplete. Please contact the shop team.", true);
      return;
    }
    if (value.maintenanceMode) {
      showUnavailable("We’ll be right back",
        "The Chikobot Store is temporarily closed for maintenance. Please check back soon.");
    } else if (!value.catalogEnabled) {
      showUnavailable("The store is currently closed",
        "The Chikobot catalog is temporarily unavailable. Please check back soon.");
    } else {
      attachProductsListener();
    }
  }

  function onSettingsError(error) {
    showUnavailable("Store status unavailable",
      `Unable to check store availability: ${error.message}`, true);
  }

  shopPage.hidden = false;
  unavailable.hidden = false;
  unavailableTitle.textContent = "Checking store availability";
  unavailableMessage.textContent = "Please wait while we check the store.";
  productsStatus.textContent = "Checking store availability…";
  settingsRef.on("value", onSettingsValue, onSettingsError);
})();
