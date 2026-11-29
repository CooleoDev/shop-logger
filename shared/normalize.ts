// URL normalization used for duplicate detection (spec C6, data model url_normalized).

const TRACKING_PARAMS = new Set([
  'gclid', 'gbraid', 'wbraid', 'dclid', 'fbclid', 'msclkid', 'yclid', 'igshid', 'mc_cid', 'mc_eid',
  'srsltid', '_ga', '_gl', 'ref', 'ref_', 'referrer', 'spm', 'scid', 'cmpid',
  'trk', 'trkid', 'irclickid', 'irgwc', 'clickid', 'affid', 'aff_id', 'epik',
]);

const isTracking = (key: string) => {
  const k = key.toLowerCase();
  return k.startsWith('utm_') || k.startsWith('pf_rd_') || k.startsWith('pd_rd_') || TRACKING_PARAMS.has(k);
};

export function normalizeUrl(input: string): string {
  let u: URL;
  try {
    u = new URL(input.trim());
  } catch {
    return input.trim();
  }
  u.hash = '';
  u.hostname = u.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  if ((u.protocol === 'https:' && u.port === '443') || (u.protocol === 'http:' && u.port === '80')) u.port = '';
  u.protocol = 'https:';

  // Amazon: the product is identified by its ASIN; everything else is noise.
  if (/(^|\.)amazon\.[a-z.]+$/.test(u.hostname)) {
    const m = u.pathname.match(/\/(?:dp|gp\/product|gp\/aw\/d)\/([A-Z0-9]{10})/i);
    if (m) return `https://${u.hostname}/dp/${m[1].toUpperCase()}`;
  }

  const kept = [...u.searchParams.entries()].filter(([k]) => !isTracking(k));
  kept.sort(([a], [b]) => a.localeCompare(b));
  u.search = '';
  for (const [k, v] of kept) u.searchParams.append(k, v);

  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/\/+$/, '');
  let s = u.toString();
  if (u.pathname === '/' && !u.search) s = s.replace(/\/$/, '');
  return s;
}

export function domainOf(input: string): string {
  try {
    return new URL(input).hostname.replace(/^www\./, '');
  } catch {
    return input;
  }
}

/** Finds http(s) URLs in arbitrary text (used for sharing payloads and import). */
export function findUrls(text: string): string[] {
  const re = /https?:\/\/[^\s<>"'()\]\[{}|\\^`]+/gi;
  const out: string[] = [];
  for (const m of text.matchAll(re)) {
    let url = m[0].replace(/[.,;:!?]+$/, '');
    try {
      new URL(url);
      out.push(url);
    } catch {
      /* skip */
    }
  }
  return out;
}

/** De-duplicates URLs by normalized form, preserving first occurrence. */
export function uniqueUrls(urls: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const u of urls) {
    const n = normalizeUrl(u);
    if (!seen.has(n)) {
      seen.add(n);
      out.push(u);
    }
  }
  return out;
}
