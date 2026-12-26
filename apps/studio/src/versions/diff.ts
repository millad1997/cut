import { hashJson, type Brief, type Project } from '@cut/core';
import { plural } from '../lib/format.ts';

const FIELD: Partial<Record<keyof Brief, string>> = { topic: 'topic', audience: 'audience', language: 'language', market: 'market', goal: 'goal', platforms: 'platforms', voice: 'voice', narrator: 'narrator', tone: 'tone', targetSec: 'length', look: 'look', cleanup: 'clean-up', exclude: 'sections to leave out', notes: 'notes' };
const words = (p: Project, sequenceId: string) => (p.sequences[sequenceId]?.tracks ?? []).flatMap((t) => t.clips.flatMap((c) => (c.kind === 'text' || c.kind === 'caption' ? [c.text] : [])));

/** What is different in `now` compared with `then`, as sentences. Empty when nothing a person would notice changed. */
export function compareProjects(then: Project, now: Project): string[] {
  const out: string[] = [];
  const a = new Map(then.cuts.map((c) => [c.id, c])), b = new Map(now.cuts.map((c) => [c.id, c]));
  const names = (l: { name: string }[]) => l.map((c) => `“${c.name}”`).join(', ');
  const added = now.cuts.filter((c) => !a.has(c.id)), gone = then.cuts.filter((c) => !b.has(c.id));
  if (added.length) out.push(`Added since: ${names(added)}.`);
  if (gone.length) out.push(`Removed since: ${names(gone)}.`);
  for (const [id, cut] of b) {
    const old = a.get(id);
    if (!old) continue;
    const s0 = then.sequences[old.sequenceId], s1 = now.sequences[cut.sequenceId];
    if (!s0 || !s1) continue;
    const what: string[] = [];
    if (s0.duration !== s1.duration) { const d = ((s1.duration - s0.duration) * s1.fps.den) / s1.fps.num; what.push(`${Math.abs(d).toFixed(1)} s ${d > 0 ? 'longer' : 'shorter'}`); }
    if (s0.openings?.active !== s1.openings?.active) what.push('a different opening');
    const w0 = words(then, old.sequenceId), w1 = words(now, cut.sequenceId);
    const reworded = w1.filter((t) => !w0.includes(t)).length;
    if (reworded) what.push(`${plural(reworded, 'line')} of text changed`);
    if (!what.length && hashJson(s0) !== hashJson(s1)) what.push('timeline changes');
    if (what.length) out.push(`“${cut.name}”: ${what.join(', ')}.`);
  }
  const fields = (Object.keys(FIELD) as (keyof Brief)[]).filter((k) => hashJson(then.brief[k]) !== hashJson(now.brief[k])).map((k) => FIELD[k]);
  if (fields.length) out.push(`Brief: ${fields.join(', ')} changed.`);
  const files = (p: Project) => Object.values(p.assets).filter((x) => x.origin === 'import').length;
  if (files(then) !== files(now)) out.push(files(now) > files(then) ? `${plural(files(now) - files(then), 'source file')} added.` : `${plural(files(then) - files(now), 'source file')} removed.`);
  return out;
}
