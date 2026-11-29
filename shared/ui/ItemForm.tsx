import { useState } from 'react';
import type { Status, Tag } from '../db';
import { STATUSES } from '../db';
import { TagPicker } from './TagPicker';

export interface FormValues {
  url: string;
  title: string;
  retailer: string;
  image_url: string;
  price: string; // kept as text while editing
  currency: string;
  status: Status;
  notes: string;
  tags: string[];
}

interface Props {
  values: FormValues;
  onChange: (v: FormValues) => void;
  allTags: Tag[];
  showUrl?: boolean;
  compact?: boolean;
  autoFocusTags?: boolean;
}

/** Fields shared by the extension popup, the Add screen and the item detail panel (C3, C4, C10, L7). */
export function ItemForm({ values, onChange, allTags, showUrl, compact, autoFocusTags }: Props) {
  const set = <K extends keyof FormValues>(k: K, v: FormValues[K]) => onChange({ ...values, [k]: v });
  const [showMore, setShowMore] = useState(!compact);
  return (
    <div className="form">
      {showUrl && (
        <label>
          URL
          <input type="url" value={values.url} onChange={(e) => set('url', e.target.value)} required />
        </label>
      )}
      <label>
        Tags
        <TagPicker allTags={allTags} selected={values.tags} onChange={(t) => set('tags', t)} autoFocus={autoFocusTags} />
      </label>
      <label>
        Title
        <input value={values.title} onChange={(e) => set('title', e.target.value)} />
      </label>
      <div className="row">
        <label className="grow">
          Status
          <select value={values.status} onChange={(e) => set('status', e.target.value as Status)}>
            {STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="w-price">
          Price
          <input inputMode="decimal" value={values.price} onChange={(e) => set('price', e.target.value)} placeholder="0.00" />
        </label>
        <label className="w-cur">
          Cur.
          <input value={values.currency} maxLength={3} onChange={(e) => set('currency', e.target.value.toUpperCase())} placeholder="USD" />
        </label>
      </div>
      {showMore ? (
        <>
          <label>
            Retailer
            <input value={values.retailer} onChange={(e) => set('retailer', e.target.value)} />
          </label>
          <label>
            Image URL
            <input value={values.image_url} onChange={(e) => set('image_url', e.target.value)} placeholder="https://…" />
          </label>
        </>
      ) : (
        <button type="button" className="link" onClick={() => setShowMore(true)}>
          Edit retailer / image
        </button>
      )}
      <label>
        Notes
        <textarea rows={compact ? 2 : 4} value={values.notes} onChange={(e) => set('notes', e.target.value)} />
      </label>
    </div>
  );
}

export const emptyForm = (url = ''): FormValues => ({
  url,
  title: '',
  retailer: '',
  image_url: '',
  price: '',
  currency: '',
  status: 'candidate',
  notes: '',
  tags: [],
});

export function priceFromText(s: string): number | null {
  const n = parseFloat(s.replace(/[^\d.]/g, ''));
  return isFinite(n) ? Math.round(n * 100) / 100 : null;
}
