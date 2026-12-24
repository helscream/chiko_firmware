(() => {
  const currencyUrl = "https://ipapi.co/currency/";
  const ratesUrl = "https://open.er-api.com/v6/latest/SEK";
  const currencyCacheKey = "chiko-shop-country-currency";
  const ratesCacheKey = "chiko-shop-sek-rates";
  const currencyCacheDuration = 6 * 60 * 60 * 1000;
  let currencyRequest;
  let ratesRequest;

  function readCache(key) {
    try {
      const value = window.localStorage.getItem(key);
      return value ? JSON.parse(value) : null;
    } catch (error) {
      return null;
    }
  }

  function writeCache(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
    } catch (error) {
      return;
    }
  }

  async function loadVisitorCurrency() {
    if (currencyRequest) return currencyRequest;
    currencyRequest = (async () => {
      const cached = readCache(currencyCacheKey);
      if (cached && /^[A-Z]{3}$/.test(cached.currency) &&
          cached.expiresAt > Date.now()) return cached.currency;

      const response = await fetch(currencyUrl, {cache: "no-store"});
      if (!response.ok) throw new Error(`Country lookup failed (${response.status}).`);
      const currency = (await response.text()).trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(currency)) {
        throw new Error("Country lookup returned an invalid currency code.");
      }
      writeCache(currencyCacheKey, {
        currency,
        expiresAt: Date.now() + currencyCacheDuration,
      });
      return currency;
    })().catch((error) => {
      currencyRequest = null;
      throw error;
    });
    return currencyRequest;
  }

  async function loadRates() {
    if (ratesRequest) return ratesRequest;
    ratesRequest = (async () => {
      const cached = readCache(ratesCacheKey);
      if (cached && cached.base === "SEK" && cached.nextUpdate > Date.now() &&
          cached.rates && cached.rates.SEK === 1) return cached;

      const response = await fetch(ratesUrl, {cache: "no-store"});
      if (!response.ok) throw new Error(`Exchange-rate request failed (${response.status}).`);
      const data = await response.json();
      const nextUpdate = Number(data.time_next_update_unix) * 1000;
      if (data.result !== "success" || data.base_code !== "SEK" ||
          !Number.isFinite(nextUpdate) || nextUpdate <= Date.now() ||
          !data.rates || data.rates.SEK !== 1) {
        throw new Error("Exchange-rate service returned invalid SEK rates.");
      }
      for (const [currency, rate] of Object.entries(data.rates)) {
        if (!/^[A-Z]{3}$/.test(currency) || !Number.isFinite(Number(rate)) ||
            Number(rate) <= 0) {
          throw new Error(`Exchange-rate service returned an invalid ${currency} rate.`);
        }
      }
      const rates = {
        base: "SEK",
        rates: data.rates,
        rateDate: data.time_last_update_utc,
        nextUpdate,
      };
      writeCache(ratesCacheKey, rates);
      return rates;
    })().catch((error) => {
      ratesRequest = null;
      throw error;
    });
    return ratesRequest;
  }

  async function loadDisplayContext() {
    const [currencyResult, ratesResult] = await Promise.allSettled([
      loadVisitorCurrency(),
      loadRates(),
    ]);
    const detectedCurrency = currencyResult.status === "fulfilled"
      ? currencyResult.value : "SEK";
    const rates = ratesResult.status === "fulfilled" ? ratesResult.value : null;
    const countryError = currencyResult.status === "rejected"
      ? currencyResult.reason.message : "";
    const ratesError = ratesResult.status === "rejected"
      ? ratesResult.reason.message : "";
    let unsupportedCurrency = "";
    let currency = detectedCurrency;
    try {
      new Intl.NumberFormat(undefined, {style: "currency", currency});
    } catch (error) {
      unsupportedCurrency = currency;
      currency = "SEK";
    }
    if (currency !== "SEK" && (!rates || !rates.rates[currency])) {
      unsupportedCurrency = currency;
      currency = "SEK";
    }
    return {
      currency,
      detectedCurrency,
      rates: rates && rates.rates,
      rateDate: rates && rates.rateDate,
      countryError,
      ratesError,
      unsupportedCurrency,
    };
  }

  function convertAmount(amount, fromCurrency, toCurrency, rates) {
    if (!Number.isFinite(amount)) throw new Error("Price is not a finite number.");
    if (fromCurrency === toCurrency) return amount;
    if (!rates || !Number.isFinite(Number(rates[fromCurrency])) ||
        !Number.isFinite(Number(rates[toCurrency]))) {
      throw new Error(`No current exchange rate is available for ${fromCurrency} to ${toCurrency}.`);
    }
    return amount / Number(rates[fromCurrency]) * Number(rates[toCurrency]);
  }

  function formatPrice(priceCents, fromCurrency, context) {
    const amount = convertAmount(
      Number(priceCents) / 100, fromCurrency, context.currency, context.rates);
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: context.currency,
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    }).format(Math.round(amount));
  }

  function convertPriceCentsToSEK(priceCents, fromCurrency, rates) {
    const amountInSEK = convertAmount(Number(priceCents) / 100, fromCurrency, "SEK", rates);
    return Math.round(amountInSEK * 100);
  }

  window.ChikoShopCurrency = {
    loadDisplayContext,
    loadRates,
    formatPrice,
    convertPriceCentsToSEK,
  };
})();
