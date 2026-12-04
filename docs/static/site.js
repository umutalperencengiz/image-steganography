/* Image steganography site — hash router and view lifecycle. */
(() => {
  "use strict";

  const ROUTES = ["overview", "lsb", "pvd", "emd", "dct", "robustness", "steganalysis"];
  const LABELS = {
    overview: "Overview",
    lsb: "LSB substitution",
    pvd: "Pixel-value differencing",
    emd: "EMD",
    dct: "DCT · QIM",
    robustness: "Robustness",
    steganalysis: "Steganalysis",
  };
  const TITLE = "Image steganography — hiding in plain sight";

  const views = new Map();
  const tabs = new Map();
  document.querySelectorAll(".view").forEach((el) => views.set(el.dataset.view, el));
  document.querySelectorAll(".topnav a[data-view]").forEach((el) => tabs.set(el.dataset.view, el));

  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  function parseHash() {
    const raw = (location.hash || "").replace(/^#\/?/, "");
    const name = raw.split("?")[0].split("/")[0];
    return ROUTES.includes(name) ? name : null;
  }

  function animateBars(scope) {
    if (reduceMotion) return;
    scope.querySelectorAll(".bar-fill[data-value]").forEach((el) => {
      el.style.width = "0%";
      requestAnimationFrame(() => {
        el.style.width = `${Math.max(0, Math.min(100, Number(el.dataset.value)))}%`;
      });
    });
  }

  function show(name, scroll = true) {
    const target = views.get(name) || views.get("overview");
    const active = target.dataset.view;

    views.forEach((el, key) => {
      el.hidden = key !== active;
    });
    tabs.forEach((el, key) => {
      el.setAttribute("aria-selected", key === active ? "true" : "false");
    });

    document.title = active === "overview" ? TITLE : `${LABELS[active] || active} — Image steganography`;

    const tab = tabs.get(active);
    if (tab && tab.scrollIntoView) tab.scrollIntoView({ block: "nearest", inline: "nearest" });

    document.dispatchEvent(new CustomEvent("steg:view", { detail: { view: active } }));
    animateBars(target);
    if (scroll) window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }

  function route() {
    const name = parseHash();
    if (name) {
      show(name);
      return;
    }
    show("overview", false);
    const id = location.hash.slice(1);
    if (id) {
      const el = document.getElementById(id);
      if (el) {
        const top = el.getBoundingClientRect().top + window.scrollY - 96;
        // bypass the page's smooth-scroll rule so deep links land immediately
        window.scrollTo({ top, behavior: "instant" });
      }
    }
  }

  window.addEventListener("hashchange", route);
  route();
})();
