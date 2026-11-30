import { useRef, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';
import { detailsPatch, ensureTags, fetchMeta, metaDetails, setItemTags, storeImage, updateItem } from '../../../shared/db';
import { domainOf, normalizeUrl } from '../../../shared/normalize';
const importer = () => import('../../../shared/importUrls');

/** Spec I1, I2: one-time import of the old URL document. */
export function ImportPage({ data }: { data: AppData }) {
  const [text, setText] = useState('');
  const [found, setFound] = useState<string[] | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; failed: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const stop = useRef(false);

  const known = new Set(data.items.map((i) => i.url_normalized));
  const fresh = (found ?? []).filter((u) => !known.has(normalizeUrl(u)));

  const run = async () => {
    setRunning(true);
    setErr(null);
    stop.current = false;
    const list = fresh;
    setProgress({ done: 0, total: list.length, failed: 0 });
    try {
      const [tag] = await ensureTags(db, ['imported'], [...data.tags]);
      // 1) create all items quickly so nothing is lost if the page is closed
      const created: { id: string; url: string }[] = [];
      for (let i = 0; i < list.length; i += 100) {
        const rows = list.slice(i, i + 100).map((url) => ({
          url, url_normalized: normalizeUrl(url), title: domainOf(url), capture_source: 'import', status: 'candidate',
        }));
        const { data: ins, error } = await db.from('items').upsert(rows, { onConflict: 'user_id,url_normalized', ignoreDuplicates: true }).select('id,url');
        if (error) throw error;
        created.push(...(ins ?? []));
      }
      for (const c of created) await setItemTags(db, c.id, [tag.id]);
      // 2) fill details one at a time
      let failed = 0;
      for (let i = 0; i < created.length; i++) {
        if (stop.current) break;
        const c = created[i];
        const m = await fetchMeta(db, c.url);
        if (m.ok) {
          await updateItem(db, c.id, {
            title: m.title ?? domainOf(c.url), retailer: m.retailer, image_url: m.image, price_at_save: m.price, currency: m.price == null ? null : m.currency,
            ...(detailsPatch(metaDetails(m)) as any),
          });
          if (m.image) await storeImage(db, c.id, m.image);
        } else failed++;
        setProgress({ done: i + 1, total: created.length, failed });
      }
      await data.reload();
    } catch (e: any) {
      setErr(String(e?.message ?? e));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="narrow">
      <h1>Import links</h1>
      <div className="panel form">
        <p className="small">Upload your old shopping document (.docx, .txt, .csv, .html) or paste text containing links. Screenshots in the document are not imported.</p>
        <input
          type="file"
          accept=".docx,.txt,.csv,.md,.html,.htm"
          onChange={async (e) => {
            const f = e.target.files?.[0];
            if (!f) return;
            try {
              setFound(await (await importer()).urlsFromFile(f.name, await f.arrayBuffer()));
            } catch (x: any) {
              setErr(`Could not read the file: ${x?.message ?? x}`);
            }
          }}
        />
        <label>
          Or paste
          <textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder="Paste links or a whole document here" />
        </label>
        <button onClick={async () => setFound((await importer()).urlsFromText(text))} disabled={!text.trim()}>Find links in pasted text</button>
      </div>
      {found && (
        <div className="panel">
          <p>
            Found <strong>{found.length}</strong> link(s): <strong>{fresh.length}</strong> new, {found.length - fresh.length} already saved.
          </p>
          <p className="small muted">New items get the tag "imported" and status Candidate. Titles, images and prices are then fetched one by one; some retailers block this, and those items keep just the link.</p>
          <div className="btnrow">
            <button className="primary" onClick={run} disabled={running || !fresh.length}>Import {fresh.length}</button>
            {running && <button onClick={() => (stop.current = true)}>Stop fetching details</button>}
          </div>
        </div>
      )}
      {progress && (
        <div className="panel">
          <div className="progress"><div style={{ width: `${progress.total ? (100 * progress.done) / progress.total : 100}%` }} /></div>
          <p className="small">
            {progress.done} of {progress.total} processed{progress.failed ? `, ${progress.failed} without details` : ''}.
            {!running && progress.done >= progress.total && <> Done. <a href="#/">Open the library</a> and filter by tag "imported" to tag them.</>}
          </p>
          <p className="small muted">Keep this page open while it runs.</p>
        </div>
      )}
      {err && <p className="banner err small">{err}</p>}
    </div>
  );
}
