import { useEffect, useState } from 'react';
import { signedUrls, type Item } from '../../shared/db';
import { db } from './db';

/** Signed URLs for stored copies of product images (private bucket); refreshed when items change. */
export function useImageUrls(items: Item[]): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const key = items.map((i) => i.image_path ?? '').join('|');
  useEffect(() => {
    const paths = items.map((i) => i.image_path).filter(Boolean) as string[];
    const missing = paths.filter((p) => !urls[p]);
    if (!missing.length) return;
    let live = true;
    signedUrls(db, missing, 6 * 3600).then((m) => live && setUrls((u) => ({ ...u, ...m })));
    return () => {
      live = false;
    };
  }, [key]);
  return urls;
}

export const imgSrc = (item: Item, urls: Record<string, string>) =>
  (item.image_path && urls[item.image_path]) || item.image_url || '';
