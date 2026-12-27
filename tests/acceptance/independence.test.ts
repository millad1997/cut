/** The fixtures must not have leaked into the product. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { root } from '../app.ts';

const files = (d: string): string[] => readdirSync(d).flatMap((f) => { const p = join(d, f); return f === 'node_modules' || f === 'dist' ? [] : statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|mjs|css)$/.test(f) ? [p] : []; });
test('production code never mentions a fixture', () => {
  const telling = /commonday|shelfmath|night ?library|IMG_204|DSC_010|IMG_3310|Harrow Lane|Feb 6|ground wire|loose screw|marble|fixtures\//i;
  const src = ['packages', 'apps'].flatMap((d) => readdirSync(join(root, d)).flatMap((p) => { try { return files(join(root, d, p, 'src')); } catch { return []; } })).filter((f) => !/\/dev\//.test(f));
  expect(src.length).toBeGreaterThan(200);
  const hits = src.flatMap((f) => readFileSync(f, 'utf8').split('\n').flatMap((l, i) => (telling.test(l) ? [`${f.slice(root.length)}:${i + 1} ${l.trim().slice(0, 100)}`] : [])));
  expect(hits).toEqual([]);
});
