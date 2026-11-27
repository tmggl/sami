const tabs = [...document.querySelectorAll('.tabs [role="tab"]')];

function selectTab(selected) {
  for (const tab of tabs) {
    const active = tab === selected;
    tab.setAttribute("aria-pressed", active);
    tab.setAttribute("aria-selected", active);
    tab.tabIndex = active ? 0 : -1;
    document.getElementById(tab.getAttribute("aria-controls")).hidden = !active;
  }
  document.getElementById(selected.getAttribute("aria-controls"))
    .scrollIntoView({ behavior: "smooth", block: "start" });
}

tabs.forEach((tab, index) => {
  tab.addEventListener("click", () => selectTab(tab));
  tab.addEventListener("keydown", event => {
    const direction = event.key === "ArrowLeft" ? 1 : event.key === "ArrowRight" ? -1 : 0;
    const next = event.key === "Home" ? tabs[0] : event.key === "End" ? tabs.at(-1)
      : direction ? tabs[(index + direction + tabs.length) % tabs.length] : null;
    if (!next) return;
    event.preventDefault();
    selectTab(next);
    next.focus({ preventScroll: true });
  });
});

// The bundled fallback is immediate; registration and admin share the live price.
fetch("/api/forms/remote", { cache: "no-store", signal: AbortSignal.timeout(3000) })
  .then(response => response.ok ? response.json() : null)
  .then(result => {
    const price = result?.item?.price;
    const previous = result?.item?.oldPrice;
    if (!Number.isFinite(price) || price < 0) return;
    const showOffer = price > 0 && previous > price;
    document.getElementById("remote-current-price").textContent = price;
    document.getElementById("remote-price-label").textContent = showOffer ? "سعر العرض" : "السعر";
    const oldRow = document.getElementById("remote-previous-price");
    oldRow.hidden = !showOffer;
    if (showOffer) oldRow.querySelector("del").textContent = previous;
  }).catch(() => {});
