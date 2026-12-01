// Data access shared by the web app and the Chrome extension.
import { createClient, type SupabaseClient, type SupportedStorage } from '@supabase/supabase-js';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config';
import { normalizeUrl } from './normalize';

export type Status = 'candidate' | 'wishlist' | 'purchased' | 'rejected';
export type CaptureSource = 'extension' | 'android_share' | 'ios_shortcut' | 'manual' | 'import' | 'ai_suggestion';

export const STATUSES: { value: Status; label: string }[] = [
  { value: 'candidate', label: 'Candidate' },
  { value: 'wishlist', label: 'Wish list' },
  { value: 'purchased', label: 'Purchased' },
  { value: 'rejected', label: 'Rejected' },
];
export const statusLabel = (s: Status) => STATUSES.find((x) => x.value === s)?.label ?? s;

export interface Item {
  id: string;
  url: string;
  url_normalized: string;
  title: string | null;
  retailer: string | null;
  image_url: string | null;
  image_path: string | null;
  snapshot_path: string | null;
  price_at_save: number | null;
  currency: string | null;
  status: Status;
  notes: string;
  capture_source: CaptureSource;
  created_at: string;
  updated_at: string;
  description: string | null;
  specs: Record<string, string>;
  details_at: string | null;
  page_text?: string | null; // loaded only on demand (large)
  tag_ids: string[];
}

export interface Tag {
  id: string;
  name: string;
  last_used_at: string;
  /** Position in the Library's tab strip; null = not shown as a tab. */
  tab_order?: number | null;
}

export type DB = SupabaseClient;

export function makeClient(storage?: SupportedStorage, detectSessionInUrl = false): DB {
  return createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl, flowType: 'implicit', storage },
  });
}

const ITEM_COLS =
  'id,url,url_normalized,title,retailer,image_url,image_path,snapshot_path,price_at_save,currency,status,notes,capture_source,created_at,updated_at,description,specs,details_at,item_tags(tag_id)';

function toItem(r: any): Item {
  const { item_tags, ...rest } = r;
  return {
    ...rest,
    price_at_save: rest.price_at_save == null ? null : Number(rest.price_at_save),
    tag_ids: (item_tags ?? []).map((t: any) => t.tag_id),
  };
}

export async function listItems(db: DB): Promise<Item[]> {
  const all: Item[] = [];
  const page = 1000;
  for (let from = 0; ; from += page) {
    const { data, error } = await db
      .from('items')
      .select(ITEM_COLS)
      .order('created_at', { ascending: false })
      .range(from, from + page - 1);
    if (error) throw error;
    all.push(...(data ?? []).map(toItem));
    if (!data || data.length < page) break;
  }
  return all;
}

export async function getItem(db: DB, id: string): Promise<Item | null> {
  const { data, error } = await db.from('items').select(ITEM_COLS).eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? toItem(data) : null;
}

export async function findByUrl(db: DB, url: string): Promise<Item | null> {
  const { data, error } = await db.from('items').select(ITEM_COLS).eq('url_normalized', normalizeUrl(url)).maybeSingle();
  if (error) throw error;
  return data ? toItem(data) : null;
}

export async function listTags(db: DB): Promise<Tag[]> {
  const { data, error } = await db.from('tags').select('id,name,last_used_at,tab_order').order('name');
  if (error) throw error;
  return data ?? [];
}

/** Returns ids for the given tag names, creating any that don't exist (case-insensitive match). */
export async function ensureTags(db: DB, names: string[], existing: Tag[]): Promise<Tag[]> {
  const out: Tag[] = [];
  for (const raw of names) {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (!name) continue;
    const found = existing.find((t) => t.name.toLowerCase() === name.toLowerCase());
    if (found) {
      out.push(found);
      continue;
    }
    const { data, error } = await db.from('tags').insert({ name }).select('id,name,last_used_at,tab_order').single();
    if (error) {
      // created concurrently on another device: fetch it
      const { data: again } = await db.from('tags').select('id,name,last_used_at,tab_order').ilike('name', name).limit(1);
      if (again?.[0]) out.push(again[0]);
      else throw error;
    } else {
      out.push(data);
      existing.push(data);
    }
  }
  return out;
}

/** Show a tag as a Library tab (order = position) or hide it (null). The tag itself is kept. */
export async function setTab(db: DB, tagId: string, order: number | null): Promise<void> {
  const { error } = await db.from('tags').update({ tab_order: order }).eq('id', tagId);
  if (error) throw error;
}

export async function setItemTags(db: DB, itemId: string, tagIds: string[]): Promise<void> {
  const { data: cur, error } = await db.from('item_tags').select('tag_id').eq('item_id', itemId);
  if (error) throw error;
  const have = new Set((cur ?? []).map((r) => r.tag_id));
  const want = new Set(tagIds);
  const add = [...want].filter((t) => !have.has(t));
  const remove = [...have].filter((t) => !want.has(t));
  if (add.length) {
    const r = await db.from('item_tags').insert(add.map((tag_id) => ({ item_id: itemId, tag_id })));
    if (r.error) throw r.error;
    await db.from('tags').update({ last_used_at: new Date().toISOString() }).in('id', add);
  }
  if (remove.length) {
    const r = await db.from('item_tags').delete().eq('item_id', itemId).in('tag_id', remove);
    if (r.error) throw r.error;
  }
}

