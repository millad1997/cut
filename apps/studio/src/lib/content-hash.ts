/**
 * The hash an export carries (`ExportRecord.contentHash`), worked out in the browser from the project alone. Must stay
 * equal to `contentHash` in packages/export/src/plan.ts, which cannot run here; test/content-hash.test.ts compares them.
 */
import { activateOpening, collectDeps, getSequence, hashJson, type Project } from '@cut/core';
import { RENDERER_VERSION } from '@cut/renderer/version.ts';

/** Projects are replaced, never modified, so a hash stays right for the object it was made from. */
const known = new WeakMap<Project, Map<string, string>>();
function remember(p: Project, key: string, make: () => string): string {
  let m = known.get(p);
  if (!m) known.set(p, (m = new Map()));
  let h = m.get(key);
  if (h === undefined) m.set(key, (h = make()));
  return h;
}

export function contentHash(p: Project, seqId: string): string {
  return remember(p, seqId, () => {
    const d = collectDeps(p, seqId);
    return hashJson({
      engine: RENDERER_VERSION,
      sequences: [...d.sequences].sort().map((id) => { const { name: _n, markers: _m, locks: _l, ...rest } = getSequence(p, id); return rest; }),
      assets: [...d.assets].sort().map((id) => ({ id, hash: p.assets[id]?.file.hash ?? p.assets[id]?.file.mtimeMs, clean: p.assets[id]?.derived.audioClean })),
      captures: [...d.captures].sort().map((id) => p.captures[id]?.frames.map((f) => f.hash)),
    });
  });
}
/** The hash this cut would have with another opening switched on. */
export function openingHash(p: Project, seqId: string, variantId: string): string | null {
  return remember(p, `${seqId} ${variantId}`, () => {
    const copy: Project = { ...p, sequences: { ...p.sequences, [seqId]: structuredClone(p.sequences[seqId]) } };
    try { activateOpening(copy, seqId, variantId); } catch { return ''; } // a damaged opening matches no file
    return contentHash(copy, seqId);
  }) || null;
}
