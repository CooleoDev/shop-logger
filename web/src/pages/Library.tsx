import { useEffect, useMemo, useState } from 'react';
import type { AppData } from '../main';
import { db } from '../db';
import {
  STATUSES, deleteItems, ensureTags, formatPrice, setItemTags, setTab, statusLabel, updateItem,
  type Item, type Status, type Tag,
} from '../../../shared/db';
import { itemsToCsv } from '../../../shared/csv';
import { imgSrc, useImageUrls } from '../useImages';
import { ItemDetail } from '../components/ItemDetail';
import { AskAI } from '../components/AskAI';

type SortKey = 'date' | 'title' | 'retailer' | 'price';
interface Prefs {
  view: 'grid' | 'table';
  match: 'all' | 'any';
  sort: SortKey;
  dir: 1 | -1;
  group: boolean;
  status: '' | Status;
  tags: string[];
  q: string;
  /** Active tab: a tag id, or '' for All items. */
  tab: string;
}
const DEFAULT: Prefs = { view: 'grid', match: 'all', sort: 'date', dir: -1, group: false, status: '', tags: [], q: '', tab: '' };

function loadPrefs(): Prefs {
  try {
    return { ...DEFAULT, ...JSON.parse(localStorage.getItem('sl-library') ?? '{}') };
  } catch {
    return DEFAULT;
  }
}

