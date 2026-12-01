// Suggestion requests, AI suggestions and taste profiles (website side).
import { fetchMeta, metaDetails, detailsPatch, storeImage, upsertItem, updateItem, type DB } from './db';

export type RequestStatus = 'queued' | 'working' | 'done' | 'failed' | 'cancelled';
export type SuggestionStatus = 'new' | 'kept' | 'dismissed';

export interface SuggestionRequest {
  id: string;
  tag_ids: string[];
  /** Specific checked items; empty = use the tag filters. */
  item_ids: string[];
  template: string;
  request_text: string;
  max_results: number;
  budget_max: number | null;
  exclude_retailers: string;
  status: RequestStatus;
  result_note: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface Suggestion {
  id: string;
  request_id: string;
  url: string;
  title: string | null;
  retailer: string | null;
  price: number | null;
  currency: string | null;
  image_url: string | null;
  reason: string | null;
  status: SuggestionStatus;
  dismiss_reason: string | null;
  kept_item_id: string | null;
  created_at: string;
}

export interface TasteProfile {
  item_type: string;
  item_count: number;
  profile: string;
  updated_by: 'user' | 'ai';
  updated_at: string;
}

export const TEMPLATES: { id: string; label: string; text: string }[] = [
  { id: 'similar', label: 'Find similar', text: 'Find {n} products similar to {tags}, in the same price range.' },
  { id: 'cheaper', label: 'Cheaper alternatives', text: 'Find {n} products like {tags} at roughly 40% or less of their typical price.' },
  { id: 'same', label: 'Same item, better price', text: 'For {tags}, find the same products at other retailers, with current prices.' },
  { id: 'complete', label: 'Complete the look', text: 'Suggest {n} coordinating pieces that go with {tags} (for example matching fixtures, mirrors or hardware).' },
  { id: 'choose', label: 'Help me choose', text: 'Compare the candidates among {tags} and tell me which to buy and why. Suggest up to {n} better alternatives if you find any.' },
  { id: 'compare', label: 'Compare items', text: 'Compare {tags} side by side: price, size and dimensions, materials and finish, build quality and reviews, retailer, shipping and returns. Tell me the best overall and the best value, and why. No new suggestions needed.' },
  { id: 'profile', label: 'Describe my taste (no suggestions)', text: 'Describe my taste: write my overall taste profile and profiles for my most common item types. No product suggestions needed.' },
  { id: 'custom', label: 'Custom', text: '' },
];

/** Templates that produce text (in the AI's note) rather than product suggestions. */
export const NO_RESULTS_TEMPLATES = ['compare', 'profile'];

export function fillTemplate(tpl: string, n: number, tagNames: string[], checkedCount = 0): string {
  if (tpl.startsWith('Describe my taste')) return tpl;
  const tags = checkedCount
    ? `the ${checkedCount} items I checked`
    : tagNames.length ? 'my saved ' + tagNames.map((t) => `"${t}"`).join(' + ') + ' items' : 'my saved items';
  return tpl.replace('{n}', String(n)).replace('{tags}', tags);
}

export const CLAUDE_PROMPT = 'Check Sideboard for suggestion requests and process them.';

export async function createRequest(
  db: DB,
  r: { tag_ids: string[]; item_ids: string[]; template: string; request_text: string; max_results: number; budget_max: number | null; exclude_retailers: string },
): Promise<SuggestionRequest> {
  const { data, error } = await db.from('suggestion_requests').insert(r).select('*').single();
  if (error) throw error;
  return data as SuggestionRequest;
}

export async function listRequests(db: DB, limit = 40): Promise<SuggestionRequest[]> {
  const { data, error } = await db.from('suggestion_requests').select('*').order('created_at', { ascending: false }).limit(limit);
  if (error) throw error;
  return (data ?? []).map((r: any) => ({ ...r, budget_max: r.budget_max == null ? null : Number(r.budget_max) }));
}

export async function listSuggestions(db: DB, requestIds: string[]): Promise<Suggestion[]> {
  if (!requestIds.length) return [];
  const { data, error } = await db.from('suggestions').select('*').in('request_id', requestIds).order('created_at');
  if (error) throw error;
  return (data ?? []).map((s: any) => ({ ...s, price: s.price == null ? null : Number(s.price) }));
}

export async function inboxCounts(db: DB): Promise<{ newSuggestions: number; pending: number }> {
  const [a, b] = await Promise.all([
    db.from('suggestions').select('id', { count: 'exact', head: true }).eq('status', 'new'),
    db.from('suggestion_requests').select('id', { count: 'exact', head: true }).in('status', ['queued', 'working']),
  ]);
  return { newSuggestions: a.count ?? 0, pending: b.count ?? 0 };
}

/** Keep: turns a suggestion into a normal Candidate item with the request's tags. */
export async function keepSuggestion(db: DB, s: Suggestion, tagIds: string[]): Promise<string> {
  const item = await upsertItem(
    db,
    {
      url: s.url,
      title: s.title,
      retailer: s.retailer,
      image_url: s.image_url,
      price_at_save: s.price,
      currency: s.price == null ? null : s.currency ?? 'USD',
      status: 'candidate',
      notes: s.reason ? `Suggested by AI: ${s.reason}` : 'Suggested by AI',
      capture_source: 'ai_suggestion',
    },
    tagIds,
  );
  const { error } = await db.from('suggestions').update({ status: 'kept', kept_item_id: item.id }).eq('id', s.id);
  if (error) throw error;
  // best effort, in the background: stored image copy and product details
  (async () => {
    if (s.image_url && !item.image_path) await storeImage(db, item.id, s.image_url).catch(() => {});
    const m = await fetchMeta(db, s.url).catch(() => null);
    const patch = detailsPatch(metaDetails(m));
    if (Object.keys(patch).length) await updateItem(db, item.id, patch as any).catch(() => {});
  })();
  return item.id;
}

export async function dismissSuggestion(db: DB, id: string, reason: string): Promise<void> {
  const { error } = await db.from('suggestions').update({ status: 'dismissed', dismiss_reason: reason.trim() || null }).eq('id', id);
  if (error) throw error;
}

export async function restoreSuggestion(db: DB, id: string): Promise<void> {
  const { error } = await db.from('suggestions').update({ status: 'new', dismiss_reason: null }).eq('id', id);
  if (error) throw error;
}

export async function setRequestStatus(db: DB, id: string, status: RequestStatus): Promise<void> {
  const { error } = await db.from('suggestion_requests').update({ status }).eq('id', id);
  if (error) throw error;
}

export async function deleteRequest(db: DB, id: string): Promise<void> {
  const { error } = await db.from('suggestion_requests').delete().eq('id', id);
  if (error) throw error;
}

export async function listProfiles(db: DB): Promise<TasteProfile[]> {
  const { data, error } = await db.from('item_type_profiles').select('item_type,item_count,profile,updated_by,updated_at').order('item_count', { ascending: false });
  if (error) throw error;
  return (data ?? []) as TasteProfile[];
}

/** Save (or, with empty text, delete) an item-type profile. Editing marks it as written by the user. */
export async function saveProfile(db: DB, itemType: string, profile: string, itemCount = 0): Promise<void> {
  const key = itemType.trim().toLowerCase();
  if (!profile.trim()) {
    const { error } = await db.from('item_type_profiles').delete().eq('type_key', key);
    if (error) throw error;
    return;
  }
  const { error } = await db
    .from('item_type_profiles')
    .upsert({ item_type: itemType.trim(), item_count: itemCount, profile: profile.trim(), updated_by: 'user', updated_at: new Date().toISOString() }, { onConflict: 'user_id,type_key' });
  if (error) throw error;
}

export interface OverallProfile {
  profile: string;
  updated_by: 'user' | 'ai';
  updated_at: string;
}

export async function getOverall(db: DB): Promise<OverallProfile | null> {
  const { data, error } = await db.from('overall_profiles').select('profile,updated_by,updated_at').maybeSingle();
  if (error) throw error;
  return (data as OverallProfile) ?? null;
}

export async function saveOverall(db: DB, profile: string): Promise<void> {
  if (!profile.trim()) {
    const { error } = await db.from('overall_profiles').delete().not('user_id', 'is', null);
    if (error) throw error;
    return;
  }
  const { error } = await db
    .from('overall_profiles')
    .upsert({ profile: profile.trim(), updated_by: 'user', updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
  if (error) throw error;
}
