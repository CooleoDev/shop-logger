// Functions injected into the product page with chrome.scripting.executeScript.
// Each must be self-contained: no references to anything outside its own body.

/** Collects metadata for extraction (spec C2). */
export function collectPageData() {
  const metas: { key: string; content: string }[] = [];
  document.querySelectorAll('meta').forEach((m) => {
    const key = m.getAttribute('property') || m.getAttribute('name') || m.getAttribute('itemprop');
    const content = m.getAttribute('content');
    if (key && content != null) metas.push({ key: key.toLowerCase(), content });
  });
  const jsonLd = Array.from(document.querySelectorAll('script[type="application/ld+json"]')).map((s) => s.textContent || '');
  const vh = window.innerHeight;
  const images: { src: string; area: number }[] = [];
  Array.from(document.images).forEach((img) => {
    const r = img.getBoundingClientRect();
    const src = img.currentSrc || img.src;
    if (!src || src.startsWith('data:') || r.width < 100 || r.height < 100) return;
    if (r.top + window.scrollY > vh * 1.5) return; // product images sit near the top
    images.push({ src, area: Math.round(r.width * r.height) });
  });
  const main = (document.querySelector('main, [role="main"], #main, #content') as HTMLElement | null) ?? null;
  const body = document.body as HTMLElement | null;
  let text = main && main.innerText.length > 1500 ? main.innerText : body ? body.innerText : '';
  text = text.slice(0, 60000);
  return { url: location.href, title: document.title, metas, jsonLd, images, text };
}

/** Measures the page and remembers the scroll position (full-page capture, spec C5). */
export function preparePage() {
  const w = window as any;
  w.__slScroll = { x: window.scrollX, y: window.scrollY };
  w.__slBehavior = document.documentElement.style.scrollBehavior;
  document.documentElement.style.scrollBehavior = 'auto';
  const total = Math.max(
    document.documentElement.scrollHeight,
    document.body ? document.body.scrollHeight : 0,
    window.innerHeight,
  );
  return { total, vh: window.innerHeight, vw: document.documentElement.clientWidth || window.innerWidth, dpr: window.devicePixelRatio || 1 };
}

export function scrollToY(y: number) {
  window.scrollTo(0, y);
  return window.scrollY;
}

/** Hides fixed and sticky elements so headers and chat bubbles don't repeat in every frame. */
export function hideFloating() {
  const w = window as any;
  if (w.__slHidden) return;
  w.__slHidden = [];
  document.querySelectorAll('body *').forEach((el) => {
    const pos = getComputedStyle(el).position;
    if (pos === 'fixed' || pos === 'sticky') {
      const h = el as HTMLElement;
      w.__slHidden.push([h, h.style.getPropertyValue('visibility'), h.style.getPropertyPriority('visibility')]);
      h.style.setProperty('visibility', 'hidden', 'important');
    }
  });
}

export function restorePage() {
  const w = window as any;
  for (const [el, v, p] of w.__slHidden || []) {
    if (v) el.style.setProperty('visibility', v, p);
    else el.style.removeProperty('visibility');
  }
  w.__slHidden = null;
  if (w.__slScroll) window.scrollTo(w.__slScroll.x, w.__slScroll.y);
  document.documentElement.style.scrollBehavior = w.__slBehavior || '';
}
