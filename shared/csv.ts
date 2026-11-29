import type { Item, Tag } from './db';
import { statusLabel } from './db';

const cell = (v: unknown) => {
  const s = v == null ? '' : String(v);
  return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s;
};

/** Spec E1 columns. Values starting with = + - @ are prefixed so spreadsheets don't run them as formulas. */
export function itemsToCsv(items: Item[], tags: Tag[]): string {
  const name = new Map(tags.map((t) => [t.id, t.name]));
  const head = ['URL', 'Title', 'Retailer', 'Price', 'Currency', 'Status', 'Tags', 'Notes', 'Date saved'];
  const rows = items.map((i) => [
    i.url,
    i.title,
    i.retailer,
    i.price_at_save,
    i.currency,
    statusLabel(i.status),
    i.tag_ids.map((id) => name.get(id)).filter(Boolean).sort().join('; '),
    i.notes,
    i.created_at.slice(0, 10),
  ]);
  return [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
