// Sideboard connector (MCP server).
// Every request runs as the signed-in Sideboard user (OAuth via Supabase Auth), so row-level
// security limits each AI assistant to that user's own data. Tools are deliberately narrow:
// read items, process suggestion requests, save taste profiles, add suggestions. No deletes of user data.
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.4.0';
import { pipeline } from 'npm:@supabase/middleware@1';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1';
import { z } from 'npm:zod@^4.3.6';
import { normalizeUrl } from './normalize.ts';
import { extract, pageDataFromHtml } from './extract.ts';

const INSTRUCTIONS = `Sideboard (formerly called Shop Logger; the connector may still carry that name) holds products the user has saved while shopping, each with tags (e.g. "sconce", "bathroom", "Colby Cabins"), a status, notes, price, retailer, product description, specs, and a stored product photo.
Status meaning: purchased and wishlist = strong evidence of the user's taste; candidate = being considered; rejected = "not this". The user's notes override everything.

SUGGESTION REQUESTS. The user creates requests in the Sideboard app ("find similar sconces under $300", etc.). When asked to check Sideboard (or Shop Logger), or to process requests:
1. list_requests, then for each queued request call get_request (this marks it as working). It returns the request, the saved items it is about (the items the user checked, or else the items with its tags), a compact catalog of ALL the user's saved items, the overall taste profile, the item-type profiles, suggestions the user dismissed (with reasons), and URLs to avoid.
2. Look at the photos of representative items with get_item_image (purchased and wishlist first; about 4 to 8 photos).
3. Taste profiles, written in second person and plainly:
   a. OVERALL profile (save_taste_profile): "Overall, you like ...": styles, colors, materials, price level, the kinds of retailers (budget, mid-level, premium, designer), and dislikes, across everything saved. Build it if missing; refresh it if items were added since it was updated (sample photos across item types).
   b. ITEM-TYPE profiles (save_item_type_profiles): group the catalog by what each item actually IS (sconce, rug, faucet, dining chair...), using titles and descriptions, regardless of tags. Many tags are context, not item types: places, properties, rooms, projects or people (e.g. "my house", "Colby Cabins", "bathroom", "gift ideas") never get a profile of their own; a sconce tagged "bathroom" and "my house" counts as a sconce. Merge near-duplicates (sconce / wall light / bathroom sconce = sconces). Profile only the 4 most common item types that have at least 4 saved items: "When it comes to sconces, you like ...": price band, materials and finishes, style, scale and dimensions, typical retailers and their price tier, what to avoid. Fewer than 4 qualifying types is fine; do not pad. Save them as one set; profiles you leave out are removed unless the user wrote them.
   If an existing profile was written by the user, keep their wording and only add to it.
   For the request itself, use the profile of the item type it is about; if there is none (too few items), rely on the overall profile and the items returned.
   If the request only asks to describe the user's taste, write the profiles, then complete_request with a short summary and no suggestions.
   COMPARE requests ("Compare ... side by side", template compare): no web search for new products unless asked. Open each item's page (get_item has the saved page text; re-open the live page for current price and stock) and write the comparison in complete_request's note: one short block per item (name, price, size, materials and finish, quality and reviews, retailer, shipping and returns), then "Best overall:" and "Best value:" with reasons tied to the user's taste. Plain text, no tables, under 10,000 characters. Skip steps 4 to 6.
4. Search the web for products that fit the request text and the taste profile. Respect budget_max, exclude_retailers and max_results. Include retailers similar in price tier and style to the ones the user already uses, not only the same stores.
5. Open every product page you intend to suggest. Confirm it is live, in stock where shown, and note the current price. Never invent or guess URLs. Skip anything in avoid_urls or similar to dismissed suggestions.
6. Save results with add_suggestions: product page URL, title, retailer, price, currency, the product image URL (the og:image or main product photo of the page), and a one-sentence reason that refers to the user's saved items or profile. Sideboard re-checks every page: dead links are refused (replace them), and missing images, titles and prices are filled in from the page when the store allows it.
7. Finish with complete_request and a short note (what you searched, anything you could not verify). Fewer, verified suggestions are better than many unverified ones. If nothing suitable was found, complete the request with a note saying so.
Results appear on the Sideboard app's Suggestions page; the user does not need them repeated in the chat beyond a short summary.`;

