// Product metadata extraction (spec C2). Works on a neutral "PageData" structure so the
// same logic runs in the browser extension (from the live DOM) and the server function
// (from downloaded HTML).

export interface PageData {
  url: string;
  title: string;
  metas: { key: string; content: string }[]; // key = property or name or itemprop, lowercased
  jsonLd: string[]; // raw text of <script type="application/ld+json"> blocks
  images?: { src: string; area: number }[]; // visible images with rendered area (DOM only)
  text?: string; // readable page text (main content first)
}

export interface Extracted {
  title: string | null;
  image: string | null;
  price: number | null;
  currency: string | null;
  retailer: string | null;
  description: string | null;
  specs: Record<string, string>;
  pageText: string | null;
}

export const MAX_PAGE_TEXT = 20000;

export function parsePrice(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === 'number') return isFinite(v) && v >= 0 ? v : null;
  let s = String(v).trim();
  if (!s) return null;
  s = s.replace(/[^\d.,-]/g, '');
  if (!s) return null;
  // "1.299,00" (European) vs "1,299.00" (US)
  const lastComma = s.lastIndexOf(',');
  const lastDot = s.lastIndexOf('.');
  if (lastComma > lastDot) {
    const decimals = s.length - lastComma - 1;
    s = decimals === 3 && lastDot === -1 ? s.replace(/,/g, '') : s.replace(/\./g, '').replace(',', '.');
  } else {
    s = s.replace(/,/g, '');
  }
  const n = parseFloat(s);
  return isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

const typeIs = (node: any, t: string) => {
  const ty = node?.['@type'];
  if (Array.isArray(ty)) return ty.some((x) => String(x).toLowerCase() === t);
  return String(ty ?? '').toLowerCase() === t;
};

function* walk(node: any, depth = 0): Generator<any> {
  if (!node || typeof node !== 'object' || depth > 8) return;
  if (Array.isArray(node)) {
    for (const n of node) yield* walk(n, depth + 1);
    return;
  }
  yield node;
  for (const k of ['@graph', 'mainEntity', 'itemListElement', 'item', 'hasVariant']) {
    if (node[k]) yield* walk(node[k], depth + 1);
  }
}

function firstImage(img: any): string | null {
  if (!img) return null;
  if (typeof img === 'string') return img;
  if (Array.isArray(img)) return firstImage(img[0]);
  if (typeof img === 'object') return img.url || img.contentUrl || img['@id'] || null;
  return null;
}

function offerPrice(offers: any): { price: number | null; currency: string | null } {
  if (!offers) return { price: null, currency: null };
  const list = Array.isArray(offers) ? offers : [offers];
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const spec = Array.isArray(o.priceSpecification) ? o.priceSpecification[0] : o.priceSpecification;
    const price = parsePrice(o.price ?? o.lowPrice ?? spec?.price);
    const currency = o.priceCurrency ?? spec?.priceCurrency ?? null;
    if (price != null) return { price, currency: currency ? String(currency).toUpperCase() : null };
    if (o.offers) {
      const inner = offerPrice(o.offers);
      if (inner.price != null) return inner;
    }
  }
  return { price: null, currency: null };
}

const str = (v: any): string | null => {
  if (v == null) return null;
  if (typeof v === 'string' || typeof v === 'number') return decodeEntities(String(v)) || null;
  if (Array.isArray(v)) return v.map(str).filter(Boolean).join(', ') || null;
  if (typeof v === 'object') {
    if (v.name) return str(v.name);
    if (v.value != null) return [str(v.value), str(v.unitText ?? v.unitCode)].filter(Boolean).join(' ') || null;
  }
  return null;
};

/** Product facts from schema.org: brand, material, color, size, dimensions, ids, extra properties. */
function specsFrom(node: any): Record<string, string> {
  const out: Record<string, string> = {};
  const put = (k: string, v: any) => {
    const s = str(v);
    if (s && s.length <= 300 && Object.keys(out).length < 40) out[k] = s;
  };
  put('brand', node.brand ?? node.manufacturer);
  for (const k of ['material', 'color', 'pattern', 'size', 'width', 'height', 'depth', 'weight', 'model', 'sku', 'mpn', 'gtin', 'gtin13', 'gtin12', 'category'])
    put(k, node[k]);
  const extra = Array.isArray(node.additionalProperty) ? node.additionalProperty : node.additionalProperty ? [node.additionalProperty] : [];
  for (const p of extra) if (p?.name) put(String(p.name).toLowerCase().slice(0, 60), p.value);
  return out;
}

