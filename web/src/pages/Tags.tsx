import { useMemo, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';

/** Spec T1–T4: list with counts, rename, merge, delete. */
export function TagsPage({ data }: { data: AppData }) {
  const { tags, items, reload } = data;
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [mergeFrom, setMergeFrom] = useState<string | null>(null);
  const [mergeTo, setMergeTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const counts = useMemo(() => {
    const c = new Map<string, number>();
    for (const i of items) for (const t of i.tag_ids) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  }, [items]);
  const sorted = [...tags].sort((a, b) => a.name.localeCompare(b.name));

  const run = async (fn: () => PromiseLike<unknown>) => {
    setBusy(true);
    setErr(null);
    try {
      await fn();
      await reload();
      setEditing(null);
      setMergeFrom(null);
    } catch (e: any) {
      const m = String(e?.message ?? e);
      setErr(/duplicate|unique/i.test(m) ? 'A tag with that name already exists. Use Merge instead.' : m);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="narrow">
      <h1>Tags</h1>
      {err && <p className="banner err small">{err}</p>}
      {sorted.length === 0 && <p className="muted">No tags yet. Tags are created when you save items.</p>}
      <table className="simple panel">
        <tbody>
          {sorted.map((t) => (
            <tr key={t.id}>
              <td>
                {editing === t.id ? (
                  <form
                    style={{ display: 'flex', gap: 4 }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      const n = name.trim().replace(/\s+/g, ' ');
                      if (n && n !== t.name) run(() => db.from('tags').update({ name: n }).eq('id', t.id).then((r) => { if (r.error) throw r.error; }));
                      else setEditing(null);
                    }}
                  >
                    <input autoFocus value={name} onChange={(e) => setName(e.target.value)} />
                    <button disabled={busy}>Save</button>
                    <button type="button" onClick={() => setEditing(null)}>Cancel</button>
                  </form>
                ) : mergeFrom === t.id ? (
                  <form
                    style={{ display: 'flex', gap: 4, alignItems: 'center' }}
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (mergeTo) run(() => db.rpc('merge_tags', { src: t.id, dst: mergeTo }).then((r) => { if (r.error) throw r.error; }));
                    }}
                  >
                    <span>Merge <strong>{t.name}</strong> into</span>
                    <select value={mergeTo} onChange={(e) => setMergeTo(e.target.value)} style={{ width: 'auto' }}>
                      <option value="">choose…</option>
                      {sorted.filter((x) => x.id !== t.id).map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
                    </select>
                    <button disabled={busy || !mergeTo}>Merge</button>
                    <button type="button" onClick={() => setMergeFrom(null)}>Cancel</button>
                  </form>
                ) : (
                  <a href={`#/`} onClick={() => localStorage.setItem('sl-library', JSON.stringify({ ...JSON.parse(localStorage.getItem('sl-library') ?? '{}'), tags: [t.id], match: 'all' }))}>
                    {t.name}
                  </a>
                )}
              </td>
              <td className="muted" style={{ width: 60, textAlign: 'right' }}>{counts.get(t.id) ?? 0}</td>
              <td style={{ width: 230, textAlign: 'right', whiteSpace: 'nowrap' }}>
                <button className="small" onClick={() => { setEditing(t.id); setName(t.name); setMergeFrom(null); }}>Rename</button>{' '}
                <button className="small" onClick={() => { setMergeFrom(t.id); setMergeTo(''); setEditing(null); }}>Merge</button>{' '}
                <button
                  className="small danger"
                  onClick={() => {
                    if (confirm(`Delete tag "${t.name}"? ${counts.get(t.id) ?? 0} item(s) lose this tag; the items stay.`))
                      run(() => db.from('tags').delete().eq('id', t.id).then((r) => { if (r.error) throw r.error; }));
                  }}
                >
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small muted">Click a tag name to see its items in the library.</p>
    </div>
  );
}
