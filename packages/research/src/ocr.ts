/** Text recognition for screenshots, on this computer, with the language data that ships with CUT. */
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { cleanText, visible } from './text.ts';

export interface Recognised { text: string; confidence: number }
export async function readPicture(image: string | Uint8Array, signal?: AbortSignal): Promise<Recognised> {
  signal?.throwIfAborted();
  const { createWorker } = await import('tesseract.js');
  const langPath = join(dirname(createRequire(import.meta.url).resolve('@tesseract.js-data/eng/package.json')), '4.0.0_best_int');
  const worker = await createWorker('eng', 1, { langPath, gzip: true, cacheMethod: 'none', errorHandler: () => undefined });
  const stop = () => { void worker.terminate(); };
  signal?.addEventListener('abort', stop, { once: true });
  try {
    const { data } = await worker.recognize(typeof image === 'string' ? image : Buffer.from(image));
    signal?.throwIfAborted();
    return { text: visible(data.text).split('\n').map((l) => cleanText(l, 300)).filter(Boolean).join('\n').slice(0, 4000), confidence: Math.round(data.confidence) / 100 };
  } finally { signal?.removeEventListener('abort', stop); await worker.terminate(); }
}
/** Lines such as "Views 12.3K" or "Average watch time: 7.4s", read only after the user confirmed the text. */
export function figuresIn(text: string, read: (s: string) => { value: number; unit: string } | null): { name: string; value: number; unit: string }[] {
  const out: { name: string; value: number; unit: string }[] = [], figure = '([£$€]?\\d[\\d.,:]*\\s?[kmb]?%?s?)';
  for (const line of text.split('\n')) {
    const m = line.match(new RegExp(`^([\\p{L}][\\p{L} /()-]{1,48}?)[\\s:|.–-]+${figure}$`, 'iu')) ?? line.match(new RegExp(`^${figure}\\s+([\\p{L}][\\p{L} /()-]{1,48})$`, 'iu'));
    if (!m) continue;
    const first = /^[£$€\d]/.test(m[1]), n = read(first ? m[1] : m[2]);
    if (n) out.push({ name: cleanText(first ? m[2] : m[1], 60), ...n });
  }
  return out.slice(0, 30);
}
