import { useEffect, useRef, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';
import { fetchMeta, findByUrl, metaDetails, storeImage, type CaptureSource, type Details, type Item } from '../../../shared/db';
import { domainOf } from '../../../shared/normalize';
import { ItemForm, emptyForm, type FormValues } from '../../../shared/ui/ItemForm';
import { formFromItem, saveForm } from '../../../shared/ui/formSave';

const SOURCE: Record<string, CaptureSource> = { android: 'android_share', ios: 'ios_shortcut' };

/** Spec C8–C11: Add screen for shared and pasted links. */
export function AddPage({ data, query }: { data: AppData; query: URLSearchParams }) {
  const initialUrl = query.get('url') ?? '';
  const source: CaptureSource = SOURCE[query.get('src') ?? ''] ?? 'manual';
  const [url, setUrl] = useState(initialUrl);
  const [v, setV] = useState<FormValues | null>(null);
  const [existing, setExisting] = useState<Item | null>(null);
  const [phase, setPhase] = useState<'input' | 'loading' | 'form' | 'saved'>(initialUrl ? 'loading' : 'input');
  const [note, setNote] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [details, setDetails] = useState<Details | null>(null);
  const started = useRef('');

  const load = async (target: string) => {
    if (!/^https?:\/\//i.test(target.trim())) {
      setErr('Enter a full link starting with https://');
      setPhase('input');
      return;
    }
    started.current = target;
    setErr(null);
    setNote(null);
    setPhase('loading');
    try {
      const dup = await findByUrl(db, target);
      if (dup) {
        setExisting(dup);
        setV(formFromItem(dup, data.tags));
        setPhase('form');
        return;
      }
      setExisting(null);
      const m = await fetchMeta(db, target);
      setDetails(metaDetails(m));
      const f = emptyForm(target.trim());
      f.title = m.title ?? domainOf(target);
      f.retailer = m.retailer ?? '';
      f.image_url = m.image ?? '';
      f.price = m.price == null ? '' : String(m.price);
      f.currency = m.currency ?? '';
      if (!m.ok) setNote("The site didn't share its product details. Fill in what you need; the link and tags are enough to save.");
      setV(f);
      setPhase('form');
    } catch (e: any) {
      setErr(String(e?.message ?? e));
      setV({ ...emptyForm(target.trim()), title: domainOf(target) });
      setPhase('form');
    }
  };

  useEffect(() => {
    if (initialUrl && started.current !== initialUrl) load(initialUrl);
  }, [initialUrl]);

  if (phase === 'saved')
    return (
      <div className="narrow panel">
        <h2 className="ok">Saved ✓</h2>
        <p>{v?.title}</p>
        <div className="btnrow">
          <a href="#/">View library</a>
          <button
            onClick={() => {
              setUrl('');
              setV(null);
              setPhase('input');
              location.hash = '#/add';
            }}
          >
            Add another
          </button>
        </div>
        {source !== 'manual' && <p className="small muted" style={{ marginTop: 8 }}>You can close this window and go back to the store.</p>}
      </div>
    );

  return (
    <div className="narrow">
      <h1>{existing ? 'Already saved' : 'Add a product'}</h1>
      {phase !== 'form' && (
        <form
          className="form panel"
          onSubmit={(e) => {
            e.preventDefault();
            location.hash = `#/add?url=${encodeURIComponent(url.trim())}`;
          }}
        >
          <label>
            Product link
            <input type="url" required autoFocus value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </label>
          <button className="primary" disabled={phase === 'loading'}>
            {phase === 'loading' ? <><span className="spinner" /> Getting details…</> : 'Continue'}
          </button>
          {err && <p className="err small">{err}</p>}
        </form>
      )}
      {phase === 'form' && v && (
        <form
          className="panel"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr(null);
            try {
              const saved = await saveForm(db, v, [...data.tags], existing?.capture_source ?? source, details);
              if (saved.image_url && !saved.image_path) storeImage(db, saved.id, saved.image_url).then(() => data.reload());
              setPhase('saved');
              data.reload();
            } catch (e: any) {
              setErr(String(e?.message ?? e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {existing && (
            <p className="banner warn small">Already saved on {new Date(existing.created_at).toLocaleDateString()}. Changes update the existing item.</p>
          )}
          {note && <p className="banner small">{note}</p>}
          <div className="split">
            {v.image_url ? <img src={v.image_url} alt="" referrerPolicy="no-referrer" /> : <div className="noimg" style={{ height: 160 }}>No image</div>}
            <ItemForm values={v} onChange={setV} allTags={data.tags} showUrl compact autoFocusTags />
          </div>
          <div className="btnrow">
            <button className="primary" disabled={busy}>{busy ? <span className="spinner" /> : existing ? 'Save changes' : 'Save'}</button>
            <a href="#/">Cancel</a>
            {err && <span className="err small">{err}</span>}
          </div>
        </form>
      )}
    </div>
  );
}
