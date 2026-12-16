const toggle = document.getElementById("faq-toggle-all");
const items = Array.from(document.querySelectorAll(".faq-item"));

function sync() {
  const allOpen = items.every((item) => item.open);
  const zh = /^zh\b/.test(document.documentElement.lang);
  toggle.textContent = allOpen ? (zh ? "全部收起" : "Collapse all") : (zh ? "全部展开" : "Expand all");
  toggle.setAttribute("aria-expanded", String(allOpen));
}

if (toggle && items.length) {
  toggle.addEventListener("click", () => {
    const expand = !items.every((item) => item.open);
    // Pin the scroll position: the first toggle after a mid-page reload can
    // otherwise drift as the browser reconciles scroll anchoring/restoration
    // on the forced layout. Re-assert on the next frame to beat async adjust.
    const y = window.scrollY;
    items.forEach((item) => (item.open = expand));
    sync();
    window.scrollTo(0, y);
    requestAnimationFrame(() => window.scrollTo(0, y));
  });
  items.forEach((item) => item.addEventListener("toggle", sync));
}

// A link to one question (#parts-work) opens it, whether it's clicked on this
// page or arrives in the URL.
function openLinked(hash) {
  const item = hash.length > 1 && document.getElementById(hash.slice(1));
  if (item && item.matches(".faq-item")) item.open = true;
}
document.addEventListener("click", (e) => {
  const link = e.target.closest('a[href^="#"]');
  if (link) openLinked(link.hash);
});
window.addEventListener("hashchange", () => openLinked(location.hash));
openLinked(location.hash);
