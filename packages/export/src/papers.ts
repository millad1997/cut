/** The written parts of an export: post copy, source log, cue sheet and test plan. Everything here is taken from the project; nothing is made up. */
import { disclosureOf, flattenAudio, framesToSec, getSequence, sourceTimeAt, walk, type Asset, type Cut, type Destination, type Project, type Rational, type ResearchSnapshot } from '@cut/core';
import { withoutKeys } from './addresses.ts';

const DEST: Record<Destination, string> = { tiktok: 'TikTok', reels: 'Instagram Reels', shorts: 'YouTube Shorts', web: 'your website', other: 'other uses' };
const clockTime = (s: number) => { const t = Math.max(0, s), m = Math.floor(t / 60); return `${m}:${(t - m * 60).toFixed(2).padStart(5, '0')}`; };
const day = (iso: string) => iso.slice(0, 10);

/** `sequenceId` is the timeline that was exported, so the disclosure is about the voice in that file. */
export function postCopyText(cut: Cut, project: Project, sequenceId = cut.sequenceId): string {
  const p = cut.post, said = disclosureOf(project, cut, sequenceId), out: string[] = [`Post copy for ${DEST[cut.destination]}`, ''];
  if (p.title) out.push('TITLE', p.title, '');
  out.push(cut.destination === 'shorts' ? 'DESCRIPTION' : 'CAPTION', p.caption || '(none suggested)', '');
  if (p.hashtags.length) out.push('HASHTAGS (optional)', p.hashtags.map((h) => (h.startsWith('#') ? h : `#${h}`)).join(' '), '');
  if (p.searchPhrases.length) out.push('SEARCH PHRASES', ...p.searchPhrases.map((s) => `${s.phrase}\n    Why: ${s.why}`), '');
  if (said.text) out.push('DISCLOSURE', said.text, '');
  if (said.reminder) out.push('BEFORE YOU POST (for you, not part of the text)', said.reminder, '');
  out.push('CUT never posts anything. Review this text before you use it.', '');
  return out.join('\n');
}

export function testPlanText(cut: Cut, p: Project): string {
  const openings = getSequence(p, cut.sequenceId).openings;
  return [
    `# Test plan: ${cut.name}`, '', ...cut.testPlan.map((l) => `- ${l}`), '',
    ...(openings && openings.variants.length > 1 ? ['## Openings', '', ...openings.variants.map((v) => `- **${v.label}**${v.id === openings.active ? ' (in this export)' : ''}: ${v.hypothesis}`), '', `All openings hand over to the same body at ${clockTime(framesToSec(openings.handoff, getSequence(p, cut.sequenceId).fps))}.`, ''] : []),
    ...(cut.derivedFrom ? ['## What changed', '', `${cut.derivedFrom.change}`, '', `Prediction: ${cut.derivedFrom.prediction}`, ''] : []),
  ].join('\n');
}

const rights = (a: Asset, dest: Destination | undefined): string => {
  const ok = dest ? a.rights.allowed[dest] ?? 'unknown' : 'unknown', where = dest ? DEST[dest] : 'this use';
  return [a.rights.provenance, a.rights.owner && `Owner: ${a.rights.owner}`, a.rights.license && `Licence: ${a.rights.license}`, ok === 'yes' ? `Marked as allowed on ${where}` : ok === 'no' ? `NOT allowed on ${where}` : `Permission for ${where} not recorded`, a.rights.note].filter(Boolean).join('. ');
};

