import { useEffect, useState } from 'react';
import { db } from '../db';
import { deleteItems, signedUrls, storeImage, updateItem, type Item, type Tag } from '../../../shared/db';
import { ItemForm, type FormValues } from '../../../shared/ui/ItemForm';
import { formFromItem, saveForm } from '../../../shared/ui/formSave';

/** Spec L7: edit all fields and tags, view the full-page snapshot, delete. */
export function ItemDetail({ item, tags, onClose, onChanged, onDeleted }: {
  item: Item; tags: Tag[]; onClose: () => void; onChanged: () => Promise<void>; onDeleted: () => Promise<void>;
}) {
  const [v, setV] = useState<FormValues>(() => formFromItem(item, tags));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [zoom, setZoom] = useState(false);

  useEffect(() => {
    const paths = [item.image_path, item.snapshot_path].filter(Boolean) as string[];
    if (paths.length) signedUrls(db, paths).then(setUrls);
  }, [item.image_path, item.snapshot_path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    addEventListener('keydown', onKey);
    return () => removeEventListener('keydown', onKey);
  }, [onClose]);

  const img = (item.image_path && urls[item.image_path]) || item.image_url || '';
  const snap = item.snapshot_path ? urls[item.snapshot_path] : '';

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="drawer" role="dialog" aria-label="Item details">
        <div className="btnrow" style={{ marginTop: 0, justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Item details</h2>
          <button onClick={onClose}>Close</button>
        </div>
        <div className="split" style={{ marginTop: 10 }}>
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            {img ? <img src={img} alt="" referrerPolicy="no-referrer" /> : <div className="noimg" style={{ height: 160 }}>No image</div>}
          </a>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              setBusy(true);
              setErr(null);
              try {
                if (v.url.trim() !== item.url) await updateItem(db, item.id, { url: v.url.trim() });
                const s = await saveForm(db, v, [...tags], item.capture_source);
                if (s.image_url && s.image_url !== item.image_url) await storeImage(db, s.id, s.image_url);
                setSaved(true);
                await onChanged();
              } catch (e: any) {
                setErr(String(e?.message ?? e));
              } finally {
                setBusy(false);
              }
            }}
          >
            <ItemForm values={v} onChange={(x) => { setV(x); setSaved(false); }} allTags={tags} showUrl />
            <div className="btnrow">
              <button className="primary" disabled={busy}>{busy ? <span className="spinner" /> : 'Save changes'}</button>
              <a href={item.url} target="_blank" rel="noopener noreferrer">Open product page ↗</a>
              {saved && <span className="ok small">Saved</span>}
              {err && <span className="err small">{err}</span>}
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="danger"
                onClick={async () => {
                  if (!confirm('Delete this item, its image and snapshot?')) return;
                  await deleteItems(db, [item]);
                  await onDeleted();
                }}
              >
                Delete
              </button>
            </div>
            <p className="small muted" style={{ marginTop: 8 }}>
              Saved {new Date(item.created_at).toLocaleString()} via {item.capture_source.replace('_', ' ')}.
            </p>
          </form>
        </div>
        <h3 style={{ marginTop: 16 }}>Page snapshot</h3>
        {item.snapshot_path ? (
          snap ? (
            <>
              <button className="small" onClick={() => setZoom((z) => !z)}>{zoom ? 'Fit width' : 'Zoom 2×'}</button>
              <div className={`snap ${zoom ? 'zoom' : ''}`} style={{ marginTop: 6 }}>
                <img src={snap} alt="Full-page snapshot" />
              </div>
            </>
          ) : (
            <span className="spinner" />
          )
        ) : (
          <p className="banner small">
            No snapshot yet. Open this product page in desktop Chrome and click the Shop Logger icon; it will show a
            "Capture snapshot" button.
          </p>
        )}
      </div>
    </div>
  );
}