const text = (v: unknown) => ({ content: [{ type: 'text' as const, text: typeof v === 'string' ? v : JSON.stringify(v, null, 1) }] });

const ITEM_COLS =
  'id,url,title,retailer,image_url,image_path,price_at_save,currency,status,notes,description,specs,created_at,item_tags(tags(name))';

const shape = (r: any, full = false) => ({
  id: r.id,
  title: r.title,
  retailer: r.retailer,
  price: r.price_at_save == null ? null : Number(r.price_at_save),
  currency: r.currency,
  status: r.status,
  tags: (r.item_tags ?? []).map((t: any) => t.tags?.name).filter(Boolean),
  notes: r.notes || undefined,
  description: r.description ? (full ? r.description : r.description.slice(0, 400)) : undefined,
  specs: r.specs && Object.keys(r.specs).length ? r.specs : undefined,
  url: r.url,
  image_url: r.image_url,
  has_stored_image: !!r.image_path,
  saved: String(r.created_at).slice(0, 10),
  ...(full ? { page_text: r.page_text ?? undefined } : {}),
});

const toB64 = (buf: ArrayBuffer) => {
  const bytes = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/** Opens a product page server-side: status plus product data (image, title, price) when the store allows it. */
async function checkPage(url: string): Promise<{ status: number; data: ReturnType<typeof extract> | null; finalUrl: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 9000);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: ctrl.signal,
      headers: { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-US,en;q=0.9' },
    });
    if (!res.ok || !res.body) {
      await res.body?.cancel();
      return { status: res.status, data: null, finalUrl: res.url || url };
    }
    const reader = res.body.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < 2_500_000) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.length;
    }
    await reader.cancel().catch(() => {});
    const bytes = new Uint8Array(total);
    let o = 0;
    for (const c of chunks) {
      bytes.set(c, o);
      o += c.length;
    }
    const html = new TextDecoder().decode(bytes);
    return { status: res.status, data: extract(pageDataFromHtml(html, res.url || url)), finalUrl: res.url || url };
  } catch {
    return { status: 0, data: null, finalUrl: url }; // timeout or network: unknown, not proof of a dead link
  } finally {
    clearTimeout(timer);
  }
}

