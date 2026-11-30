import { ensureTags, upsertItem, type CaptureSource, type DB, type Details, type Item, type Tag } from '../db';
import { priceFromText, type FormValues } from './ItemForm';

export function formFromItem(item: Item, tags: Tag[]): FormValues {
  return {
    url: item.url,
    title: item.title ?? '',
    retailer: item.retailer ?? '',
    image_url: item.image_url ?? '',
    price: item.price_at_save == null ? '' : String(item.price_at_save),
    currency: item.currency ?? '',
    status: item.status,
    notes: item.notes ?? '',
    tags: item.tag_ids.map((id) => tags.find((t) => t.id === id)?.name).filter(Boolean) as string[],
  };
}

export async function saveForm(db: DB, v: FormValues, allTags: Tag[], source: CaptureSource, details?: Details | null): Promise<Item> {
  const tags = await ensureTags(db, v.tags, allTags);
  const price = priceFromText(v.price);
  return upsertItem(
    db,
    {
      url: v.url.trim(),
      title: v.title.trim() || null,
      retailer: v.retailer.trim() || null,
      image_url: v.image_url.trim() || null,
      price_at_save: price,
      currency: price == null ? null : v.currency.trim().toUpperCase() || 'USD',
      status: v.status,
      notes: v.notes,
      capture_source: source,
      ...(details ?? {}),
    },
    tags.map((t) => t.id),
  );
}
