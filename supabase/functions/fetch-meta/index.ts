// Supabase Edge Function: server-side page fetch for mobile, manual and imported items (spec C10, C11, I1).
// Actions:
//   { action: "meta", url }                    -> { ok, title, image, price, currency, retailer, description, specs, pageText, status }
//   { action: "store-image", item_id, image_url } -> copies the product image into storage, sets items.image_path
// Requires a signed-in user's JWT (verify_jwt on).

import { createClient } from 'npm:@supabase/supabase-js@2';
import { extract, pageDataFromHtml } from './extract.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

function isPublicHttpUrl(raw: string): URL | null {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const h = u.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '[::1]') return null;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b] = h.split('.').map(Number);
    if (a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168))
      return null;
  }
  if (h.startsWith('[')) return null; // no IPv6 literals
  return u;
}

async function fetchLimited(url: URL, accept: string, maxBytes: number, timeoutMs: number) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-US,en;q=0.9' },
    });
    if (!res.body) return { res, bytes: new Uint8Array() };
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.length;
      if (total > maxBytes) {
        await reader.cancel();
        break;
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0;
    for (const c of chunks) {
      bytes.set(c, o);
      o += c.length;
    }
    return { res, bytes };
  } finally {
    clearTimeout(timer);
  }
}

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'POST only' }, 405);

  const supabase = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: req.headers.get('Authorization') ?? '' } },
  });
  const { data: userData, error: userErr } = await supabase.auth.getUser();
  if (userErr || !userData.user) return json({ error: 'not signed in' }, 401);
  const uid = userData.user.id;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ error: 'bad json' }, 400);
  }

  if (body.action === 'meta') {
    const url = isPublicHttpUrl(String(body.url ?? ''));
    if (!url) return json({ ok: false, error: 'invalid url' }, 400);
    try {
      const { res, bytes } = await fetchLimited(url, 'text/html,application/xhtml+xml', 3_000_000, 12_000);
      const html = new TextDecoder().decode(bytes);
      if (!res.ok) return json({ ok: false, status: res.status, error: `site returned ${res.status}` });
      const data = extract(pageDataFromHtml(html, res.url || url.toString()));
      const blocked = !data.title || /access denied|robot|captcha|just a moment|attention required/i.test(data.title);
      if (blocked) return json({ ok: false, status: res.status, error: 'site blocked the request', title: null, image: null, price: null, currency: null, retailer: data.retailer, description: null, specs: {}, pageText: null });
      return json({ ok: true, status: res.status, ...data });
    } catch (e) {
      return json({ ok: false, error: String((e as Error).message ?? e) });
    }
  }

  if (body.action === 'store-image') {
    const itemId = String(body.item_id ?? '');
    const url = isPublicHttpUrl(String(body.image_url ?? ''));
    if (!itemId || !url) return json({ ok: false, error: 'bad input' }, 400);
    const { data: item } = await supabase.from('items').select('id').eq('id', itemId).maybeSingle();
    if (!item) return json({ ok: false, error: 'item not found' }, 404);
    try {
      const { res, bytes } = await fetchLimited(url, 'image/avif,image/webp,image/png,image/jpeg,image/*', 8_000_000, 12_000);
      const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
      if (!res.ok || !EXT[type] || bytes.length === 0) return json({ ok: false, error: `image fetch failed (${res.status} ${type})` });
      const path = `${uid}/images/${itemId}.${EXT[type]}`;
      const up = await supabase.storage.from('media').upload(path, bytes, { contentType: type, upsert: true });
      if (up.error) return json({ ok: false, error: up.error.message });
      await supabase.from('items').update({ image_path: path }).eq('id', itemId);
      return json({ ok: true, image_path: path });
    } catch (e) {
      return json({ ok: false, error: String((e as Error).message ?? e) });
    }
  }

  return json({ error: 'unknown action' }, 400);
});