export function Library({ data, query, onRequestCreated }: { data: AppData; query: URLSearchParams; onRequestCreated?: () => void }) {
  const { items, tags, loading, error, reload } = data;
  const [p, setP] = useState<Prefs>(loadPrefs);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(query.get('item'));
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const set = (patch: Partial<Prefs>) => setP((x) => ({ ...x, ...patch }));
  useEffect(() => {
    try {
      localStorage.setItem('sl-library', JSON.stringify(p));
    } catch {}
  }, [p]);

  const tagName = useMemo(() => new Map(tags.map((t) => [t.id, t.name])), [tags]);
  const tabTags = useMemo(
    () => tags.filter((t) => t.tab_order != null).sort((a, b) => a.tab_order! - b.tab_order! || a.name.localeCompare(b.name)),
    [tags],
  );
  const tab = tabTags.some((t) => t.id === p.tab) ? p.tab : '';
  const inTab = useMemo(() => (tab ? items.filter((i) => i.tag_ids.includes(tab)) : items), [items, tab]);
  const allCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const i of items) for (const t of i.tag_ids) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  }, [items]);
  const tagCounts = useMemo(() => {
    const c = new Map<string, number>();
    for (const i of inTab) for (const t of i.tag_ids) c.set(t, (c.get(t) ?? 0) + 1);
    return c;
  }, [inTab]);
  // inside a tab, only offer the tags its items carry
  const chipTags = tab ? tags.filter((t) => t.id !== tab && tagCounts.has(t.id)) : tags;
  const activeTags = p.tags.filter((id) => tagName.has(id) && id !== tab);

  const filtered = useMemo(() => {
    const q = p.q.trim().toLowerCase();
    let out = inTab.filter((i) => {
      if (p.status && i.status !== p.status) return false;
      if (activeTags.length) {
        const has = (id: string) => i.tag_ids.includes(id);
        if (p.match === 'all' ? !activeTags.every(has) : !activeTags.some(has)) return false;
      }
      if (q) {
        const hay = [i.title, i.retailer, i.notes, i.url, i.description, ...Object.values(i.specs ?? {}), ...i.tag_ids.map((t) => tagName.get(t))].join(' ').toLowerCase();
        if (!q.split(/\s+/).every((w) => hay.includes(w))) return false;
      }
      return true;
    });
    const key = (i: Item): string | number =>
      p.sort === 'date' ? i.created_at : p.sort === 'price' ? i.price_at_save ?? -1 : ((p.sort === 'title' ? i.title : i.retailer) ?? '').toLowerCase();
    out = [...out].sort((a, b) => {
      const ka = key(a), kb = key(b);
      return (ka < kb ? -1 : ka > kb ? 1 : 0) * p.dir;
    });
    return out;
  }, [inTab, p, tagName]);

  const imgs = useImageUrls(filtered);
  const selected = items.filter((i) => sel.has(i.id));
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });

  const bulk = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
      await reload();
    } catch (e: any) {
      alert(String(e?.message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = (list: Item[]) => {
    const blob = new Blob([itemsToCsv(list, tags)], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `sideboard-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const renderList = (list: Item[]) =>
    p.view === 'grid' ? (
      <div className="grid">
        {list.map((i) => (
          <Card key={i.id} item={i} src={imgSrc(i, imgs)} tagName={tagName} selected={sel.has(i.id)} onToggle={toggle} onOpen={setOpenId} />
        ))}
      </div>
    ) : (
      <ItemTable list={list} imgs={imgs} tagName={tagName} sel={sel} toggle={toggle} onOpen={setOpenId} p={p} set={set} />
    );

  const groups = useMemo(() => {
    if (!p.group) return [];
    const byTag = new Map<string, Item[]>();
    const untagged: Item[] = [];
    for (const i of filtered) {
      if (!i.tag_ids.length) untagged.push(i);
      for (const t of i.tag_ids) byTag.set(t, [...(byTag.get(t) ?? []), i]);
    }
    const g = [...byTag.entries()]
      .map(([id, list]) => ({ id, name: tagName.get(id) ?? '?', list }))
      .sort((a, b) => a.name.localeCompare(b.name));
    if (untagged.length) g.push({ id: '__none', name: 'Untagged', list: untagged });
    return g;
  }, [filtered, p.group, tagName]);

  const openItem = items.find((i) => i.id === openId) ?? null;

  const openTab = async (name: string) => {
    const [t] = await ensureTags(db, [name], [...tags]);
    if (t.tab_order == null) await setTab(db, t.id, Math.max(0, ...tabTags.map((x) => x.tab_order ?? 0)) + 1);
    await reload();
    set({ tab: t.id, tags: [] });
    setSel(new Set());
  };
  const closeTab = async (id: string) => {
    await setTab(db, id, null);
    if (tab === id) set({ tab: '', tags: [] });
    await reload();
  };

  return (
    <div>
      <Tabs
        tabs={tabTags}
        active={tab}
        counts={allCounts}
        total={items.length}
        otherTags={tags.filter((t) => t.tab_order == null)}
        onSelect={(id) => { set({ tab: id, tags: [] }); setSel(new Set()); }}
        onOpen={(name) => openTab(name).catch((e) => alert(String(e?.message ?? e)))}
        onClose={(id) => closeTab(id).catch((e) => alert(String(e?.message ?? e)))}
      />
      <div className="toolbar">
        <input type="search" placeholder="Search title, retailer, notes, tags" value={p.q} onChange={(e) => set({ q: e.target.value })} />
        <select value={p.status} onChange={(e) => set({ status: e.target.value as Prefs['status'] })} aria-label="Status filter">
          <option value="">All statuses</option>
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value}>{s.label}</option>
          ))}
        </select>
        <select
          value={`${p.sort}:${p.dir}`}
          onChange={(e) => {
            const [sort, dir] = e.target.value.split(':');
            set({ sort: sort as SortKey, dir: Number(dir) as 1 | -1 });
          }}
          aria-label="Sort"
        >
          <option value="date:-1">Newest first</option>
          <option value="date:1">Oldest first</option>
          <option value="title:1">Title A–Z</option>
          <option value="retailer:1">Retailer A–Z</option>
          <option value="price:1">Price low–high</option>
          <option value="price:-1">Price high–low</option>
        </select>
        <span className="sep" />
        <label className="small"><input type="checkbox" style={{ width: 'auto' }} checked={p.group} onChange={(e) => set({ group: e.target.checked })} /> Group by tag</label>
        <button onClick={() => set({ view: p.view === 'grid' ? 'table' : 'grid' })}>{p.view === 'grid' ? 'Table view' : 'Grid view'}</button>
        <span className="sep" />
        <button onClick={() => exportCsv(filtered)} disabled={!filtered.length}>Export CSV ({filtered.length})</button>
        <button className="primary" onClick={() => setAsking(true)} disabled={!items.length} title="Ask your AI assistant about the checked items, or the items matching the selected tags">Ask AI</button>
        <button onClick={() => reload()} disabled={loading}>{loading ? <span className="spinner" /> : 'Refresh'}</button>
      </div>

      <div className="tagbar">
        <span className="small muted">Tags</span>
        <button className="chip" onClick={() => set({ match: p.match === 'all' ? 'any' : 'all' })} title="How multiple selected tags combine">
          match: {p.match === 'all' ? 'ALL' : 'ANY'}
        </button>
        {[...chipTags]
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((t) => (
            <button
              key={t.id}
              className={`chip ${activeTags.includes(t.id) ? 'chip-on' : ''}`}
              onClick={() => set({ tags: activeTags.includes(t.id) ? activeTags.filter((x) => x !== t.id) : [...activeTags, t.id] })}
            >
              {t.name} <span className="muted">{tagCounts.get(t.id) ?? 0}</span>
            </button>
          ))}
        {activeTags.length > 0 && (
          <button className="link small" onClick={() => set({ tags: [] })}>clear</button>
        )}
      </div>

      {sel.size > 0 && (
        <BulkBar
          count={sel.size}
          tags={tags}
          busy={busy}
          onClear={() => setSel(new Set())}
          onSelectAll={() => setSel(new Set(filtered.map((i) => i.id)))}
          onAddTag={(name) =>
            bulk(async () => {
              const [t] = await ensureTags(db, [name], [...tags]);
              for (const i of selected) await setItemTags(db, i.id, [...new Set([...i.tag_ids, t.id])]);
            })
          }
          onRemoveTag={(id) => bulk(async () => {
            for (const i of selected) if (i.tag_ids.includes(id)) await setItemTags(db, i.id, i.tag_ids.filter((x) => x !== id));
          })}
          onStatus={(s) => bulk(async () => {
            for (const i of selected) await updateItem(db, i.id, { status: s });
          })}
          onDelete={() => {
            if (!confirm(`Delete ${sel.size} item(s)? This also deletes their saved images and snapshots.`)) return;
            bulk(async () => {
              await deleteItems(db, selected);
              setSel(new Set());
            });
          }}
          onExport={() => exportCsv(selected)}
        />
      )}

      {error && <p className="banner err">Could not load: {error}</p>}
      {!loading && items.length === 0 && (
        <div className="panel">
          <h2>No items yet</h2>
          <p>Save a product with the Chrome extension, the Share menu on your phone, or <a href="#/add">add a link</a>. See <a href="#/help">Help</a> for setup.</p>
        </div>
      )}
      {tab && inTab.length === 0 && (
        <div className="panel small">
          This tab is empty. To add items, tag them <strong>{tagName.get(tab)}</strong>: check items in <em>All items</em> and use <em>Add tag</em>, or pick the tag when you save a product.
        </div>
      )}
      {inTab.length > 0 && filtered.length === 0 && <p className="muted">No items match these filters.</p>}
      <p className="small muted">{filtered.length} of {inTab.length} items{tab ? ` in ${tagName.get(tab)}` : ''}</p>

      {p.group
        ? groups.map((g) => (
            <section className="group" key={g.id}>
              <h2>{g.name} <span className="muted small">{g.list.length}</span></h2>
              {renderList(g.list)}
            </section>
          ))
        : renderList(filtered)}

      {asking && (
        <AskAI
          tags={tags}
          initialTagIds={tab ? [tab, ...activeTags] : activeTags}
          itemCount={items.length}
          checked={filtered.filter((i) => sel.has(i.id))}
          onClose={() => setAsking(false)} onCreated={() => onRequestCreated?.()} />
      )}

      {openItem && (
        <ItemDetail
          item={openItem}
          tags={tags}
          onClose={() => setOpenId(null)}
          onChanged={async () => {
            await reload();
          }}
          onDeleted={async () => {
            setOpenId(null);
            await reload();
          }}
        />
      )}
    </div>
  );
}

function Tabs({ tabs, active, counts, total, otherTags, onSelect, onOpen, onClose }: {
  tabs: Tag[]; active: string; counts: Map<string, number>; total: number; otherTags: Tag[];
  onSelect: (id: string) => void; onOpen: (name: string) => void; onClose: (id: string) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  return (
    <div className="tabs" role="tablist">
      <button role="tab" className={`tab ${active === '' ? 'on' : ''}`} onClick={() => onSelect('')}>
        All items <span className="muted">{total}</span>
      </button>
      {tabs.map((t) => (
        <span key={t.id} role="tab" className={`tab ${active === t.id ? 'on' : ''}`}>
          <button className="tab-label" onClick={() => onSelect(t.id)}>{t.name} <span className="muted">{counts.get(t.id) ?? 0}</span></button>
          <button className="tab-x" title="Close tab (the tag and its items are kept)" aria-label={`Close ${t.name} tab`} onClick={() => onClose(t.id)}>×</button>
        </span>
      ))}
      {adding ? (
        <form
          className="tab-new"
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) onOpen(name.trim());
            setAdding(false);
            setName('');
          }}
        >
          <input autoFocus list="tab-tags" placeholder="Tag for this tab" value={name} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && setAdding(false)} />
          <datalist id="tab-tags">{otherTags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
          <button className="small primary" disabled={!name.trim()}>Open</button>
          <button type="button" className="small" onClick={() => setAdding(false)}>Cancel</button>
        </form>
      ) : (
        <button className="tab tab-add" title="New tab: pick an existing tag or type a new one" onClick={() => setAdding(true)}>+</button>
      )}
    </div>
  );
}

function Card({ item, src, tagName, selected, onToggle, onOpen }: {
  item: Item; src: string; tagName: Map<string, string>; selected: boolean; onToggle: (id: string) => void; onOpen: (id: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`card ${selected ? 'sel' : ''}`}>
      <input type="checkbox" className="check" checked={selected} onChange={() => onToggle(item.id)} aria-label="Select" />
      <a className="thumb" href={item.url} target="_blank" rel="noopener noreferrer">
        {src && !broken ? <img src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setBroken(true)} /> : <div className="noimg">No image</div>}
      </a>
      <div className="body">
        <a className="title" href={item.url} target="_blank" rel="noopener noreferrer">{item.title || item.url}</a>
        <div className="meta">
          {[item.retailer, formatPrice(item.price_at_save, item.currency)].filter(Boolean).join(' · ')}
        </div>
        <div className="tags">
          {item.tag_ids.map((t) => (
            <span key={t} className="chip">{tagName.get(t)}</span>
          ))}
        </div>
        <div className="actions">
          <span className={`status status-${item.status}`}>{statusLabel(item.status)}</span>
          <button className="small" onClick={() => onOpen(item.id)}>Details</button>
        </div>
      </div>
    </div>
  );
}

function ItemTable({ list, imgs, tagName, sel, toggle, onOpen, p, set }: {
  list: Item[]; imgs: Record<string, string>; tagName: Map<string, string>; sel: Set<string>; toggle: (id: string) => void;
  onOpen: (id: string) => void; p: Prefs; set: (x: Partial<Prefs>) => void;
}) {
  const th = (key: SortKey, label: string) => (
    <th onClick={() => set({ sort: key, dir: p.sort === key ? ((-p.dir) as 1 | -1) : key === 'date' ? -1 : 1 })}>
      {label} {p.sort === key ? (p.dir === 1 ? '▲' : '▼') : ''}
    </th>
  );
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="items">
        <thead>
          <tr>
            <th></th><th></th>{th('title', 'Title')}{th('retailer', 'Retailer')}{th('price', 'Price')}<th>Status</th><th>Tags</th>{th('date', 'Saved')}<th></th>
          </tr>
        </thead>
        <tbody>
          {list.map((i) => (
            <tr key={i.id}>
              <td><input type="checkbox" style={{ width: 'auto' }} checked={sel.has(i.id)} onChange={() => toggle(i.id)} /></td>
              <td>{imgSrc(i, imgs) ? <img src={imgSrc(i, imgs)} alt="" loading="lazy" referrerPolicy="no-referrer" /> : null}</td>
              <td><a href={i.url} target="_blank" rel="noopener noreferrer">{i.title || i.url}</a></td>
              <td>{i.retailer}</td>
              <td className="num">{formatPrice(i.price_at_save, i.currency)}</td>
              <td><span className={`status status-${i.status}`}>{statusLabel(i.status)}</span></td>
              <td>{i.tag_ids.map((t) => <span key={t} className="chip">{tagName.get(t)}</span>)}</td>
              <td className="num">{i.created_at.slice(0, 10)}</td>
              <td><button className="small" onClick={() => onOpen(i.id)}>Details</button></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BulkBar(props: {
  count: number; tags: Tag[]; busy: boolean; onClear: () => void; onSelectAll: () => void; onAddTag: (name: string) => void;
  onRemoveTag: (id: string) => void; onStatus: (s: Status) => void; onDelete: () => void; onExport: () => void;
}) {
  const [newTag, setNewTag] = useState('');
  return (
    <div className="bulkbar">
      <strong>{props.count} selected</strong>
      <button className="link" onClick={props.onSelectAll}>select all shown</button>
      <button className="link" onClick={props.onClear}>clear</button>
      <span className="sep" />
      <form onSubmit={(e) => { e.preventDefault(); if (newTag.trim()) { props.onAddTag(newTag.trim()); setNewTag(''); } }} style={{ display: 'flex', gap: 4 }}>
        <input list="bulk-tags" placeholder="Add tag" value={newTag} onChange={(e) => setNewTag(e.target.value)} />
        <datalist id="bulk-tags">{props.tags.map((t) => <option key={t.id} value={t.name} />)}</datalist>
        <button disabled={props.busy}>Add</button>
      </form>
      <select value="" onChange={(e) => e.target.value && props.onRemoveTag(e.target.value)} disabled={props.busy}>
        <option value="">Remove tag…</option>
        {props.tags.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
      </select>
      <select value="" onChange={(e) => e.target.value && props.onStatus(e.target.value as Status)} disabled={props.busy}>
        <option value="">Set status…</option>
        {STATUSES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
      </select>
      <button onClick={props.onExport}>Export CSV</button>
      <button className="danger" onClick={props.onDelete} disabled={props.busy}>Delete</button>
      {props.busy && <span className="spinner" />}
    </div>
  );
}
