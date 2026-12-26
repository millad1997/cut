import { describe, expect, it } from 'vitest';
import { checkAddress } from '../src/lib/address.ts';

const url = (s: string) => { const r = checkAddress(s); return r.ok ? r.url : `refused: ${r.problem}`; };

describe('checkAddress', () => {
  it('adds the scheme people leave out', () => {
    expect(url('example.com')).toBe('https://example.com/');
    expect(url('  www.example.com/pricing?x=1#top ')).toBe('https://www.example.com/pricing?x=1#top');
    expect(url('//example.com')).toBe('https://example.com/');
  });
  it('uses http for this computer and the local network', () => {
    for (const s of ['localhost:3000', '127.0.0.1:8080/app', 'my-site.local', '192.168.1.20:5173', '[::1]:3000', 'shop.localhost:4000']) expect(url(s)).toMatch(/^http:\/\//);
    expect(url('https://localhost:3000')).toBe('https://localhost:3000/');
    expect(checkAddress('localhost:3000')).toMatchObject({ ok: true, local: true });
    expect(checkAddress('example.com')).toMatchObject({ ok: true, local: false });
  });
  it('takes the address out of quotes and sentences', () => {
    expect(url('"example.com"')).toBe('https://example.com/');
    expect(url('look at https://example.com/a, it is great')).toBe('https://example.com/a');
  });
  it('says what is wrong in words a person can act on', () => {
    expect(url('')).toMatch(/Paste an address/);
    expect(url('my product')).toMatch(/no spaces/);
    expect(url('example')).toMatch(/example\.com/);
    expect(url('ftp://example.com')).toMatch(/not ftp/);
    expect(url('/Users/me/site/index.html')).toMatch(/file on this computer/);
    expect(url('file:///tmp/a.html')).toMatch(/file on this computer/);
    expect(url('https://me:secret@example.com')).toMatch(/password/);
  });
});
