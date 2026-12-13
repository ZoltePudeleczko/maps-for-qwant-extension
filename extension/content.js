(() => {
  const MARK = "data-qwant-maps-tab";
  // Set on the Qwant tab whose shape we changed, so we can undo it.
  const RESHAPED = "data-qm-reshaped";

  const PIN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true" data-qm-icon=""><path d="M12 2a7 7 0 0 0-7 7c0 5.25 7 13 7 13s7-7.75 7-13a7 7 0 0 0-7-7zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5z"/></svg>';

  // The corners and padding give each tab its place in the group
  // (round on the outside edges), so we move them along with "last".
  const SHAPE_PROPS = [
    "border-top-left-radius", "border-top-right-radius",
    "border-bottom-left-radius", "border-bottom-right-radius",
    "padding-left", "padding-right"
  ];

  let settings = { ...QM_DEFAULTS };

  const label = () => settings.label || "Maps";

  function currentQuery() {
    const fromUrl = new URLSearchParams(location.search).get("q");
    if (fromUrl) return fromUrl;
    const input = document.querySelector('input[name="q"], input[type="search"]');
    return input ? input.value : "";
  }

  // Qwant marks its tabs with data-testid="webNavItem", "imagesNavItem"…
  // and data-click-label="tab_bar_item_web", "tab_bar_item_images"…
  const TAB_SEL = '[data-click-label^="tab_bar_item_"], [data-testid$="NavItem"]';
  // The extra item after the tab group, behind a divider
  const FILTERS_SEL = '[data-testid="toggleFiltersButton"]';

  const linkOf = (item) => (item.matches("a[href]") ? item : item.querySelector("a[href]") || item);

  function looksLikeTab(el) {
    return !el.querySelector("input, form, img") && el.textContent.trim().length <= 40;
  }

  function findTabBar() {
    // Our clone has the TAB_SEL attributes stripped, so it never matches here.
    const tabs = [...document.querySelectorAll(TAB_SEL)];
    if (tabs.length < 2) return null;
    // The bar is the closest element that contains all the tabs;
    // each of its children that holds a tab is one tab item.
    let bar = tabs[0].parentElement;
    while (bar && !tabs.every((t) => bar.contains(t))) bar = bar.parentElement;
    if (!bar) return null;
    const items = [...bar.children].filter(
      (c) => c.matches(TAB_SEL) || c.querySelector(TAB_SEL)
    );
    if (items.length < 2 || !items.every(looksLikeTab)) return null;
    return { bar, items };
  }

  function isActive(item) {
    const a = linkOf(item);
    if (a.getAttribute("aria-current") || a.getAttribute("aria-selected") === "true") return true;
    // Qwant's search-type tabs are links like "/?q=foo&t=images"
    const t = new URL(a.getAttribute("href") || "", location.href).searchParams.get("t");
    return !!t && t === (new URLSearchParams(location.search).get("t") || "web");
  }

  function stripState(root) {
    [root, ...root.querySelectorAll("*")].forEach((n) => {
      ["id", "aria-current", "aria-selected", "aria-expanded", "aria-controls",
       "data-testid", "data-click-label", RESHAPED].forEach((attr) => n.removeAttribute(attr));
    });
  }

  // Put our label in place of the first text node, and blank the rest
  function setLabel(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node, replaced = false;
    while ((node = walker.nextNode())) {
      if (!node.nodeValue.trim()) continue;
      if (!replaced) {
        node.nodeValue = label();
        node.parentElement.setAttribute("data-qm-label", "");
        replaced = true;
      } else {
        node.nodeValue = "";
      }
    }
    if (!replaced) {
      const span = document.createElement("span");
      span.setAttribute("data-qm-label", "");
      span.textContent = label();
      root.appendChild(span);
    }
  }

  function wireClick(link) {
    link.setAttribute("href", "#");
    link.removeAttribute("target");
    // Left click fires "click", middle click fires "auxclick".
    // Capture phase so Qwant's own handlers never see the click.
    const onClick = (e) => {
      if (e.button > 1) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const url = qmBuildUrl(settings, currentQuery());
      const newTab = e.button === 1 || e.ctrlKey || e.metaKey || e.shiftKey || settings.newTab;
      if (newTab) window.open(url, "_blank", "noopener");
      else location.href = url;
    };
    link.addEventListener("click", onClick, true);
    link.addEventListener("auxclick", onClick, true);
  }

  // --- Placement "tab": one more tile in Qwant's tab group -----------------

  const readShape = (el) => {
    const s = getComputedStyle(el);
    return Object.fromEntries(SHAPE_PROPS.map((p) => [p, s.getPropertyValue(p)]));
  };
  const applyShape = (el, shape) => {
    for (const [p, v] of Object.entries(shape)) el.style.setProperty(p, v, "important");
  };
  const clearShape = (el) => SHAPE_PROPS.forEach((p) => el.style.removeProperty(p));

  function restoreReshaped(except) {
    document.querySelectorAll(`[${RESHAPED}]`).forEach((el) => {
      if (el === except) return;
      clearShape(el);
      el.removeAttribute(RESHAPED);
    });
  }

  function buildTab(templateItem) {
    const item = templateItem.cloneNode(true);
    stripState(item);
    clearShape(item);
    item.setAttribute(MARK, "tab");
    const link = linkOf(item);
    setLabel(link);
    // Always show a map pin, like "All" always shows its magnifier
    const svg = link.querySelector("svg");
    if (svg) svg.outerHTML = PIN_SVG;
    else link.insertAdjacentHTML("afterbegin", PIN_SVG);
    wireClick(link);
    return item;
  }

  let endShape = null;

  // The pin can be turned off in the settings
  function applyIcon(item) {
    const icon = item.querySelector("[data-qm-icon]");
    if (icon) icon.style.display = settings.showIcon === false ? "none" : "";
  }

  function placeTab(tabs) {
    const { items } = tabs;
    const last = items[items.length - 1];
    let mine = document.querySelector(`[${MARK}="tab"]`);
    if (mine && mine.parentElement !== tabs.bar) { mine.remove(); mine = null; }

    if (!mine) {
      // Prefer an inactive tile, from the middle or end of the group
      const byPreference = [...items.slice(1), items[0]];
      const template = byPreference.find((i) => !isActive(i)) || last;
      mine = buildTab(template);
    }

    // Our tile becomes the end of the group: it takes the last tab's
    // rounded end, and that tab takes a middle tab's shape.
    if (!last.hasAttribute(RESHAPED)) {
      restoreReshaped(null);
      endShape = readShape(last);
      const middle = items[1] !== last ? items[1] : null;
      if (middle) {
        applyShape(last, readShape(middle));
        last.setAttribute(RESHAPED, "");
      }
    }
    if (endShape) applyShape(mine, endShape);
    applyIcon(mine);
    if (last.nextElementSibling !== mine) last.insertAdjacentElement("afterend", mine);
  }

  // --- Placement "extra": next to "Filters", after the divider -------------

  function buildExtra(filtersButton) {
    const link = document.createElement("a");
    link.className = filtersButton.className;
    link.style.textDecoration = "none";
    link.setAttribute(MARK, "extra");
    const inner = filtersButton.firstElementChild;
    if (inner) {
      const text = inner.cloneNode(true);
      stripState(text);
      link.appendChild(text);
    }
    setLabel(link);
    wireClick(link);
    return link;
  }

  function placeExtra(filtersButton) {
    let mine = document.querySelector(`[${MARK}="extra"]`);
    if (mine && mine.parentElement !== filtersButton.parentElement) { mine.remove(); mine = null; }
    if (!mine) mine = buildExtra(filtersButton);
    if (filtersButton.nextElementSibling !== mine) filtersButton.insertAdjacentElement("afterend", mine);
  }

  // -------------------------------------------------------------------------

  function update() {
    const tabs = findTabBar();
    if (!tabs) return;
    const filters = settings.placement === "extra" && tabs.bar.querySelector(FILTERS_SEL);

    // Without a "Filters" item there is nowhere to put the extra one,
    // so fall back to the tab group.
    const want = filters ? "extra" : "tab";
    document.querySelectorAll(`[${MARK}]`).forEach((n) => {
      if (n.getAttribute(MARK) !== want) n.remove();
    });

    if (want === "extra") {
      restoreReshaped(null);
      placeExtra(filters);
    } else {
      placeTab(tabs);
    }
  }

  function refreshLabel() {
    document.querySelectorAll(`[${MARK}] [data-qm-label], [${MARK}][data-qm-label]`).forEach((n) => {
      n.textContent = label();
    });
  }

  // Qwant is a single-page app: re-check whenever the DOM changes.
  let pending = false;
  new MutationObserver(() => {
    if (pending) return;
    pending = true;
    requestAnimationFrame(() => { pending = false; update(); });
  }).observe(document.documentElement, { childList: true, subtree: true });

  // Load settings last, so everything above is defined.
  chrome.storage.sync.get(QM_DEFAULTS, (s) => {
    settings = s;
    refreshLabel();
    update();
  });
  chrome.storage.onChanged.addListener((changes) => {
    for (const [k, { newValue }] of Object.entries(changes)) settings[k] = newValue;
    refreshLabel();
    update();
  });
})();