const httpUrl = z.string().max(4000).refine((s) => /^https?:\/\//i.test(s), 'must be an http(s) URL');

Deno.serve(
  pipeline([withOAuthProtectedResource(), withSupabase({ auth: 'user' })], async (req: Request, ctx: any) => {
    const supabase = ctx.supabase;

    const tagNames = async (ids: string[]) => {
      if (!ids?.length) return [];
      const { data } = await supabase.from('tags').select('id,name').in('id', ids);
      return (data ?? []) as { id: string; name: string }[];
    };

    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'sideboard', version: '0.5.0' }, { instructions: INSTRUCTIONS });

      server.registerTool(
        'whoami',
        {
          description: 'Shows which Sideboard account this connection uses, its item count, and how many suggestion requests are queued.',
          inputSchema: z.object({}),
          annotations: { readOnlyHint: true },
        },
        async () => {
          const { data: u } = await supabase.auth.getUser();
          const { count } = await supabase.from('items').select('id', { count: 'exact', head: true });
          const { count: queued } = await supabase.from('suggestion_requests').select('id', { count: 'exact', head: true }).eq('status', 'queued');
          return text({ email: u?.user?.email ?? null, items: count ?? 0, queued_requests: queued ?? 0 });
        },
      );

      server.registerTool(
        'list_tags',
        {
          description: "Lists the user's Sideboard tags with how many saved items carry each one.",
          inputSchema: z.object({}),
          annotations: { readOnlyHint: true },
        },
        async () => {
          const { data, error } = await supabase.from('tags').select('name,item_tags(count)').order('name');
          if (error) throw new Error(error.message);
          return text((data ?? []).map((t: any) => ({ tag: t.name, items: t.item_tags?.[0]?.count ?? 0 })));
        },
      );

      server.registerTool(
        'list_items',
        {
          description:
            'Lists saved products, optionally filtered by tag and status. Status meaning: purchased and wishlist = strong likes, candidate = considering, rejected = not this. Notes are the user\'s own comments and take priority.',
          inputSchema: z.object({
            tag: z.string().optional().describe('Tag name, e.g. "sconce" (case-insensitive)'),
            status: z.enum(['candidate', 'wishlist', 'purchased', 'rejected']).optional(),
            limit: z.number().int().min(1).max(200).default(100),
          }),
          annotations: { readOnlyHint: true },
        },
        async ({ tag, status, limit }: { tag?: string; status?: string; limit: number }) => {
          let ids: string[] | null = null;
          if (tag) {
            const { data: t } = await supabase.from('tags').select('id,item_tags(item_id)').ilike('name', tag).limit(1);
            ids = (t?.[0]?.item_tags ?? []).map((x: any) => x.item_id);
            if (!ids!.length) return text({ items: [], note: `No items tagged "${tag}".` });
          }
          let q = supabase.from('items').select(ITEM_COLS).order('created_at', { ascending: false }).limit(limit);
          if (ids) q = q.in('id', ids);
          if (status) q = q.eq('status', status);
          const { data, error } = await q;
          if (error) throw new Error(error.message);
          return text({ items: (data ?? []).map((r: any) => shape(r)) });
        },
      );

      server.registerTool(
        'get_item',
        {
          description: 'Full details of one saved product, including the full description, specs and the readable text of its product page as saved.',
          inputSchema: z.object({ id: z.string().uuid() }),
          annotations: { readOnlyHint: true },
        },
        async ({ id }: { id: string }) => {
          const { data, error } = await supabase.from('items').select(ITEM_COLS + ',page_text').eq('id', id).maybeSingle();
          if (error) throw new Error(error.message);
          if (!data) throw new Error('Item not found');
          return text(shape(data, true));
        },
      );

      server.registerTool(
        'get_item_image',
        {
          description: 'Returns the product photo of one saved item so you can see its style, color and shape.',
          inputSchema: z.object({ id: z.string().uuid() }),
          annotations: { readOnlyHint: true },
        },
        async ({ id }: { id: string }) => {
          const { data: item } = await supabase.from('items').select('image_path,image_url').eq('id', id).maybeSingle();
          if (!item) throw new Error('Item not found');
          let blob: Blob | null = null;
          if (item.image_path) {
            const { data } = await supabase.storage.from('media').download(item.image_path);
            blob = data ?? null;
          }
          if (!blob && item.image_url) {
            const r = await fetch(item.image_url).catch(() => null);
            if (r?.ok) blob = await r.blob();
          }
          if (!blob || !blob.type.startsWith('image/')) return text('No image available for this item.');
          if (blob.size > 4_000_000) return text(`Image too large to return; view it at ${item.image_url}`);
          return { content: [{ type: 'image' as const, data: toB64(await blob.arrayBuffer()), mimeType: blob.type }] };
        },
      );

      server.registerTool(
        'list_requests',
        {
          description: 'Lists suggestion requests the user created in the Sideboard app. Defaults to queued ones (waiting to be processed).',
          inputSchema: z.object({ status: z.enum(['queued', 'working', 'done', 'failed', 'cancelled', 'all']).default('queued') }),
          annotations: { readOnlyHint: true },
        },
        async ({ status }: { status: string }) => {
          let q = supabase.from('suggestion_requests').select('id,tag_ids,item_ids,template,request_text,max_results,budget_max,exclude_retailers,status,created_at').order('created_at').limit(20);
          if (status !== 'all') q = q.eq('status', status);
          const { data, error } = await q;
          if (error) throw new Error(error.message);
          const out = [];
          for (const r of data ?? []) out.push({ ...r, tags: (await tagNames(r.tag_ids)).map((t) => t.name), tag_ids: undefined, item_ids: undefined, checked_items: r.item_ids?.length || undefined });
          return text({ requests: out, note: out.length ? 'Call get_request for each one to process it.' : 'Nothing to process.' });
        },
      );

      server.registerTool(
        'get_request',
        {
          description:
            'Starts processing one suggestion request: marks it as working and returns everything needed: the request, the saved items behind its tags, a catalog of all saved items, the overall and item-type taste profiles, dismissed suggestions with reasons, and URLs to avoid.',
          inputSchema: z.object({ id: z.string().uuid() }),
        },
        async ({ id }: { id: string }) => {
          const { data: r, error } = await supabase.from('suggestion_requests').select('*').eq('id', id).maybeSingle();
          if (error) throw new Error(error.message);
          if (!r) throw new Error('Request not found');
          if (r.status === 'queued') await supabase.from('suggestion_requests').update({ status: 'working', started_at: new Date().toISOString() }).eq('id', id);
          const tags = await tagNames(r.tag_ids);
          let itemIds: string[] | null = null;
          if (r.item_ids?.length) itemIds = r.item_ids;
          else if (tags.length) {
            const { data: links } = await supabase.from('item_tags').select('item_id,tag_id').in('tag_id', tags.map((t) => t.id));
            const counts = new Map<string, number>();
            for (const l of links ?? []) counts.set(l.item_id, (counts.get(l.item_id) ?? 0) + 1);
            // items carrying all of the request's tags; fall back to any of them
            itemIds = [...counts.entries()].filter(([, n]) => n === tags.length).map(([i]) => i);
            if (!itemIds.length) itemIds = [...counts.keys()];
          }
          let iq = supabase.from('items').select(ITEM_COLS).order('created_at', { ascending: false }).limit(r.item_ids?.length ? 100 : 60);
          if (itemIds) iq = iq.in('id', itemIds.length ? itemIds : ['00000000-0000-0000-0000-000000000000']);
          const { data: items } = await iq;
          const { data: profiles } = await supabase.from('item_type_profiles').select('item_type,item_count,profile,updated_by,updated_at').order('item_count', { ascending: false });
          const { data: catalog } = await supabase.from('items').select('id,title,status,price_at_save,item_tags(tags(name))').order('created_at', { ascending: false }).limit(600);
          const { data: overall } = await supabase.from('overall_profiles').select('profile,updated_by,updated_at').maybeSingle();
          const { data: allTags } = await supabase.from('tags').select('name,item_tags(count)').order('name');
          const { data: dismissed } = await supabase.from('suggestions').select('title,retailer,price,url,dismiss_reason').eq('status', 'dismissed').order('created_at', { ascending: false }).limit(40);
          const { data: allUrls } = await supabase.from('items').select('url_normalized').limit(5000);
          const { data: sugUrls } = await supabase.from('suggestions').select('url_normalized').limit(5000);
          return text({
            request: {
              id: r.id,
              text: r.request_text,
              template: r.template,
              tags: tags.map((t) => t.name),
              scope: r.item_ids?.length ? `only the ${r.item_ids.length} items the user checked (below)` : tags.length ? 'all items with these tags' : 'all items',
              max_results: r.max_results,
              budget_max: r.budget_max == null ? null : Number(r.budget_max),
              exclude_retailers: r.exclude_retailers || null,
            },
            items: (items ?? []).map((x: any) => shape(x)),
            overall_profile: overall ? { profile: overall.profile, written_by: overall.updated_by, updated: String(overall.updated_at).slice(0, 10) } : null,
            all_tags: (allTags ?? []).map((t: any) => ({ tag: t.name, items: t.item_tags?.[0]?.count ?? 0 })),
            item_type_profiles: (profiles ?? []).map((p: any) => ({ item_type: p.item_type, items: p.item_count, profile: p.profile, written_by: p.updated_by, updated: String(p.updated_at).slice(0, 10) })),
            catalog_of_all_items: (catalog ?? []).map((c: any) => ({
              id: c.id, title: c.title, status: c.status, price: c.price_at_save == null ? null : Number(c.price_at_save),
              tags: (c.item_tags ?? []).map((x: any) => x.tags?.name).filter(Boolean),
            })),
            dismissed_suggestions: dismissed ?? [],
            avoid_urls: [...new Set([...(allUrls ?? []), ...(sugUrls ?? [])].map((x: any) => x.url_normalized))],
          });
        },
      );

      server.registerTool(
        'save_taste_profile',
        {
          description: "Saves the user's OVERALL taste profile (across everything they save). Write plainly in second person (\"Overall, you like ...\"). Keep any wording the user wrote.",
          inputSchema: z.object({ profile: z.string().min(1).max(6000) }),
        },
        async ({ profile }: { profile: string }) => {
          const { error } = await supabase
            .from('overall_profiles')
            .upsert({ profile, updated_by: 'ai', updated_at: new Date().toISOString() }, { onConflict: 'user_id' });
          if (error) throw new Error(error.message);
          return text('Saved the overall taste profile.');
        },
      );

      server.registerTool(
        'save_item_type_profiles',
        {
          description:
            'Saves the taste profiles for the user\'s most common ITEM TYPES (what the items are, e.g. "sconces", "rugs"; never context tags like a place, property, room or project). Up to 4 types, each with at least 4 saved items. This is the complete set: AI-written profiles for types not included are removed; profiles the user wrote are always kept.',
          inputSchema: z.object({
            profiles: z
              .array(
                z.object({
                  item_type: z.string().min(1).max(80).describe('Plural item type, e.g. "sconces"'),
                  item_count: z.number().int().min(4).describe('How many saved items are of this type'),
                  profile: z.string().min(1).max(4000).describe('"When it comes to sconces, you like ..."'),
                }),
              )
              .max(4),
          }),
        },
        async ({ profiles }: { profiles: { item_type: string; item_count: number; profile: string }[] }) => {
          const key = (t: string) => t.trim().toLowerCase();
          const keys = new Set(profiles.map((p) => key(p.item_type)));
          if (keys.size !== profiles.length) throw new Error('Each item type may appear only once.');
          const { data: existing } = await supabase.from('item_type_profiles').select('type_key,updated_by');
          const userWritten = new Set<string>((existing ?? []).filter((e: any) => e.updated_by === 'user').map((e: any) => e.type_key));
          const stale = (existing ?? []).filter((e: any) => e.updated_by === 'ai' && !keys.has(e.type_key)).map((e: any) => e.type_key);
          if (stale.length) {
            const { error } = await supabase.from('item_type_profiles').delete().in('type_key', stale);
            if (error) throw new Error(error.message);
          }
          const now = new Date().toISOString();
          for (const p of profiles) {
            const { error } = await supabase
              .from('item_type_profiles')
              .upsert({ item_type: p.item_type.trim(), item_count: p.item_count, profile: p.profile, updated_by: 'ai', updated_at: now }, { onConflict: 'user_id,type_key' });
            if (error) throw new Error(error.message);
          }
          return text({
            saved: profiles.map((p) => p.item_type),
            removed_old_ai_profiles: stale,
            note: [...userWritten].some((k) => keys.has(k)) ? 'Some of these had user-written profiles; make sure you kept their wording.' : undefined,
          });
        },
      );

      server.registerTool(
        'add_suggestions',
        {
          description: 'Adds verified product suggestions to a request. They appear in the Sideboard app for the user to keep or dismiss. Duplicates and already-saved products are skipped.',
          inputSchema: z.object({
            request_id: z.string().uuid(),
            suggestions: z
              .array(
                z.object({
                  url: httpUrl.describe('Product page URL you opened and verified'),
                  title: z.string().min(1).max(500),
                  retailer: z.string().max(200).optional(),
                  price: z.number().nonnegative().optional(),
                  currency: z.string().length(3).optional(),
                  image_url: httpUrl.optional(),
                  reason: z.string().min(1).max(2000).describe('One sentence on why it fits, referring to the saved items or profile'),
                }),
              )
              .min(1)
              .max(25),
          }),
        },
        async ({ request_id, suggestions }: { request_id: string; suggestions: any[] }) => {
          const { data: r } = await supabase.from('suggestion_requests').select('id').eq('id', request_id).maybeSingle();
          if (!r) throw new Error('Request not found');
          const { data: have } = await supabase.from('items').select('url_normalized').limit(5000);
          const { data: prev } = await supabase.from('suggestions').select('url_normalized').limit(5000);
          const seen = new Set([...(have ?? []), ...(prev ?? [])].map((x: any) => x.url_normalized));
          const fresh: any[] = [];
          const skipped: string[] = [];
          for (const s of suggestions) {
            const n = normalizeUrl(s.url);
            if (seen.has(n)) {
              skipped.push(s.url);
              continue;
            }
            seen.add(n);
            fresh.push({ ...s, n });
          }
          // re-check each page (in parallel): refuse dead links, fill missing image/title/price
          const checks = await Promise.all(fresh.map((s) => checkPage(s.url)));
          const rows: any[] = [];
          const refused: { url: string; why: string }[] = [];
          let filledImages = 0;
          fresh.forEach((s, i) => {
            const c = checks[i];
            if (c.status === 404 || c.status === 410) {
              refused.push({ url: s.url, why: `page not found (HTTP ${c.status}); find a working page instead` });
              return;
            }
            const d = c.data;
            const image = s.image_url ?? d?.image ?? null;
            if (!s.image_url && d?.image) filledImages++;
            const price = s.price ?? d?.price ?? null;
            rows.push({
              request_id,
              url: s.url,
              url_normalized: s.n,
              title: s.title || d?.title,
              retailer: s.retailer ?? d?.retailer ?? null,
              price,
              currency: price == null ? null : (s.currency ?? d?.currency ?? 'USD').toUpperCase(),
              image_url: image,
              reason: s.reason,
            });
          });
          if (rows.length) {
            const { error } = await supabase.from('suggestions').insert(rows);
            if (error) throw new Error(error.message);
          }
          return text({
            added: rows.length,
            refused_dead_links: refused,
            skipped_as_duplicates: skipped,
            images_filled_from_page: filledImages,
            still_missing_image: rows.filter((r) => !r.image_url).map((r) => r.url),
            note: refused.length ? 'Replace the refused links with working product pages (call add_suggestions again).' : undefined,
          });
        },
      );

      server.registerTool(
        'complete_request',
        {
          description: 'Marks a suggestion request as done (or failed), with a note for the user. For compare requests the note holds the full comparison.',
          inputSchema: z.object({ request_id: z.string().uuid(), note: z.string().max(12000), failed: z.boolean().default(false) }),
        },
        async ({ request_id, note, failed }: { request_id: string; note: string; failed: boolean }) => {
          const { data, error } = await supabase
            .from('suggestion_requests')
            .update({ status: failed ? 'failed' : 'done', result_note: note, completed_at: new Date().toISOString() })
            .eq('id', request_id)
            .select('id');
          if (error) throw new Error(error.message);
          if (!data?.length) throw new Error('Request not found');
          return text('Request completed. The user will see the results in Sideboard > Suggestions.');
        },
      );

      return server;
    });
    return handler.fetch(req);
  }),
);