interface Use { from: number; to: number; s0: number; s1: number }
export function sourceLog(full: Project, seqId: string, o: { cut?: Cut; research?: ResearchSnapshot | null } = {}): string {
  const p = withoutKeys(full);
  const seq = getSequence(p, seqId), t = (f: number) => clockTime(framesToSec(f, seq.fps));
  const uses = new Map<string, Use[]>(), shots = new Map<string, { from: number; to: number }[]>(), claims = new Map<string, { from: number; beat: string }>();
  const synths = new Set<string>();
  const add = <T>(m: Map<string, T[]>, k: string, v: T) => m.set(k, [...(m.get(k) ?? []), v]);
  const look: Parameters<typeof walk>[2] = (c, _t, s, offset, from, to) => {
    if (c.kind === 'video' || c.kind === 'audio') add(uses, c.assetId, { from, to, s0: sourceTimeAt(c, from - offset - c.start, s.fps), s1: sourceTimeAt(c, to - offset - c.start, s.fps) });
    else if (c.kind === 'image') add(uses, c.assetId, { from, to, s0: 0, s1: 0 });
    if (c.kind === 'capture') add(shots, c.captureId, { from, to });
    if (c.kind === 'scene3d') for (const pl of c.planes) {
      if (pl.source.type === 'capture' || pl.source.type === 'layer') add(shots, pl.source.captureId, { from, to });
      if (pl.source.type === 'asset') add(uses, pl.source.assetId, { from, to, s0: pl.source.sourceIn, s1: pl.source.sourceIn + framesToSec(to - from, s.fps) });
      // A surface in a 3D scene may play a whole sequence of its own.
      if (pl.source.type === 'sequence') walk(p, pl.source.sequenceId, look, offset + c.start, from, to, 1);
    }
    if (c.kind === 'synth') synths.add(c.generator);
    if (c.evidenceId && !claims.has(c.evidenceId)) claims.set(c.evidenceId, { from, beat: c.beat ?? '' });
  };
  walk(p, seqId, look);
  const out = [`# Source log: ${o.cut?.name ?? seq.name}`, '', `Project “${p.name}”. Times are minutes:seconds.`, ''];
  if (uses.size) {
    out.push('## Files', '');
    for (const [id, list] of uses) {
      const a = p.assets[id];
      if (!a) { out.push(`- ${id}: no longer in the project`); continue; }
      out.push(`### ${a.name}`, '', ...(a.testAsset ? ['**Generated test material, not a real recording.**', ''] : []), `- File: \`${a.file.path}\`${a.file.scope === 'project' ? ' (inside the project)' : ''}`, `- Rights: ${rights(a, o.cut?.destination)}`);
      const lines = list.map((u) => (a.kind === 'image' ? `shown ${t(u.from)}–${t(u.to)}` : `source ${clockTime(Math.min(u.s0, u.s1))}–${clockTime(Math.max(u.s0, u.s1))} used at ${t(u.from)}–${t(u.to)}`));
      out.push(...[...new Set(lines)].map((l) => `- ${l[0].toUpperCase()}${l.slice(1)}`), '');
    }
  }
  if (shots.size) {
    out.push('## Website shots', '');
    for (const [id, list] of shots) {
      const c = p.captures[id];
      if (!c) { out.push(`- ${id}: no longer in the project`); continue; }
      const rest = c.finalUrl !== full.captures[id].finalUrl ? '. The rest of the address is left out here, because it can be a private key' : '';
      out.push(`### ${c.name}`, '', `- Page: ${c.finalUrl}${c.pageTitle ? ` (“${c.pageTitle}”)` : ''}${rest}`, `- Filmed: ${c.capturedAt.replace('T', ' ').slice(0, 16)} UTC at ${c.viewport.width}×${c.viewport.height}${c.viewport.mobile ? ', phone layout' : ''}`);
      if (c.status !== 'ok') out.push(`- Status: ${c.status}${c.issues.length ? `. ${c.issues.join(' ')}` : ''}`);
      out.push(...new Set(list.map((u) => `- Shown at ${t(u.from)}–${t(u.to)}`)), '');
    }
  }
  if (synths.size) out.push('## Sound made by CUT', '', `${[...synths].sort().join(', ')}. Generated on this computer, so no third-party rights apply.`, '');
  if (claims.size) {
    out.push('## What each moment rests on', '');
    for (const [id, at] of [...claims].sort((a, b) => a[1].from - b[1].from)) {
      const e = p.evidence[id];
      if (!e) continue;
      const basis = { observed: 'CUT saw or heard this', quoted: 'Someone says this', attributed: 'The site says this; CUT could not demonstrate it' }[e.basis];
      out.push(`- ${t(at.from)}${at.beat ? ` (${at.beat})` : ''}: ${e.claim}${/[.!?…]$/.test(e.claim) ? '' : '.'} ${basis}${e.source.quote ? `: “${e.source.quote}”` : '.'}`);
    }
    out.push('');
  }
  if (o.research) out.push('## Research', '', `Mode: ${o.research.mode}. Retrieved ${day(o.research.retrievedAt)}. Full record in research.json.`, '');
  return out.join('\n');
}

/** Spreadsheets run cells that start with these characters as formulas. */
const cell = (v: string | number): string => { const s = String(v), safe = /^[=+\-@\t]/.test(s) && typeof v !== 'number' ? `'${s}` : s; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };

/** Every sound with its place and rights, plus suggested spots for music added inside the app. */
export function cueSheet(p: Project, seqId: string, dest?: Destination): string {
  const seq = getSequence(p, seqId), fps: Rational = seq.fps, t = (f: number) => clockTime(framesToSec(f, fps));
  const rows: (string | number)[][] = [['Start', 'End', 'Kind', 'Name', 'Source', 'Rights']];
  const kinds: Record<string, string> = { voice: 'Voice', source: 'Original sound', sfx: 'Effect', music: 'Music' };
  for (const a of flattenAudio(p, seqId).sort((x, y) => x.from - y.from)) {
    const asset = a.clip.kind === 'audio' ? p.assets[a.clip.assetId] : null;
    rows.push([t(a.from), t(a.to), kinds[a.bus] ?? a.bus, a.clip.name || (a.clip.kind === 'synth' ? a.clip.generator : asset?.name ?? a.clip.assetId), a.clip.kind === 'synth' ? 'Made by CUT' : asset?.file.path ?? 'missing', a.clip.kind === 'synth' ? 'No third-party rights' : asset ? rights(asset, dest) : 'unknown']);
  }
  for (const m of seq.markers) if (m.kind === 'cue') rows.push([t(m.frame), '', 'Suggested in-app music', m.label, typeof m.data?.suggestion === 'string' ? m.data.suggestion : '', 'Use only sounds your account may use in the app']);
  return rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}
