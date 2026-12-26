import { stableStringify, type Project } from '@cut/core';
import type { TaskSpec } from '../jobs.ts';
import type { ServiceModules } from '../services.ts';
import { depsOf, evidenceOf, plural, type Kit } from './shared.ts';

type Refilmed = Awaited<ReturnType<ServiceModules['website']['recapture']>>;

/**
 * Puts new film into the project. Edits keep their timing and framing; a cut that says something the site no longer
 * shows is marked, because only a person can decide whether to reword it or leave it out.
 */
export function applyRecapture(d: Project, r: Refilmed): void {
  for (const c of r.captures) d.captures[c.id] = c;
  for (const e of r.evidence ?? []) d.evidence[e.id] = e;
  const gone = new Map((r.withdrawn ?? []).map((w) => [w.evidenceId, w.claim]));
  const changed = new Map(r.changes.filter((c) => c.status === 'claim-changed' || c.status === 'missing-anchor').map((c) => [c.captureId, c.detail]));
  const kept = new Set<string>();
  for (const cut of d.cuts) {
    const evidence = evidenceOf(d, cut), captures = depsOf(d, cut).captures;
    for (const id of evidence) kept.add(id);
    const notes = [...[...gone].filter(([id]) => evidence.has(id)).map(([, claim]) => `The site no longer shows this: ${claim}`), ...[...changed].filter(([id]) => captures.has(id)).map(([, detail]) => detail)];
    for (const n of notes) if (!cut.warnings.includes(n)) cut.warnings.push(n);
  }
  for (const i of d.ideas) if (i.status === 'proposed' && i.evidence.some((e) => gone.has(e))) { i.status = 'rejected'; i.rejectedReason = 'The site changed, and no longer supports this story.'; }
  for (const id of gone.keys()) if (!kept.has(id)) delete d.evidence[id];
}

export const recaptureTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    t.stages([{ id: 'film', label: 'Filming the site again' }]);
    const { recapture } = await kit.services.use('website', 'recapture');
    const { project, dir } = await kit.store.read(t.projectId);
    const captureIds = t.input.captureIds as string[] | undefined;
    const r = await t.step('film', (onProgress) => recapture({ project, projectDir: dir, ...(captureIds?.length && { captureIds }), signal: t.signal, onProgress }));
    t.result({ changes: r.changes });
    const fresh = r.captures.filter((c) => stableStringify(c) !== stableStringify(project.captures[c.id]));
    if (!fresh.length && !r.withdrawn?.length) return;
    await kit.store.addVersion(t.projectId, `Before refilming ${plural(fresh.length, 'shot')}`, true);
    await kit.store.change(t.projectId, `Refilm ${plural(fresh.length, 'shot')}`, (d) => applyRecapture(d, { ...r, captures: fresh }), { origin: 'director' });
    const flagged = r.changes.filter((c) => c.status !== 'ok' && c.status !== 'stale');
    if (flagged.length) t.warn(`${plural(flagged.length, 'shot')} need${flagged.length === 1 ? 's' : ''} a look: ${flagged[0].detail}`);
  },
});
