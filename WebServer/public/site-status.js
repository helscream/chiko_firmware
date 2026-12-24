(() => {
  function observe(strip, message, statusNodes) {
    const sources = Array.from(statusNodes || []).filter((status) =>
      status && status !== message);
    const previousMessages = new WeakMap();
    sources.forEach((status) => {
      previousMessages.set(status, status.textContent.trim());
      status.setAttribute("aria-live", "off");
      if (status.textContent.trim()) message.textContent = status.textContent.trim();
    });

    const sourceObserver = new MutationObserver((mutations) => {
      for (const mutation of mutations) {
        const source = sources.find((status) =>
          status === mutation.target ||
          (typeof status.contains === "function" && status.contains(mutation.target)));
        if (!source) continue;
        const previous = previousMessages.get(source);
        const current = source.textContent.trim();
        if (current === previous) continue;
        previousMessages.set(source, current);
        if (current) message.textContent = current;
        else if (message.textContent.trim() === previous) message.textContent = "";
      }
    });
    sources.forEach((status) => sourceObserver.observe(status, {
      childList: true, characterData: true, subtree: true,
    }));

    message.classList.add("chiko-status-message");
    message.setAttribute("role", "status");
    message.setAttribute("aria-live", "polite");
    let displayedMessage = message.textContent.trim();
    const messageObserver = new MutationObserver(() => {
      const current = message.textContent.trim();
      if (current === displayedMessage) return;
      displayedMessage = current;
      message.classList.remove("chiko-status-appearing");
      strip.classList.remove("chiko-status-pulse");
      if (!current) return;
      void strip.offsetWidth;
      message.classList.add("chiko-status-appearing");
      strip.classList.add("chiko-status-pulse");
    });
    messageObserver.observe(message, {
      childList: true, characterData: true, subtree: true,
    });

    return () => {
      sourceObserver.disconnect();
      messageObserver.disconnect();
    };
  }

  window.ChikoStatus = Object.freeze({observe});
})();