export interface ItemInput {
  url: string;
  title?: string | null;
  retailer?: string | null;
  image_url?: string | null;
  price_at_save?: number | null;
  currency?: string | null;
  status?: Status;
  notes?: string;
  capture_source?: CaptureSource;
  description?: string | null;
  specs?: Record<string, string>;
  page_text?: string | null;
}

export interface Details {
  description: string | null;
  specs: Record<string, string>;
  page_text: string | null;
}

/** Product details worth saving (only when something was found). */
export function detailsPatch(d: Partial<Details> | null | undefined): Record<string, unknown> {
  if (!d) return {};
  const has = !!(d.description || d.page_text || (d.specs && Object.keys(d.specs).length));
  if (!has) return {};
  return {
    description: d.description ?? null,
    specs: d.specs ?? {},
    page_text: d.page_text ?? null,
    details_at: new Date().toISOString(),
  };
}

/** Inserts a new item, or updates the existing one with the same normalized URL. */
export async function upsertItem(db: DB, input: ItemInput, tagIds: string[]): Promise<Item> {
  const url_normalized = normalizeUrl(input.url);
  const existing = await findByUrl(db, input.url);
  let id: string;
  if (existing) {
    const patch: Record<string, unknown> = {};
    for (const k of ['title', 'retailer', 'image_url', 'price_at_save', 'currency', 'status', 'notes'] as const) {
      if (input[k] !== undefined) patch[k] = input[k];
    }
    Object.assign(patch, detailsPatch(input));
    const { error } = await db.from('items').update(patch).eq('id', existing.id);
    if (error) throw error;
    id = existing.id;
  } else {
    const { description, specs, page_text, ...base } = input;
    const { data, error } = await db
      .from('items')
      .insert({ ...base, ...detailsPatch({ description, specs, page_text }), url: input.url.trim(), url_normalized })
      .select('id')
      .single();
    if (error) throw error;
    id = data.id;
  }
  await setItemTags(db, id, tagIds);
  const saved = await getItem(db, id);
  if (!saved) throw new Error('Item not found after save');
  return saved;
}

export async function updateItem(db: DB, id: string, patch: Partial<Item>): Promise<void> {
  const { tag_ids, item_tags, ...rest } = patch as any;
  if (rest.url) rest.url_normalized = normalizeUrl(rest.url);
  const { error } = await db.from('items').update(rest).eq('id', id);
  if (error) throw error;
}

export async function deleteItems(db: DB, items: Item[]): Promise<void> {
  const paths = items.flatMap((i) => [i.image_path, i.snapshot_path]).filter(Boolean) as string[];
  if (paths.length) await db.storage.from('media').remove(paths);
  const { error } = await db.from('items').delete().in('id', items.map((i) => i.id));
  if (error) throw error;
}

export async function signedUrls(db: DB, paths: string[], seconds = 3600): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  const unique = [...new Set(paths.filter(Boolean))];
  for (let i = 0; i < unique.length; i += 500) {
    const chunk = unique.slice(i, i + 500);
    const { data } = await db.storage.from('media').createSignedUrls(chunk, seconds);
    for (const d of data ?? []) if (d.signedUrl && d.path) out[d.path] = d.signedUrl;
  }
  return out;
}

export async function uploadMedia(db: DB, path: string, blob: Blob): Promise<void> {
  const { error } = await db.storage.from('media').upload(path, blob, { contentType: blob.type, upsert: true });
  if (error) throw error;
}

export interface Meta {
  ok: boolean;
  title: string | null;
  image: string | null;
  price: number | null;
  currency: string | null;
  retailer: string | null;
  description?: string | null;
  specs?: Record<string, string>;
  pageText?: string | null;
  error?: string;
}

export const metaDetails = (m: Meta | null | undefined): Details | null =>
  m ? { description: m.description ?? null, specs: m.specs ?? {}, page_text: m.pageText ?? null } : null;

export async function getPageText(db: DB, id: string): Promise<string | null> {
  const { data } = await db.from('items').select('page_text').eq('id', id).maybeSingle();
  return data?.page_text ?? null;
}

export async function fetchMeta(db: DB, url: string): Promise<Meta> {
  const { data, error } = await db.functions.invoke('fetch-meta', { body: { action: 'meta', url } });
  if (error) return { ok: false, title: null, image: null, price: null, currency: null, retailer: null, error: error.message };
  return data as Meta;
}

export async function storeImage(db: DB, itemId: string, imageUrl: string): Promise<void> {
  await db.functions.invoke('fetch-meta', { body: { action: 'store-image', item_id: itemId, image_url: imageUrl } });
}

export function formatPrice(p: number | null, currency: string | null): string {
  if (p == null) return '';
  try {
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(p);
  } catch {
    return `${p.toFixed(2)} ${currency ?? ''}`.trim();
  }
}