function fromJsonLd(blocks: string[]): Partial<Extracted> {
  for (const raw of blocks) {
    let data: any;
    try {
      data = JSON.parse(raw.trim().replace(/^<!--|-->$/g, ''));
    } catch {
      continue;
    }
    for (const node of walk(data)) {
      if (typeIs(node, 'product') || typeIs(node, 'productgroup')) {
        const { price, currency } = offerPrice(node.offers);
        let variantPrice = { price, currency };
        if (price == null && Array.isArray(node.hasVariant)) {
          for (const v of node.hasVariant) {
            variantPrice = offerPrice(v?.offers);
            if (variantPrice.price != null) break;
          }
        }
        return {
          title: node.name ? decodeEntities(String(node.name)) : null,
          image: firstImage(node.image),
          price: variantPrice.price,
          currency: variantPrice.currency,
          description: node.description ? decodeEntities(String(node.description)) : null,
          specs: specsFrom(node),
        };
      }
    }
  }
  return {};
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\s+/g, ' ')
    .trim();
}

function absolutize(src: string | null, base: string): string | null {
  if (!src) return null;
  try {
    return new URL(src, base).toString();
  } catch {
    return null;
  }
}

function prettyDomain(url: string): string | null {
  try {
    const h = new URL(url).hostname.replace(/^(www|m|shop)\./, '');
    const core = h.split('.').slice(0, -1).join('.') || h;
    return core.charAt(0).toUpperCase() + core.slice(1);
  } catch {
    return null;
  }
}

export function extract(page: PageData): Extracted {
  const meta = (...keys: string[]) => {
    for (const k of keys) {
      const m = page.metas.find((x) => x.key === k && x.content.trim());
      if (m) return decodeEntities(m.content);
    }
    return null;
  };
  const ld = fromJsonLd(page.jsonLd);

  const title =
    ld.title ||
    meta('og:title', 'twitter:title') ||
    (page.title ? decodeEntities(page.title) : null);

  let image = ld.image || meta('og:image:secure_url', 'og:image', 'twitter:image', 'twitter:image:src', 'image');
  if (!image && page.images?.length) {
    const biggest = [...page.images].sort((a, b) => b.area - a.area)[0];
    if (biggest && biggest.area >= 150 * 150) image = biggest.src;
  }

  let price = ld.price ?? null;
  let currency = ld.currency ?? null;
  if (price == null) {
    price = parsePrice(meta('product:price:amount', 'og:price:amount', 'price', 'twitter:data1'));
    currency = currency || meta('product:price:currency', 'og:price:currency', 'pricecurrency');
  }
  if (price != null && !currency) currency = 'USD';

  const retailer = meta('og:site_name', 'application-name') || prettyDomain(page.url);
  const description = ld.description || meta('og:description', 'description', 'twitter:description');
  const specs = { ...(ld.specs ?? {}) };
  const metaBrand = meta('product:brand', 'og:brand');
  if (metaBrand && !specs.brand) specs.brand = metaBrand;
  const text = page.text ? page.text.replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_PAGE_TEXT) : '';

  return {
    title: title ? title.slice(0, 300) : null,
    image: absolutize(image, page.url),
    price,
    currency: currency ? currency.toUpperCase().slice(0, 3) : null,
    retailer: retailer ? retailer.slice(0, 100) : null,
    description: description ? description.slice(0, 5000) : null,
    specs,
    pageText: text || null,
  };
}

/** Readable text from raw HTML (server side): drops scripts, styles, nav chrome, tags. */
export function textFromHtml(html: string): string {
  let body = html.replace(/<(script|style|noscript|svg|template|iframe)[\s\S]*?<\/\1>/gi, ' ');
  const main = /<main[\s\S]*?<\/main>/i.exec(body);
  if (main && main[0].length > 2000) body = main[0];
  body = body
    .replace(/<(nav|footer|header)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<\/(p|div|li|h\d|tr|section|article|br)>/gi, '\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeEntitiesKeepLines(body)
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l.length > 1)
    .join('\n');
}

function decodeEntitiesKeepLines(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Builds PageData from raw HTML (server side, no DOM available). */
export function pageDataFromHtml(html: string, url: string): PageData {
  const head = html.slice(0, 3_000_000);
  const metas: PageData['metas'] = [];
  for (const m of head.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = m[0];
    const attr = (name: string) => {
      const r = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
      return r ? (r[2] ?? r[3] ?? r[4] ?? '') : null;
    };
    const key = attr('property') ?? attr('name') ?? attr('itemprop');
    const content = attr('content');
    if (key && content != null) metas.push({ key: key.toLowerCase(), content });
  }
  const jsonLd: string[] = [];
  for (const m of head.matchAll(/<script\b[^>]*type\s*=\s*["']?application\/ld\+json["']?[^>]*>([\s\S]*?)<\/script>/gi)) {
    jsonLd.push(m[1]);
  }
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(head);
  return { url, title: t ? t[1] : '', metas, jsonLd, text: textFromHtml(head) };
}
