// Shop Logger connector (MCP server). Proof-of-concept: read-only tools.
// Every request runs as the signed-in Shop Logger user (OAuth via Supabase Auth), so row-level
// security limits each AI assistant to that user's own items.
import { createMcpHandler, McpServer } from 'npm:@modelcontextprotocol/server@^2.4.0';
import { pipeline } from 'npm:@supabase/middleware@1';
import { withOAuthProtectedResource, withSupabase } from 'npm:@supabase/server@1';
import { z } from 'npm:zod@^4.3.6';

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
  description: r.description ? (full ? r.description : r.description.slice(0, 600)) : undefined,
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

Deno.serve(
  pipeline([withOAuthProtectedResource(), withSupabase({ auth: 'user' })], async (req: Request, ctx: any) => {
    const supabase = ctx.supabase;
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'shop-logger', version: '0.1.0' });

      server.registerTool(
        'whoami',
        {
          description: 'Shows which Shop Logger account this connection uses and how many items it has.',
          inputSchema: z.object({}),
          annotations: { readOnlyHint: true },
        },
        async () => {
          const { data: u } = await supabase.auth.getUser();
          const { count } = await supabase.from('items').select('id', { count: 'exact', head: true });
          return text({ email: u?.user?.email ?? null, items: count ?? 0 });
        },
      );

      server.registerTool(
        'list_tags',
        {
          description: "Lists the user's Shop Logger tags with how many saved items carry each one.",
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
            'Lists saved products (products the user is considering or has bought), optionally filtered by tag and status. ' +
            'Status meaning: purchased and wishlist = strong likes, candidate = considering, rejected = not this. ' +
            'Notes are the user\'s own comments and take priority.',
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

      return server;
    });
    return handler.fetch(req);
  }),
);
