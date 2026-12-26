import { assertLocksKept, LockedError, stableStringify, type Capture, type Project } from '@cut/core';
import type { TaskSpec } from '../jobs.ts';
import type { ServiceModules } from '../services.ts';
import { depsOf, evidenceOf, plural, type Kit } from './shared.ts';
import { demoSites } from './site.ts';

type Refilmed = Awaited<ReturnType<ServiceModules['website']['recapture']>>;

const goneNote = (claim: string): string => `The site no longer shows this: ${claim}`;
/**
 * Puts new film into the project. Edits keep their timing and framing; a cut that says something the site no longer
 * shows is marked, because only a person can decide whether to reword it or leave it out. The mark goes when the fact returns.
 * What differs in the picture stays with the shot, where the checks of every cut that uses it find it.
 */
export function applyRecapture(d: Project, r: Refilmed): void {
  const was = Object.fromEntries((r.evidence ?? []).map((e) => [e.id, d.evidence[e.id]?.claim])), told = new Set(r.captures.flatMap((c) => d.captures[c.id]?.issues ?? []));
  for (const c of r.captures) d.captures[c.id] = c;
  for (const e of r.evidence ?? []) d.evidence[e.id] = e;
  const gone = new Map((r.withdrawn ?? []).map((w) => [w.evidenceId, w.claim])), shown = new Set((r.evidence ?? []).map((e) => e.claim)), kept = new Set<string>();
  for (const cut of d.cuts) {
    const evidence = evidenceOf(d, cut), captures = depsOf(d, cut).captures, before = cut.gone ?? {}, now = { ...before };
    for (const id of evidence) {
      kept.add(id);
      // The words this fact had when the cut was made. A second change must not replace them.
      const said = before[id] ?? gone.get(id) ?? was[id];
      if (said === undefined) continue;
      if (shown.has(said)) delete now[id];
      else if (gone.has(id) || captures.has(d.evidence[id]?.source.captureId ?? '')) now[id] = said;
    }
    const old = new Set([...Object.values(before).map(goneNote), ...told]), notes = Object.values(now).map(goneNote);
    if (notes.length || cut.warnings.some((w) => old.has(w))) cut.warnings = [...cut.warnings.filter((w) => !old.has(w)), ...new Set(notes)];
    if (notes.length) cut.gone = now; else if (cut.gone) delete cut.gone;
    // The page changed and changed back. It differs from the last film, but it is again what this cut was made from.
    if (Object.keys(before).length && !notes.length) for (const id of captures) if (d.captures[id]?.status === 'claim-changed') Object.assign(d.captures[id], { status: 'ok', issues: d.captures[id].issues.slice(0, -1) });
  }
  for (const i of d.ideas) if (i.status === 'proposed' && i.evidence.some((e) => gone.has(e))) { i.status = 'rejected'; i.rejectedReason = 'The site changed, and no longer supports this story.'; }
  for (const id of gone.keys()) if (!kept.has(id)) delete d.evidence[id];
}

/** True when putting this film in would change a part somebody locked. */
function isLocked(p: Project, film: Capture): boolean {
  try { assertLocksKept(p, { ...p, captures: { ...p.captures, [film.id]: film } }, true); return false; } catch (e) { if (e instanceof LockedError) return true; throw e; }
}

export const recaptureTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    t.stages([{ id: 'film', label: 'Filming the site again' }]);
    const { recapture } = (await kit.services.use('website', 'recapture')) as Pick<typeof import('@cut/website'), 'recapture'>;
    const { project, dir } = await kit.store.read(t.projectId);
    const captureIds = t.input.captureIds as string[] | undefined;
    const r = await t.step('film', (onProgress) => recapture({ project, projectDir: dir, ...(captureIds?.length && { captureIds }), signal: t.signal, onProgress, mayChange: demoSites(project) }));
    t.result({ changes: r.changes, ...(r.stopped && { stopped: r.stopped }) });
    for (const n of r.notes ?? []) t.warn(n);
    const now = (await kit.store.read(t.projectId)).project, locked: string[] = [];
    // A locked shot keeps its picture. It only gets the note that the site looks different by now.
    const film = r.captures.map((c) => { const old = now.captures[c.id]; if (!old || !isLocked(now, c)) return c; locked.push(old.name); return { ...old, status: c.status === 'ok' ? 'stale' as const : c.status, issues: c.issues }; });
    const fresh = film.filter((c) => stableStringify(c) !== stableStringify(project.captures[c.id]));
    if (!fresh.length && !r.withdrawn?.length) return;
    await kit.store.addVersion(t.projectId, `Before refilming ${plural(fresh.length, 'shot')}`, true);
    await kit.store.change(t.projectId, `Refilm ${plural(fresh.length, 'shot')}`, (d) => applyRecapture(d, { ...r, captures: fresh }), { origin: 'director' });
    if (locked.length) t.warn(`${locked.length === 1 ? `“${locked[0]}” is` : `${locked.length} shots are`} in a locked part, so ${locked.length === 1 ? 'it keeps its' : 'they keep their'} picture. Unlock that part and film again to show the site as it is now.`);
    const flagged = r.changes.filter((c) => c.status !== 'ok' && c.status !== 'stale' && !(r.stopped && c.detail.startsWith(r.stopped.sentence)));
    if (flagged.length) t.warn(`${plural(flagged.length, 'shot')} need${flagged.length === 1 ? 's' : ''} a look: ${flagged[0].detail}`);
  },
});
