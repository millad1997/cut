import { mkdirSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { assertMayApply, ConsentRequiredError, findDrops, InsightsStore, judgePrediction, migrate, nextExperiment, noteFrom, notesFor, parseRetention, planOutcome, previewImport, proposeAlternate, settleOutcome, type Outcome } from '../src/index.ts';
import { curve, makeProject, record } from './helpers.ts';

const root = join(import.meta.dirname, '../../../.cut-test/insights');
mkdirSync(root, { recursive: true });
const dir = mkdtempSync(join(root, 'store-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const CSV = 'URL,Title,Posted,Checked at,Duration,Paid,Trial,Views,Reach,Saves\nhttps://www.instagram.com/reel/AAA/,One,2026-12-01 10:00,2026-12-02 10:00,14,no,no,"1,200",900,12\nhttps://www.instagram.com/reel/BBB/,Two,2026-12-03 10:00,2026-12-04 10:00,13,no,no,800,,\n';
const preview = (text: string, x = {}) => previewImport({ name: 'mine.csv', text, timeZone: 'UTC', ...x });

describe('the playbook file', () => {
  it('imports once, then only what changed, and never overwrites a value with a blank', () => {
    const s = new InsightsStore(join(dir, 'deep/insights.sqlite'));
    if (process.platform !== 'win32') expect(statSync(join(dir, 'deep/insights.sqlite')).mode & 0o077).toBe(0);
    expect(s.commit(preview(CSV))).toMatchObject({ postsAdded: 2, readingsAdded: 2, alreadyImported: false });
    expect(s.commit(preview(CSV))).toMatchObject({ postsAdded: 0, postsUpdated: 0, readingsAdded: 0, readingsUpdated: 0, unchanged: 2, alreadyImported: true });
    expect(s.commit(preview(CSV.replace('"1,200",900,12', '"1,250",,').replace('800,,', '800,700,5')))).toMatchObject({ postsAdded: 0, readingsAdded: 0, readingsUpdated: 2 });
    const [two, one] = s.records();
    const v = (r: typeof one, n: string) => r.snapshots[0].metrics.find((m) => m.name === n)!.value;
    expect([v(one, 'views'), v(one, 'reach'), v(one, 'saves'), v(two, 'reach')]).toEqual([1250, 900, 12, 700]);
    expect(one.snapshots[0]).toMatchObject({ bucket: '24h', hoursSincePosting: 24 });
    // A later reading of the same post is a second snapshot, found through its link alone.
    s.commit(preview('Link,As of,Views\nhttps://instagram.com/reel/AAA/?utm=1,2026-12-08 10:00,5000\n'));
    expect(s.record(one.post.id)!.snapshots.map((x) => x.bucket).sort()).toEqual(['24h', '7d']);
    expect(s.records()).toHaveLength(2);
    s.close();
  });
  it('works out ages again when the posting time is learned later', () => {
    const s = new InsightsStore(':memory:');
    const { postIds: [id] } = s.commit(preview('Post ID,As of,Views\n77,2026-12-02 10:00,5\n', { defaults: { platform: 'tiktok' } }));
    expect(s.record(id)!.snapshots[0].bucket).toBe('other');
    s.savePost({ ...s.post(id)!, uploadedAt: '2026-12-01T10:00:00.000Z', uploadedPrecision: 'time' });
    expect(s.record(id)!.snapshots[0]).toMatchObject({ bucket: '24h', hoursSincePosting: 24 });
    s.close();
  });
  it('remembers which edit was posted, even after the project changes', () => {
    const s = new InsightsStore(':memory:'), { project, cut } = makeProject(), { postIds: [id] } = s.commit(preview(CSV));
    const a = s.linkCut(id, project, cut);
    expect(a).toMatchObject({ cutId: 'cut1', projectId: 'prj_test', brand: 'Weekender', creative: { openingLabel: 'The problem' } });
    project.sequences.main.tracks[2].clips[0].name = 'renamed';
    expect(s.linkCut(id, project, cut).creative!.hash).toBe(a.creative!.hash);
    (project.sequences.main.tracks[2].clips[0] as { text: string }).text = 'Everyone picks.';
    expect(s.linkCut(id, project, cut).creative!.hash).not.toBe(a.creative!.hash);
    expect(s.records({ projectId: 'prj_test' })).toHaveLength(1);
    s.close();
  });
  it('exports, restores and resets completely', () => {
    const s = new InsightsStore(join(dir, 'a.sqlite')), { postIds: [id] } = s.commit(preview(CSV));
    const c = parseRetention({ name: 'r', durationSec: 14, text: 'time,retention %\n0,100\n3,80\n6,70\n9,66\n12,60' });
    if (!c.ok) throw new Error(c.reason);
    s.saveCurve(id, c.curve); s.saveCurve(id, { ...c.curve, id: 'again' });
    expect(s.record(id)!.curves).toHaveLength(1);
    const n = s.saveNote({ kind: null, text: 'x', scope: 'project', projectId: 'p', brand: null, status: 'hypothesis', evidence: { text: '', outcomeIds: [], postIds: [] }, createdAt: '2026-12-01' });
    s.grantConsent(n.id, { projectId: null, brand: 'Other' });
    const out = JSON.parse(JSON.stringify(s.export()));
    const t = new InsightsStore(':memory:');
    expect(t.restore(out)).toEqual({ posts: 2, readings: 2, graphs: 1 });
    expect({ ...t.export(), exportedAt: '' }).toEqual({ ...out, exportedAt: '' });
    expect(t.commit(preview(CSV))).toMatchObject({ postsAdded: 0, unchanged: 2 });
    out.posts[0].platform = 'myspace';
    expect(() => t.restore(out)).toThrow(/damaged \(posts\.0\.platform/);
    s.reset();
    expect({ ...s.export(), exportedAt: '' }).toEqual({ format: 'cut-insights', version: 1, exportedAt: '', posts: [], snapshots: [], curves: [], outcomes: [], notes: [], consents: [], imports: [] });
    expect(s.commit(preview(CSV))).toMatchObject({ postsAdded: 2, alreadyImported: false });
    s.close(); t.close();
  });
  it('keeps data between versions, shares a file politely, and refuses a newer one', () => {
    const file = join(dir, 'm.sqlite'), s = new InsightsStore(file);
    s.commit(preview(CSV)); s.close();
    const db = new DatabaseSync(file);
    migrate(db, ['', 'CREATE TABLE insights_extra (id TEXT)']);
    expect(() => migrate(db, ['', '', 'CREATE TABLE half (id TEXT); NOT SQL'])).toThrow();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name='half'").get()).toBeUndefined();
    expect((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(0);
    expect(db.prepare('SELECT count(*) n FROM insights_posts').get()).toEqual({ n: 2 });
    db.close();
    expect(() => new InsightsStore(file)).toThrow(/newer version of CUT/);
  });
  it('stores nothing when any row is refused', () => {
    const s = new InsightsStore(':memory:'), { postIds: [id] } = s.commit(preview(CSV));
    expect(() => s.commit(preview('Platform,Views\nTikTok,5\n', { defaults: { postId: id } }))).toThrow(/on reels, and line 2 is about tiktok/);
    expect(() => s.commit(preview('nothing here'))).toThrow();
    expect(s.imports()).toHaveLength(1);
    s.close();
  });
});

describe('learning', () => {
  const { project, cut } = makeProject(), first = curve([[5.8, 6.4, 0.3]], { views: 6000 }), report = findDrops(first, project, 'main', { cut });
  const alt = proposeAlternate(project, cut, report.drops[0], { kind: 'payoff-forward', curve: first });
  if (!alt.ok) throw new Error('no alternate');
  const pair = (x: Parameters<typeof curve>, y: Parameters<typeof curve>, over = {}) => { const a = record({}, { views: 6000 }, 170), b = record(over, { views: 6000 }, 170); a.curves = [curve(...x)]; b.curves = [curve(...y)]; return judgePrediction(alt.prediction, a, b); };

  it('judges a prediction only on graphs that can settle it', () => {
    expect(pair([[[5.8, 6.4, 0.3]], { views: 6000 }], [[], { views: 6000 }])).toMatchObject({ result: 'held' });
    expect(pair([[[5.8, 6.4, 0.3]], { views: 6000 }], [[[3, 4, 0.6]], { views: 6000 }])).toMatchObject({ result: 'reversed' });
    expect(pair([[[5.8, 6.4, 0.3]], { views: 60 }], [[], { views: 60 }])).toMatchObject({ result: 'inconclusive' });
    expect(pair([[], { views: 6000 }], [[], { views: 6000 }])).toMatchObject({ result: 'inconclusive' });
    expect(pair([[]], [[]], { sponsorship: 'paid' }).why).toMatch(/not like for like/);
    expect(judgePrediction(alt.prediction, record({}, {}, 170), record({}, {}, 170)).why).toMatch(/Neither post has a retention graph/);
  });

  const outcome = (result: Outcome['result'], kind: Outcome['kind'] = 'payoff-forward'): Outcome => ({ id: `o${kind}`, projectId: 'prj_test', brand: 'Weekender', baseCutId: 'cut1', cutId: null, postIds: [], kind, change: 'The result plays earlier.', prediction: null, result, evidence: '', at: '2026-12-20T00:00:00Z' });
  it('asks before using a lesson for an unrelated brand', () => {
    const s = new InsightsStore(':memory:'), n = s.saveNote(noteFrom(outcome('held'))!), other = { projectId: 'p2', brand: 'Bakery' };
    expect(noteFrom(outcome('inconclusive'))).toBeNull();
    expect(notesFor(s.notes(), s.consents(), { projectId: 'prj_test', brand: 'Weekender' }).usable).toHaveLength(1);
    const elsewhere = notesFor(s.notes(), s.consents(), other);
    expect(elsewhere.usable).toEqual([]);
    expect(elsewhere.needConsent[0].question).toMatch(/posts for Weekender\. Bakery is a different brand/);
    expect(() => assertMayApply(n, s.consents(), other)).toThrow(ConsentRequiredError);
    s.grantConsent(n.id, other);
    expect(() => assertMayApply(n, s.consents(), other)).not.toThrow();
    expect(() => assertMayApply(n, s.consents(), { projectId: 'p3', brand: 'Gym' })).toThrow();
    s.revokeConsent(n.id);
    expect(() => assertMayApply(n, s.consents(), other)).toThrow();
    // Two projects with no brand name are not the same brand.
    expect(notesFor([{ ...n, brand: null, scope: 'brand' }], [], { projectId: 'p4', brand: null }).usable).toEqual([]);
    s.close();
  });

  it('writes the prediction down first, then settles it from the two posts', () => {
    const s = new InsightsStore(':memory:'), planned = s.saveOutcome(planOutcome(alt, cut, project));
    expect(planned).toMatchObject({ result: 'pending', baseCutId: 'cut1', cutId: alt.cut.id, brand: 'Weekender' });
    const a = record({}, { views: 6000 }, 170), b = record({}, { views: 6000 }, 170);
    a.curves = [first]; b.curves = [curve([], { views: 6000 })];
    s.saveOutcome(settleOutcome(s.outcomes('prj_test')[0], a, b));
    const [done] = s.outcomes();
    expect(done).toMatchObject({ id: planned.id, result: 'held', postIds: [a.post.id, b.post.id], prediction: alt.prediction });
    expect(noteFrom(done)).toMatchObject({ status: 'supported', scope: 'project', evidence: { text: expect.stringMatching(/repeat it before relying on it/) } });
    expect(() => settleOutcome(outcome('pending'), a, b)).toThrow(/No prediction was written down/);
    s.close();
  });
  it('recommends one experiment from the strongest evidence, and what would change its mind', () => {
    const a = nextExperiment({ project, cut, report, curve: first });
    expect(a).toMatchObject({ kind: 'payoff-forward', basis: 'measured' });
    expect(a.why[0]).toMatch(/points of the audience left between/);
    expect(a.reverseIf).toMatch(/no unusual drop near .* put the result back/);
    const b = nextExperiment({ project, cut, report, curve: first, outcomes: [outcome('reversed')] });
    expect(b.kind).not.toBe('payoff-forward');
    expect(b.passedOver[0]).toMatchObject({ kind: 'payoff-forward', why: expect.stringMatching(/was reversed/) });
  });
  it('is honest when there is nothing to go on', () => {
    expect(nextExperiment({ project, cut })).toMatchObject({ kind: 'swap-opening', basis: 'starting-point', why: [expect.stringMatching(/not a finding/), expect.any(String)] });
    const flat = curve();
    expect(nextExperiment({ project, cut, curve: flat, report: findDrops(flat, project, 'main') })).toMatchObject({ kind: 'collect', alternate: null });
    expect(nextExperiment({ project, cut, record: record({}, { views: 100 }) })).toMatchObject({ kind: 'collect', why: [expect.stringMatching(/no retention graph/), expect.any(String)] });
  });
  it('uses a comparison when there is no graph', () => {
    const hist = Array.from({ length: 8 }, (_, i) => record({}, { views: 5000, reach: 4000, skip_rate: 30 + (i % 3), sends: 40 }));
    const e = nextExperiment({ project, cut, record: record({}, { views: 5000, reach: 4000, skip_rate: 52, sends: 41 }), history: hist });
    expect(e).toMatchObject({ kind: 'swap-opening', basis: 'compared' });
    expect(e.why[0]).toMatch(/Skip rate is worse than your 8 comparable posts/);
  });
});
