import { describe, expect, it } from 'vitest';
import JSZip from 'jszip';
import { urlsFromFile, urlsFromText } from '../shared/importUrls';
import { itemsToCsv } from '../shared/csv';
import type { Item } from '../shared/db';

describe('import', () => {
  it('finds URLs in a .docx body and in hyperlink relationships', async () => {
    const zip = new JSZip();
    zip.file(
      'word/document.xml',
      `<w:document><w:body><w:p><w:r><w:t>Sconce https://shop.com/</w:t></w:r><w:r><w:t>sconce?x=1&amp;y=2</w:t></w:r></w:p>
       <w:p><w:hyperlink r:id="rId5"><w:r><w:t>Nice rug</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`,
    );
    zip.file(
      'word/_rels/document.xml.rels',
      `<Relationships><Relationship Id="rId5" Type="http://x/hyperlink" Target="https://rugs.com/r1?utm_source=a" TargetMode="External"/>
       <Relationship Id="rId6" Type="http://x/image" Target="media/image1.png"/></Relationships>`,
    );
    const buf = await zip.generateAsync({ type: 'arraybuffer' });
    expect(await urlsFromFile('Shopping.docx', buf)).toEqual(['https://shop.com/sconce?x=1&y=2', 'https://rugs.com/r1?utm_source=a']);
  });
  it('dedupes pasted text', () => {
    expect(urlsFromText('a https://x.com/p b https://www.x.com/p/ c')).toEqual(['https://x.com/p']);
  });
});

describe('csv', () => {
  it('quotes, escapes and neutralizes formulas', () => {
    const item = {
      url: 'https://a.com/x',
      title: 'Lamp, "brass"',
      retailer: 'A',
      price_at_save: 12.5,
      currency: 'USD',
      status: 'wishlist',
      tag_ids: ['t2', 't1'],
      notes: '=SUM(1)',
      created_at: '2026-11-29T10:00:00Z',
    } as unknown as Item;
    const csv = itemsToCsv([item], [
      { id: 't1', name: 'bathroom', last_used_at: '' },
      { id: 't2', name: 'sconce', last_used_at: '' },
    ]);
    expect(csv.split('\r\n')[1]).toBe(`https://a.com/x,"Lamp, ""brass""",A,12.5,USD,Wish list,bathroom; sconce,"'=SUM(1)",2026-11-29`);
  });
});
