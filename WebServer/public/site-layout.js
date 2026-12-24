(() => {
  const bindings = new Map();
  let updatePending = false;
  let resizeObserver = null;

  function update() {
    updatePending = false;
    for (const [strip, binding] of bindings) {
      const visible = binding.visibilityTarget.hidden !== true;
      const rect = strip.getBoundingClientRect();
      strip.classList.toggle("is-docked", visible && rect.top <= 0);
      const height = visible ? strip.offsetHeight : 0;
      const bottom = Number.isFinite(rect.bottom) ? rect.bottom : rect.top + height;
      document.documentElement.style.setProperty("--chiko-strip-height", `${height}px`);
      document.documentElement.style.setProperty(
        "--chiko-sync-indicator-top", `${Math.max(0, bottom + 8)}px`);
    }
  }

  function scheduleUpdate() {
    if (updatePending) return;
    updatePending = true;
    window.requestAnimationFrame(update);
  }

  if (typeof ResizeObserver !== "undefined") {
    resizeObserver = new ResizeObserver(scheduleUpdate);
  }
  window.addEventListener("scroll", scheduleUpdate, {passive: true});
  window.addEventListener("resize", scheduleUpdate);

  function bind(strip, options = {}) {
    if (!strip) return () => {};
    const visibilityTarget = options.visibilityTarget || strip;
    bindings.set(strip, {visibilityTarget, accountHeading: options.accountHeading});
    if (resizeObserver) {
      resizeObserver.observe(strip);
      if (options.accountHeading) resizeObserver.observe(options.accountHeading);
    }
    scheduleUpdate();
    return () => {
      const binding = bindings.get(strip);
      bindings.delete(strip);
      if (resizeObserver) {
        resizeObserver.unobserve(strip);
        if (binding?.accountHeading) resizeObserver.unobserve(binding.accountHeading);
      }
      scheduleUpdate();
    };
  }

  window.ChikoLayout = Object.freeze({bind, refresh: scheduleUpdate});
})();
