(() => {
  function pageFromPath(path) {
    const pathname = new URL(path, window.location.href).pathname
      .replace(/\/+$/, "")
      .replace(/\.html$/i, "");
    return pathname.split("/").pop() || "home";
  }

  function bind(nav, options = {}) {
    if (!nav) return null;
    nav.classList.add("chiko-nav");
    const activePage = options.activePage || pageFromPath(window.location.pathname);
    for (const link of nav.querySelectorAll("a[href]")) {
      const page = link.dataset.page || pageFromPath(link.getAttribute("href"));
      link.dataset.page = page;
      if (page === activePage) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    if (window.ChikoIcons) window.ChikoIcons.apply(nav);
    return nav;
  }

  window.ChikoNavigation = Object.freeze({bind});
  document.querySelectorAll(".chiko-nav").forEach((nav) => bind(nav));
})();
