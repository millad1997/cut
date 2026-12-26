import { type Project, type TextStyle } from '@cut/core';
import { FONTS } from '@cut/renderer';
import { url } from '../../api.ts';

const wanted = new Map<string, Promise<boolean>>();
/** Loads every weight of a family. Resolves false when any file could not be loaded, and tries again next time. */
export function loadFamily(family: string): Promise<boolean> {
  let p = wanted.get(family);
  if (!p) {
    p = Promise.all(FONTS.filter((f) => f.family === family).map(async (f) => {
      const face = new FontFace(f.family, `url("${url.font(f.family, f.weight, f.italic)}")`, { weight: String(f.weight), style: f.italic ? 'italic' : 'normal' });
      document.fonts.add(await face.load());
    })).then(() => true, () => { wanted.delete(family); return false; });
    wanted.set(family, p);
  }
  return p;
}

/** Families a project can put on screen. */
export function familiesOf(p: Project): string[] {
  const out = new Set<string>(['Inter', 'Noto Sans']); // plain captions, browser bars and annotations use Inter; Noto Sans has the letters other faces lack
  const add = (s?: Partial<TextStyle>) => { if (s?.family) out.add(s.family); };
  for (const seq of Object.values(p.sequences)) for (const t of seq.tracks) {
    add(t.captionStyle);
    for (const c of t.clips) {
      if (c.kind === 'text') { add(c.style); for (const x of c.spans) if (x.family) out.add(x.family); }
      if (c.kind === 'caption') add(c.style);
    }
  }
  return [...out];
}
