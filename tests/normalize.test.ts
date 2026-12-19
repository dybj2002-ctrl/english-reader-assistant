import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { normalizeSentence, sha256Hex, normalizeUrl, truncateExample } from '@er/shared';

const fx = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/normalize-cases.json'), 'utf8'));

describe('normalizeSentence fixture', () => {
  it('matches all fixture cases (normalized text + sha256)', () => {
    expect(fx.cases.length).toBeGreaterThan(0);
    for (const c of fx.cases) {
      expect(normalizeSentence(c.input), `case ${c.id}`).toBe(c.normalized);
      expect(sha256Hex(normalizeSentence(c.input)), `hash ${c.id}`).toBe(c.sha256);
    }
  });
});

describe('shared helper contracts', () => {
  it('sha256Hex known vector', () => {
    expect(sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  });
  it('normalizeUrl strips tracking params and fragments', () => {
    const r = normalizeUrl('https://WWW.Example.com/a/b/?utm_source=x&id=1&fbclid=abc#section');
    expect(r.startsWith('https://www.example.com/a/b')).toBe(true);
    expect(r).toContain('id=1');
    expect(r).not.toContain('utm_source');
    expect(r).not.toContain('fbclid');
    expect(r).not.toContain('#');
    expect(normalizeUrl('https://example.com/blog/')).toBe('https://example.com/blog');
  });
  it('truncateExample keeps short text intact and shortens long text', () => {
    const short = 'A short sentence.';
    expect(truncateExample(short, 200)).toEqual({ text: short, isTruncated: false, cutOffset: 0 });
    const long = 'a'.repeat(300);
    const r = truncateExample(long, 200);
    expect(r.isTruncated).toBe(true);
    expect(r.text).toContain('…');
    expect(r.text.length).toBe(241);
    expect(r.cutOffset).toBe(60);
  });
});