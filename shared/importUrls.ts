import JSZip from 'jszip';
import { findUrls, uniqueUrls } from './normalize';

/** Spec I1: pulls URLs from pasted text or an uploaded .docx / .txt / .csv / .md / .html file. */
export async function urlsFromFile(name: string, data: ArrayBuffer): Promise<string[]> {
  if (/\.docx$/i.test(name)) {
    const zip = await JSZip.loadAsync(data);
    const parts: string[] = [];
    for (const path of Object.keys(zip.files)) {
      if (/^word\/(document|footnotes|endnotes|header\d*|footer\d*)\.xml$/.test(path)) {
        const xml = await zip.file(path)!.async('string');
        // join text runs so URLs split across runs are reassembled; paragraphs become line breaks
        parts.push(
          xml
            .replace(/<\/w:p>/g, '\n')
            .replace(/<w:tab\/>/g, ' ')
            .replace(/<[^>]+>/g, '')
            .replace(/&amp;/g, '&'),
        );
      }
      if (/^word\/_rels\/.*\.rels$/.test(path)) {
        const rels = await zip.file(path)!.async('string');
        for (const m of rels.matchAll(/Target="([^"]+)"[^>]*TargetMode="External"/g)) parts.push(m[1].replace(/&amp;/g, '&'));
        for (const m of rels.matchAll(/TargetMode="External"[^>]*Target="([^"]+)"/g)) parts.push(m[1].replace(/&amp;/g, '&'));
      }
    }
    return uniqueUrls(findUrls(parts.join('\n')));
  }
  const text = new TextDecoder().decode(data);
  return uniqueUrls(findUrls(/\.html?$/i.test(name) ? text.replace(/&amp;/g, '&') : text));
}

export const urlsFromText = (text: string) => uniqueUrls(findUrls(text));
