import { describe, expect, it } from 'vitest';
import { normalizeUrl, findUrls, uniqueUrls } from '../shared/normalize';
import { extract, pageDataFromHtml, parsePrice } from '../shared/extract';

describe('normalizeUrl', () => {
  it('strips tracking params, fragment, www and trailing slash', () => {
    expect(normalizeUrl('https://www.Example.com/p/lamp/?utm_source=x&color=red&gclid=1#reviews')).toBe(
      'https://example.com/p/lamp?color=red',
    );
  });
  it('sorts remaining params so order does not matter', () => {
    expect(normalizeUrl('https://a.com/x?b=2&a=1')).toBe(normalizeUrl('https://a.com/x?a=1&b=2'));
  });
  it('reduces Amazon URLs to the ASIN', () => {
    expect(normalizeUrl('https://www.amazon.com/Some-Lamp/dp/B0ABCDEF12/ref=sr_1_3?keywords=lamp&qid=1')).toBe(
      'https://amazon.com/dp/B0ABCDEF12',
    );
  });
  it('keeps variant params', () => {
    expect(normalizeUrl('https://shop.com/products/sconce?variant=123')).toBe('https://shop.com/products/sconce?variant=123');
  });
  it('returns non-URLs unchanged', () => {
    expect(normalizeUrl('not a url')).toBe('not a url');
  });
});

describe('findUrls', () => {
  it('finds URLs in shared text and trims punctuation', () => {
    expect(findUrls('Check this out: https://shop.com/a?b=1. And (https://x.com/y)')).toEqual([
      'https://shop.com/a?b=1',
      'https://x.com/y',
    ]);
  });
  it('dedupes by normalized form', () => {
    expect(uniqueUrls(['https://a.com/x?utm_source=1', 'https://www.a.com/x'])).toEqual(['https://a.com/x?utm_source=1']);
  });
});

describe('parsePrice', () => {
  it.each([
    ['$1,299.00', 1299],
    ['1.299,50 €', 1299.5],
    ['89', 89],
    [42.5, 42.5],
    ['1,299', 1299],
    ['', null],
    ['Call for price', null],
  ])('%s -> %s', (input, out) => expect(parsePrice(input)).toBe(out));
});

describe('extract', () => {
  it('prefers JSON-LD Product data', () => {
    const html = `<html><head><title>Ignored | Shop</title>
      <meta property="og:site_name" content="Rejuvenation">
      <meta property="og:title" content="OG title">
      <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"WebPage"},
        {"@type":"Product","name":"Brass Sconce &amp; Shade","image":["/img/s1.jpg"],
         "offers":{"@type":"Offer","price":"249.00","priceCurrency":"usd"}}]}</script></head></html>`;
    const r = extract(pageDataFromHtml(html, 'https://www.rejuvenation.com/products/sconce'));
    expect(r).toMatchObject({
      title: 'Brass Sconce & Shade',
      image: 'https://www.rejuvenation.com/img/s1.jpg',
      price: 249,
      currency: 'USD',
      retailer: 'Rejuvenation',
    });
  });
  it('falls back to Open Graph and product meta tags', () => {
    const html = `<meta property="og:title" content="Linen Duvet">
      <meta property="og:image" content="https://cdn.x.com/d.jpg">
      <meta property="product:price:amount" content="1,099.95">
      <meta property="product:price:currency" content="USD">`;
    const r = extract(pageDataFromHtml(html, 'https://www.parachutehome.com/p/duvet'));
    expect(r.title).toBe('Linen Duvet');
    expect(r.price).toBe(1099.95);
    expect(r.retailer).toBe('Parachutehome');
  });
  it('handles AggregateOffer lowPrice and offers arrays', () => {
    const html = `<script type="application/ld+json">[{"@type":"Product","name":"Rug","offers":[{"@type":"AggregateOffer","lowPrice":199,"priceCurrency":"USD"}]}]</script>`;
    expect(extract(pageDataFromHtml(html, 'https://a.com/rug')).price).toBe(199);
  });
  it('uses the largest visible image when no metadata image exists', () => {
    const r = extract({
      url: 'https://a.com/x',
      title: 'Plain page',
      metas: [],
      jsonLd: [],
      images: [
        { src: '/small.png', area: 100 },
        { src: '/hero.jpg', area: 400 * 400 },
      ],
    });
    expect(r.image).toBe('https://a.com/hero.jpg');
    expect(r.title).toBe('Plain page');
    expect(r.price).toBeNull();
  });
  it('captures description, specs and readable page text', () => {
    const html = `<html><head><meta name="description" content="Meta desc">
      <script type="application/ld+json">{"@type":"Product","name":"Sconce","description":"Hand-finished brass &amp; opal glass.",
        "brand":{"@type":"Brand","name":"Rejuvenation"},"material":"Brass","color":["Aged Brass","Opal"],
        "width":{"@type":"QuantitativeValue","value":5.5,"unitText":"in"},
        "additionalProperty":[{"@type":"PropertyValue","name":"Bulb Type","value":"E26"}]}</script></head>
      <body><nav>Menu Shop Sale</nav><main><h1>Sconce</h1><p>Hand-finished brass.</p><script>var x=1</script>
      <ul><li>Width: 5.5in</li><li>UL listed for damp locations</li></ul></main><footer>Footer stuff</footer></body></html>`;
    const r = extract(pageDataFromHtml(html, 'https://shop.com/p'));
    expect(r.description).toBe('Hand-finished brass & opal glass.');
    expect(r.specs).toEqual({ brand: 'Rejuvenation', material: 'Brass', color: 'Aged Brass, Opal', width: '5.5 in', 'bulb type': 'E26' });
    expect(r.pageText).toContain('UL listed for damp locations');
    expect(r.pageText).not.toContain('var x');
    expect(r.pageText).not.toContain('Footer stuff');
  });
  it('falls back to meta description', () => {
    const r = extract(pageDataFromHtml('<meta name="description" content="A rug.">', 'https://a.com'));
    expect(r.description).toBe('A rug.');
    expect(r.specs).toEqual({});
  });
  it('survives malformed JSON-LD', () => {
    const html = `<title>T</title><script type="application/ld+json">{bad json</script>`;
    expect(extract(pageDataFromHtml(html, 'https://a.com')).title).toBe('T');
  });
});

import { fillTemplate, TEMPLATES } from '../shared/suggest';
describe('suggestion templates', () => {
  it('fills count and tags', () => {
    expect(fillTemplate(TEMPLATES[0].text, 8, ['sconce', 'bathroom'])).toBe('Find 8 products similar to my saved "sconce" + "bathroom" items, in the same price range.');
    expect(fillTemplate(TEMPLATES[0].text, 3, [])).toBe('Find 3 products similar to my saved items, in the same price range.');
    const prof = TEMPLATES.find((t) => t.id === 'profile')!.text;
    expect(fillTemplate(prof, 8, ['sconce'])).toBe(prof);
    expect(prof).toContain('most common item types');
    expect(fillTemplate(TEMPLATES[0].text, 5, ['sconce'], 3)).toBe('Find 5 products similar to the 3 items I checked, in the same price range.');
    const cmp = TEMPLATES.find((t) => t.id === 'compare')!.text;
    expect(fillTemplate(cmp, 5, ['sconce'])).toMatch(/^Compare my saved "sconce" items side by side/);
  });
});
