/** Short, sortable-enough, collision-safe ids that read well in a project file: `clip_k3f9x2ab`. */
export function newId(prefix: string): string {
  const b = new Uint8Array(8);
  globalThis.crypto.getRandomValues(b);
  return `${prefix}_${Array.from(b, (x) => (x % 36).toString(36)).join('')}`;
}
/** Deterministic ids for generated edits, so the same seed reproduces the same file. */
export function idFactory(scope: string): (prefix: string) => string {
  let n = 0;
  return (prefix) => `${prefix}_${scope}${(n++).toString(36).padStart(3, '0')}`;
}
/** Small seeded generator for anything that must be reproducible. */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
