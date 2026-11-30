import { useEffect, useState } from 'react';
import { db } from '../db';
import { deleteItems, detailsPatch, fetchMeta, metaDetails, signedUrls, storeImage, updateItem, type Item, type Tag } from '../../../shared/db';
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
  const [refreshing, setRefreshing] = useState(false);
  const [refreshMsg, setRefreshMsg] = useState<string | null>(null);

  const refresh = async () => {
    setRefreshing(true);
    setRefreshMsg(null);
    try {
      const m = await fetchMeta(db, item.url);
      const patch: Record<string, unknown> = detailsPatch(metaDetails(m));
      if (!item.title && m.title) patch.title = m.title;
      if (!item.image_url && m.image) patch.image_url = m.image;
      if (item.price_at_save == null && m.price != null) {
        patch.price_at_save = m.price;
        patch.currency = m.currency;
      }
      if (!Object.keys(patch).length) {
        setRefreshMsg(m.error ? `The store blocked the request (${m.error}). Open the page in desktop Chrome and click Save in the extension instead.` : 'No additional details found on the page.');
        return;
      }
      await updateItem(db, item.id, patch as any);
      if (patch.image_url && !item.image_path) await storeImage(db, item.id, patch.image_url as string);
      setRefreshMsg('Details updated.');
      await onChanged();
    } catch (e: any) {
      setRefreshMsg(String(e?.message ?? e));
    } finally {
      setRefreshing(false);
    }
  };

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
        <h3 style={{ marginTop: 16 }}>Product details</h3>
        {item.description && <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{item.description}</p>}
        {Object.keys(item.specs ?? {}).length > 0 && (
          <table className="simple small" style={{ marginBottom: 8 }}>
            <tbody>
              {Object.entries(item.specs).map(([k, v]) => (
                <tr key={k}>
                  <td className="muted" style={{ width: 140, textTransform: 'capitalize' }}>{k}</td>
                  <td>{v}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!item.description && !Object.keys(item.specs ?? {}).length && <p className="small muted">No product details saved yet.</p>}
        <div className="btnrow" style={{ marginTop: 4 }}>
          <button className="small" onClick={refresh} disabled={refreshing}>{refreshing ? <span className="spinner" /> : 'Refresh details'}</button>
          <span className="small muted">
            {item.details_at ? `Details saved ${new Date(item.details_at).toLocaleDateString()}` : ''}
          </span>
          {refreshMsg && <span className="small">{refreshMsg}</span>}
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
