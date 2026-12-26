import { sourcesInUse, type Capture, type Evidence, type Project } from '@cut/core';
import { applyDraft, draftFromSite, nameTopic } from '../brief.ts';
import { UserError } from '../errors.ts';
import type { TaskSpec } from '../jobs.ts';
import { evidenceOf, proposeIdeas, refreshResearch, type Kit } from './shared.ts';

/** Accepts what people type: “example.com”, “localhost:5173”, or a full address. */
export function siteAddress(text: string): string {
  const raw = text.trim();
  const isLocal = (host: string) => /^(localhost|127\.|\[::1\]|0\.0\.0\.0|192\.168\.|10\.)|\.(local|localhost|test)(:\d+)?$/i.test(host);
  const full = /^[a-z][a-z0-9+.-]*:\/\//i.test(raw) ? raw : `${isLocal(raw.split('/')[0]) ? 'http' : 'https'}://${raw}`;
  const bad = (hint?: string) => new UserError(`“${raw.slice(0, 120)}” is not a website address CUT can open.`, { hint: hint ?? 'Use an address such as https://example.com or http://localhost:3000.' });
  let u: URL;
  try { u = new URL(full); } catch { throw bad(); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') throw bad('Only http and https addresses can be opened.');
  if (!u.hostname.includes('.') && !isLocal(u.hostname)) throw bad();
  if (u.username || u.password) throw bad('Remove the user name and password from the address.');
  return u.href;
}
const originOf = (url: string): string => { try { return new URL(url).origin; } catch { return url; } };

/** Origins the user marked as demos CUT may change. What a project file claims about public sites is refused where it counts, in @cut/website. */
export const demoSites = (p: Project): string[] => (Array.isArray(p.settings.demoSites) ? p.settings.demoSites.filter((x): x is string => typeof x === 'string') : []);

/** Swaps in a new reading of a site. Shots and facts that any timeline rests on stay, whether it is a cut, a campaign still or a sketch, so nothing loses its picture. */
export function replaceSite(d: Project, r: { site: Project['sites'][number]; captures: Capture[]; evidence: Evidence[] }): void {
  const origin = originOf(r.site.url);
  const { captures, evidence } = sourcesInUse(Object.values(d.sequences));
  for (const cut of d.cuts) for (const e of evidenceOf(d, cut)) evidence.add(e);

  for (const [id, e] of Object.entries(d.evidence)) if (e.studio === 'website' && !evidence.has(id) && originOf(e.source.url ?? d.captures[e.source.captureId ?? '']?.url ?? '') === origin) delete d.evidence[id];
  for (const [id, c] of Object.entries(d.captures)) if (!captures.has(id) && originOf(c.url) === origin) delete d.captures[id];
  for (const c of r.captures) d.captures[c.id] = c;
  for (const e of r.evidence) d.evidence[e.id] = e;
  const at = d.sites.findIndex((s) => originOf(s.url) === origin);
  if (at < 0) d.sites.push(r.site); else d.sites[at] = r.site;
}

export const siteTask = (kit: Kit): TaskSpec => ({
  lane: 'analysis', resumable: false,
  async run(t) {
    const url = String(t.input.url);
    t.stages([
      { id: 'look', label: `Exploring ${new URL(url).host}`, weight: 6 },
      { id: 'research', label: 'Checking what is moving in this topic', weight: 1 },
      { id: 'ideas', label: 'Finding stories', weight: 2 },
    ]);
    const { project, dir } = await kit.store.read(t.projectId);
    const { analyzeSite } = (await kit.services.use('website', 'analyzeSite')) as Pick<typeof import('@cut/website'), 'analyzeSite'>;
    const found = await t.step('look', (onProgress) => analyzeSite({ url, projectDir: dir, signal: t.signal, onProgress, mayChange: demoSites(project) }));
    const about = [found.site.promise, found.site.description, found.site.title, found.site.problem, ...found.site.claims.slice(0, 8).map((c) => c.text)].filter(Boolean).join('\n');
    const draft = await nameTopic(await kit.services.writer(project), about, draftFromSite(found.site, found.evidence), [found.site.productName, new URL(url).hostname], t.signal);
    const known = (await kit.store.read(t.projectId)).project.sites.some((s) => originOf(s.url) === originOf(found.site.url));
    if (known) await kit.store.addVersion(t.projectId, `Before reading ${new URL(url).host} again`, true);
    await kit.store.change(t.projectId, `Read ${new URL(url).host}`, (d) => {
      replaceSite(d, found);
      applyDraft(d, draft);
      if (d.name === new URL(url).host && found.site.productName) d.name = found.site.productName;
      if (!d.brand.name) d.brand.name = found.site.productName;
      if (!d.brand.colors.length) d.brand.colors = found.site.colors.slice(0, 6);
      if (!d.brand.fonts.length) d.brand.fonts = found.site.fonts.slice(0, 4);
    }, { origin: 'system', undoable: false });
    t.result({ url: found.site.url, captures: found.captures.length, evidence: found.evidence.length, ...(found.stopped && { stopped: found.stopped }) });
    for (const n of found.notes ?? []) t.warn(n);
    if (!found.site.interactive) t.warn('CUT found nothing to operate on this site, so its stories use what the pages show and say.');
    await refreshResearch(kit, t, 'research', false);
    await proposeIdeas(kit, t, 'ideas', ['website', 'combined']);
  },
});
