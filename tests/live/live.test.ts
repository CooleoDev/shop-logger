// Live end-to-end checks against the real Supabase project. Runs only when SL_TEST_PW is set
// (GitHub Actions "Live tests" workflow, manual trigger) and uses throwaway test accounts.
import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import {
  deleteItems, ensureTags, fetchMeta, findByUrl, getItem, listItems, listTags, makeClient,
  signedUrls, storeImage, updateItem, uploadMedia, upsertItem, setItemTags,
} from '../../shared/db';

const PW = process.env.SL_TEST_PW;
const memory = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
};

describe.skipIf(!PW)('live backend', () => {
  const a = makeClient(memory());
  const b = makeClient(memory());
  let uidA = '';
  let itemId = '';
  void JSZip;

  it('signs in with a password', async () => {
    const { data, error } = await a.auth.signInWithPassword({ email: 'sl-test-a@example.com', password: PW! });
    expect(error).toBeNull();
    uidA = data.user!.id;
    const r = await b.auth.signInWithPassword({ email: 'sl-test-b@example.com', password: PW! });
    expect(r.error).toBeNull();
  });

  it('saves an item with tags and detects duplicates by normalized URL', async () => {
    const tags = await ensureTags(a, ['sconce', 'bathroom', 'Colby Cabins'], await listTags(a));
    const item = await upsertItem(a, { url: 'https://www.example-shop.com/p/sconce?utm_source=x', title: 'Test sconce', price_at_save: 189, currency: 'USD', capture_source: 'extension' }, tags.map((t) => t.id));
    itemId = item.id;
    expect(item.tag_ids).toHaveLength(3);
    expect(item.url_normalized).toBe('https://example-shop.com/p/sconce');
    const dup = await findByUrl(a, 'https://example-shop.com/p/sconce/');
    expect(dup?.id).toBe(item.id);
    const again = await upsertItem(a, { url: 'https://example-shop.com/p/sconce', status: 'wishlist' }, [tags[0].id]);
    expect(again.id).toBe(item.id);
    expect(again.status).toBe('wishlist');
    expect(again.tag_ids).toEqual([tags[0].id]);
    const same = await ensureTags(a, ['SCONCE'], await listTags(a));
    expect(same[0].id).toBe(tags[0].id);
  });

  it('stores a snapshot privately and serves it through a signed URL', async () => {
    const jpeg = Uint8Array.from(atob('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////wgALCAABAAEBAREA/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQABPxA='), (c) => c.charCodeAt(0));
    const path = `${uidA}/snapshots/${itemId}.jpg`;
    await uploadMedia(a, path, new Blob([jpeg], { type: 'image/jpeg' }));
    await updateItem(a, itemId, { snapshot_path: path });
    const urls = await signedUrls(a, [path]);
    expect(urls[path]).toMatch(/^https:\/\//);
    expect((await fetch(urls[path])).status).toBe(200);
    const usage = await a.rpc('storage_usage');
    expect(Number(usage.data)).toBeGreaterThan(0);
  });

  it('fetches product details server-side and copies the image', async () => {
    const m = await fetchMeta(a, 'https://www.allbirds.com/products/mens-tree-runners');
    console.log('fetch-meta result:', JSON.stringify(m));
    expect(m.title).toBeTruthy();
    if (m.image) {
      await storeImage(a, itemId, m.image);
      const it2 = await getItem(a, itemId);
      console.log('image_path:', it2?.image_path);
      expect(it2?.image_path).toMatch(new RegExp(`^${uidA}/images/`));
    }
  });

  it('merges tags', async () => {
    const tags = await ensureTags(a, ['sconces'], await listTags(a));
    await setItemTags(a, itemId, [...(await getItem(a, itemId))!.tag_ids, tags[0].id]);
    const sconce = (await listTags(a)).find((t) => t.name === 'sconce')!;
    const { error } = await a.rpc('merge_tags', { src: tags[0].id, dst: sconce.id });
    expect(error).toBeNull();
    const item = await getItem(a, itemId);
    expect(item!.tag_ids).toEqual([sconce.id]);
  });

  it("keeps each user's data private", async () => {
    expect(await listItems(b)).toHaveLength(0);
    expect(await listTags(b)).toHaveLength(0);
    const up = await b.storage.from('media').upload(`${uidA}/snapshots/evil.jpg`, new Blob(['x'], { type: 'image/jpeg' }));
    expect(up.error).not.toBeNull();
    const del = await b.from('items').delete().eq('id', itemId).select();
    expect(del.data ?? []).toHaveLength(0);
    expect(await getItem(a, itemId)).not.toBeNull();
    const anon = makeClient(memory());
    expect((await anon.from('items').select('id')).data ?? []).toHaveLength(0);
  });

  it('cleans up', async () => {
    const item = await getItem(a, itemId);
    await deleteItems(a, [item!]);
    for (const t of await listTags(a)) await a.from('tags').delete().eq('id', t.id);
    expect(await listItems(a)).toHaveLength(0);
  });
});
