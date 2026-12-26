/**
 * A stand-in server for working on the interface alone. Loaded only by the dev server and only with ?mock=<scene>:
 * empty, home, opening, making, done, failed, offline. Everything in here is invented and none of it is ever built.
 */
import {
  activateOpening, applyChange, Asset, createProject, Cut, DEFAULT_RENDER, Evidence, makeSequence, makeTrack, SequenceClip, StoryIdea,
  type Capability, type Capture, type ExportRecord, type Health, type Job, type Project, type ProjectPayload, type ProjectSummary, type ResearchSnapshot, type ServerEvent,
} from '@cut/core';
import { api, ApiFailure, OFFLINE_MESSAGE, url, type BrowseResult } from '../api.ts';
import { openingHash } from '../lib/content-hash.ts';

const M = __MOCK_MEDIA__;
const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
let send: (e: ServerEvent) => void = () => {};

class FakeEvents {
  onopen: (() => void) | null = null; onmessage: ((m: { data: string }) => void) | null = null; onerror: (() => void) | null = null;
  constructor(live: boolean) { setTimeout(() => (live ? this.onopen?.() : this.onerror?.()), 30); if (live) send = (e) => this.onmessage?.({ data: JSON.stringify(e) }); }
  close(): void {}
}

function sampleProject(kind: 'web' | 'both', withCuts: boolean): Project {
  const p = createProject(kind === 'web' ? 'whenworks.app' : 'WhenWorks launch', { topic: 'planning a trip with friends', audience: 'the one friend who always organises', assumed: ['topic', 'audience', 'language', 'goal', 'voice'] }, 'prj_mock');
  p.settings.research = 'on';
  p.sites = [{ url: 'http://localhost:4100/', title: 'WhenWorks', productName: 'WhenWorks', description: '', promise: 'Find the one weekend everybody can make.', audience: '', problem: '', colors: ['#2459ff', '#f4efe6', '#1b1b1b'], fonts: ['Bricolage Grotesque'], interactive: true, pages: [{ url: 'http://localhost:4100/', title: 'WhenWorks', fingerprint: '' }], claims: [{ text: 'Trusted by thousands of groups', url: 'http://localhost:4100/', verified: false }], capturedAt: at(14) }];
  ['a0', 'a1', 'a2', 'a3'].forEach((f, i) => {
    p.captures[`cap${i}`] = { id: `cap${i}`, name: ['Everyone’s weekends', 'Tapping people in', 'One date left', 'The date, close up'][i], url: p.sites[0].url, finalUrl: p.sites[0].url, pageTitle: '', capturedAt: at(14), viewport: { width: 390, height: 844, dpr: 3, mobile: true }, script: [], frames: [{ t: 0, file: `${f}.jpg`, hash: '' }], durationSec: 3 + i, events: [], anchors: [], layers: [], fingerprint: { text: '', dom: '', style: '', resources: [] }, status: i === 1 ? 'stale' : 'ok', issues: [] } satisfies Capture;
  });
  if (kind === 'both') {
    const clip = (id: string, name: string, sec: number, o: Partial<Asset> = {}) => { p.assets[id] = Asset.parse({ id, kind: 'video', name, origin: 'import', file: { path: `/Users/you/Movies/trip/${name}`, scope: 'original' }, video: { width: 1080, height: 1920, durationSec: sec, fps: 29.97 }, audio: { streams: 1, channels: 2, sampleRate: 48000, durationSec: sec }, derived: { proxy: 'c.mp4' }, rights: { provenance: 'Imported from this computer' }, ...o }); };
    clip('ast1', 'founder-take-2.mov', 214, { transcriptId: 'tr1' }); clip('ast2', 'IMG_4471.MOV', 48, { audio: undefined }); clip('ast3', 'workbench wide.mp4', 1312, { derived: {} }); clip('ast4', 'room-tone.wav', 30, { kind: 'audio', video: undefined, derived: { waveform: 'x' } }); clip('ast5', 'IMG_4468.MOV', 21, { offline: true });
    const lines = ['Okay, so I have been the one planning this trip for three years.', 'Every year it is the same thing.', 'Six people, eight weekends, and nobody answers.', 'So I sat down and built the dumbest possible version.', 'You tap the weekends you can do. That’s it.', 'And then there was one date left, and I just went quiet.', 'Sorry, let me say that again.', 'There was one date left.'];
    p.transcripts.tr1 = { id: 'tr1', assetId: 'ast1', lang: 'en', engine: 'mock', imported: false, speakers: { s1: { label: 'Speaker 1' } }, words: lines.flatMap((l, i) => l.split(' ').map((text, k) => ({ t0: i * 5 + k * 0.3, t1: i * 5 + k * 0.3 + 0.25, text }))), sentences: lines.map((text, i) => ({ id: `s${i}`, w0: 0, w1: 1, t0: i * 5, t1: i * 5 + 4, text, speaker: 's1' })) };
  }
  const ev = (id: string, source: Evidence['source'], claim: string) => { p.evidence[id] = Evidence.parse({ id, studio: source.assetId ? 'footage' : 'website', kind: 'state', claim, basis: 'observed', source }); };
  ev('e1', { captureId: 'cap0' }, ''); ev('e2', { captureId: 'cap2' }, ''); ev('e3', { captureId: 'cap3' }, ''); ev('e4', { assetId: 'ast1', t0: 25 }, ''); ev('e5', { captureId: 'cap1' }, '');
  const idea = (o: Partial<StoryIdea> & Pick<StoryIdea, 'id' | 'title' | 'hook'>) => StoryIdea.parse({ studio: 'website', archetype: 'challenge', firstFrame: 'Six rows of weekends that do not line up', viewer: 'Whoever ends up planning the group trip', payoff: 'One weekend stays lit after the sixth person is added', shareLine: 'this is literally us every summer', whyWatch: 'You want to know if any date survives', sourceNote: 'The calendar on the home page', evidence: ['e1'], beats: [], score: { total: 0.8 }, ...o });
  if (withCuts || kind === 'web') p.ideas = [
    idea({ id: 'i1', title: 'Can we even go?', hook: 'Six friends. Eight weekends. Can we even go?' }),
    idea({ id: 'i2', title: 'The date first', archetype: 'outcome-first', hook: '12 July. That’s the only one.', firstFrame: 'The surviving date, filling the frame', evidence: ['e2'], whyWatch: 'The answer comes first, so the question is how', shareLine: 'ok who’s booking it' }),
    idea({ id: 'i3', title: 'The planner', archetype: 'recognition', hook: 'When you’re the only one planning the group trip', firstFrame: 'One person’s row filled in, five empty', evidence: ['e5'], payoff: 'Everyone answers with one tap each', shareLine: 'tagging you because it’s you' }),
    ...(kind === 'both' ? [idea({ id: 'i4', title: 'He went quiet', studio: 'combined', archetype: 'founder', hook: '“There was one date left, and I just went quiet.”', firstFrame: 'The founder, mid-sentence, looking away', evidence: ['e4'], sourceNote: 'founder-take-2.mov, with the calendar beside it', viewer: 'People who build things for their own friends', payoff: 'The screen shows the date he is talking about', whyWatch: 'A real reaction, then the thing that caused it' })] : []),
    idea({ id: 'i5', title: 'How to pick a date in one minute', archetype: 'tutorial', hook: 'Pick a date for six people in one minute', evidence: ['e3'], firstFrame: 'A thumb over the first empty row' }),
    idea({ id: 'i6', title: 'Last person ruins it', archetype: 'funny', hook: 'Five of us were free. Then Sam answered.', evidence: ['e1'], variationOf: 'i1', payoff: 'Seven dates vanish at once and one stays', firstFrame: 'Five rows agree on eight dates' }),
    idea({ id: 'i7', title: 'Trusted by thousands', hook: '', status: 'rejected', rejectedReason: 'The site says it, but nothing on the page shows it. CUT does not repeat it as fact.' }),
  ];
  if (!withCuts) return p;
  const cut = (n: number, destination: Cut['destination'], ideaId: string, name: string, direction: Cut['direction'], warnings: string[] = []) => {
    const id = `seq${n}`, vs = ['The question first', 'The answer first', 'Nobody is free'].map((label, i) => ({ id: `${id}v${i}`, label, sequenceId: `${id}o${i}`, hypothesis: ['People stay to see whether any date works.', 'The result up front suits viewers who swipe quickly.', 'A dead end first makes the one good date matter more.'][i] }));
    p.sequences[id] = { ...makeSequence({ id, name, width: 1080, height: 1920, duration: 420, tracks: [makeTrack('visual', 'Opening', [SequenceClip.parse({ kind: 'sequence', id: 'x', sequenceId: vs[0].sequenceId, start: 0, duration: 105, box: [1080, 1920], transform: { x: 540, y: 960 } })])] }), openings: { handoff: 105, clipId: 'x', active: vs[0].id, variants: vs } };
    for (const v of vs) p.sequences[v.sequenceId] = makeSequence({ id: v.sequenceId, name: v.label, width: 1080, height: 1920, duration: 105, role: 'opening' });
    p.cuts.push(Cut.parse({ id: `cut${n}`, ideaId, destination, sequenceId: id, name, look: 'creator', direction, warnings, covers: [{ frame: 0, label: 'First frame' }], createdAt: at(4), promise: { text: 'You will see whether any weekend works', paidAtFrame: 210 }, testPlan: ['Post the question opening first, at the time you usually post.', 'After 24 hours compare average watch time with your last three posts.'], post: { caption: 'Every summer the same group chat.\nSix people, eight weekends, one date.', title: 'One date left', searchPhrases: destination === 'shorts' ? [] : [{ phrase: 'how to find a date everyone can do', why: 'It is the exact task the video shows.' }], hashtags: ['grouptrip'] } }));
  };
  cut(1, 'tiktok', 'i1', 'Can we even go?', { opening: 'The question over six rows that do not line up', shots: 'Follows each tap, then holds on the last date', sound: 'Taps set the rhythm. No music until the date appears', text: 'High and left, clear of the buttons', ending: 'Stops on a question', voice: 'captions' });
  cut(2, 'reels', 'i3', 'The planner', { opening: 'One filled row and five empty ones', shots: 'Starts tight on a name and widens to the group', sound: 'Quiet bed that opens up when everyone has answered', text: 'Centred serif lines, one at a time', ending: 'Holds the calendar for two beats', voice: 'narration' }, ['The caption at 0:06 is on screen for 1.1 s, which is short for nine words.']);
  if (kind === 'both') cut(3, 'shorts', 'i4', 'He went quiet', { opening: 'The founder mid-sentence', shots: 'Cuts from his face to the screen on “one date”', sound: 'His voice and the real pause', text: 'Word-by-word captions', ending: 'Loops back to the first look', voice: 'source' });
  return p;
}

function sampleExports(p: Project): ExportRecord[] {
  return p.cuts.slice(0, 3).flatMap((c, i) => {
    const file = ['a', 'b', 'c'][i];
    const rec = (id: string, v: number, f: string): ExportRecord => ({ id, projectId: p.id, sequenceId: c.sequenceId, cutId: c.id, destination: c.destination, name: c.name, createdAt: at(3), file: `${f}.mp4`, bytes: 8_412_000, width: 1080, height: 1920, durationSec: 14, fps: 30, settings: { ...DEFAULT_RENDER }, contentHash: i === 1 ? 'older' : openingHash(p, c.sequenceId, `${c.sequenceId}v${v}`)!, encoder: 'libx264', loudness: { lufs: -14.1, truePeak: -1.2 }, sidecars: [{ kind: 'first-frame', file: `${f}0.jpg` }, { kind: 'cover', file: `${f}2.jpg` }, { kind: 'srt', file: 'captions.srt' }, { kind: 'vtt', file: 'captions.vtt' }, { kind: 'clean-mix', file: 'clean-mix.wav' }, { kind: 'post', file: 'post.txt' }, { kind: 'sources', file: 'sources.md' }, { kind: 'plan', file: 'test-plan.md' }, { kind: 'project', file: 'project.cut' }, { kind: 'research', file: 'research.json' }], qa: [{ id: 'size', label: 'Frame size', status: 'pass', detail: '1080×1920 at 30 fps' }, { id: 'sync', label: 'Sound and picture', status: 'pass', detail: 'Both run 14.00 s' }, { id: 'loud', label: 'Loudness', status: 'pass', detail: '−14.1 LUFS, peak −1.2 dB' }, { id: 'safe', label: 'App overlays', status: i === 1 ? 'warn' : 'pass', detail: i === 1 ? 'The last line reaches under the caption area' : 'Text stays clear of buttons and captions', frame: i === 1 ? 330 : undefined }, { id: 'eye', label: 'Watched by a person', status: 'not-run', detail: 'CUT cannot judge this. Watch it once before posting.' }] });
    const openings = i === 0 ? ['a', 'a2', 'a3'].map((f, k) => rec(`o${k}`, k, f)).slice(1) : [];
    return i === 2 ? [] : [rec(`exp${i}`, 0, file), ...openings];
  });
}

const research = (): ResearchSnapshot => ({
  id: 'r1', version: 1, retrievedAt: at(12), mode: 'mixed', frozen: false, query: { terms: ['group trip planning', 'friends travel'], audience: 'friends planning trips', market: 'broad', platforms: ['tiktok', 'reels', 'shorts'] },
  sources: [{ id: 'a', name: 'GDELT news index', url: 'https://www.gdeltproject.org/', status: 'ok', note: '14 articles on group travel', retrievedAt: at(12), covers: '19 to 26 Dec 2026' }, { id: 'b', name: 'TikTok Creative Center', url: 'https://ads.tiktok.com/business/creativecenter', status: 'blocked', note: 'Needs a signed-in browser', retrievedAt: null, covers: null }, { id: 'c', name: 'Later, Reels trends', url: 'https://later.com/blog/instagram-reels-trends/', status: 'cached', note: 'Saved copy', retrievedAt: at(1500), covers: '25 Dec 2026' }],
  observations: [{ id: 'o1', title: 'Tight crop, then the wider picture', idea: 'reveal', platform: 'reels', market: null, niche: null, language: 'en', sourceId: 'c', url: 'https://later.com/blog/instagram-reels-trends/', creator: null, publishedAt: at(1500), retrievedAt: at(1500), period: null, basis: 'reported', sponsorship: 'unknown', attributes: {}, metrics: [], quality: 0.4, limitations: [] }],
  trends: [{ id: 't1', name: 'Tight crop, then the wider picture', idea: 'Start on a detail that raises a question and widen to answer it.', platforms: ['reels'], observationIds: ['o1'], windows: [], direction: 'unknown', popularity: null, growth: null, creators: null, quality: 0.4, fit: 0.8, fitWhy: 'The calendar has one cell worth starting on.', decision: 'applied', choice: 'The Reel opens on one name and widens to the whole group.' }, { id: 't2', name: 'Four seasons in one clip', idea: 'The same place across a year.', platforms: ['tiktok'], observationIds: [], windows: [], direction: 'unknown', popularity: null, growth: null, creators: null, quality: 0.3, fit: 0.1, fitWhy: 'There is no seasonal material in this project.', decision: 'rejected', choice: '' }],
  searches: [], evergreen: [{ id: 'v1', principle: 'Name one viewer and a situation they know', basis: 'Perceived community alignment and sharing', url: 'https://pmc.ncbi.nlm.nih.gov/articles/PMC12215788/' }],
  why: [{ choice: 'The Reel starts tight and widens', because: 'A dated roundup described this pattern, and the calendar has a detail that raises a question.', trendId: 't1' }, { choice: 'The TikTok names a specific predicament', because: 'A shared situation is a better reason to send a clip than a product introduction.', evergreenId: 'v1' }],
  limitations: ['Creator counts were not available from any source.', 'No platform analytics were read.'],
});

const job = (o: Partial<Job> & Pick<Job, 'id' | 'kind' | 'title'>): Job => ({ projectId: 'prj_mock', state: 'running', progress: 0.42, stages: [], createdAt: at(1), input: {}, resumable: true, ...o });
const makeJob = () => job({ id: 'j1', kind: 'make', title: 'Making 3 cuts', etaSec: 140, result: { cutIds: ['cut1', 'cut2', 'cut3'] }, stages: [{ id: 'research', label: 'Checking what is moving in this topic', state: 'skipped', detail: 'Checked earlier today' }, { id: 'ideas', label: 'Choosing stories', state: 'done' }, ...['TikTok: Can we even go?', 'Reel: The planner', 'Short: He went quiet'].map((l, i) => ({ id: `direct${i}`, label: `Directing ${l}`, state: 'done' as const })), { id: 'render0', label: 'Rendering TikTok: Can we even go?', state: 'done' }, { id: 'render1', label: 'Rendering Reel: The planner', state: 'running', progress: 0.38, detail: 'Drawing frames, 41 frames a second' }, { id: 'render2', label: 'Rendering Short: He went quiet', state: 'waiting' }] });

const cap = (id: string, label: string, status: Capability['status'], detail: string, o: Partial<Capability> = {}): Capability => ({ id, label, status, detail, local: true, ...o });
const health: Health = { ok: true, version: '0.1.0', platform: 'darwin', arch: 'arm64', dataDir: '/Users/you/CUT', capabilities: [cap('ffmpeg', 'Video encoding', 'ready', 'ffmpeg 7.1 with VideoToolbox'), cap('browser', 'Website filming', 'ready', 'Chromium 143'), cap('speech', 'Transcription', 'missing', 'Speech stays untranscribed until this is installed. You can import subtitles instead.', { fix: { label: 'Download', action: 'download', value: 'asr-parakeet-v3', bytes: 488_140_948 } }), cap('research', 'Trend research', 'ready', 'Sends only topic, audience and market', { local: false }), cap('claude', 'Claude for wording', 'optional', 'CUT writes on this computer without it.', { local: false, fix: { label: 'Key', action: 'key', value: 'ANTHROPIC_API_KEY' } })] };

export async function install(): Promise<void> {
  const scene = new URLSearchParams(location.search).get('mock') || 'home';
  const live = scene !== 'offline';
  let project = sampleProject(scene === 'opening' ? 'web' : 'both', !['opening', 'reading'].includes(scene));
  if (scene === 'opening') { project.sites = []; project.captures = {}; project.ideas = []; }
  let rev = 12, exports = scene === 'done' || scene === 'making' ? sampleExports(project) : [];
  if (scene === 'making') exports = exports.slice(0, 1);
  if (scene === 'failed') { exports = []; project.cuts = []; project.ideas = []; }
  const payload = (): ProjectPayload => ({ project, rev, canUndo: rev > 12, canRedo: false, undoLabel: rev > 12 ? 'last change' : undefined });
  const summaries: ProjectSummary[] = scene === 'empty' || scene === 'offline' ? [] : [
    { id: 'prj_mock', name: 'WhenWorks launch', createdAt: at(200), updatedAt: at(4), studios: ['website', 'footage'], thumb: `${M}a2.jpg`, cuts: 3, exports: 5, durationSec: 1625, offlineAssets: 1 },
    { id: 'p2', name: 'Fixing the hiss on a 1970s amplifier, second attempt', createdAt: at(4000), updatedAt: at(190), studios: ['footage'], thumb: `${M}c1.jpg`, cuts: 6, exports: 9, durationSec: 2710, offlineAssets: 0 },
    { id: 'p3', name: 'whenworks.app', createdAt: at(9000), updatedAt: at(2900), studios: ['website'], thumb: `${M}b0.jpg`, cuts: 3, exports: 3, offlineAssets: 0 },
    { id: 'p4', name: 'Episode 41', createdAt: at(30000), updatedAt: at(21000), studios: ['footage'], cuts: 0, exports: 0, durationSec: 2702, offlineAssets: 0 },
  ];
  const jobs: Job[] = scene === 'opening' ? [job({ id: 'j0', kind: 'site', title: 'Reading localhost:4100', progress: null, etaSec: undefined, resumable: false, input: { url: 'http://localhost:4100' }, stages: [{ id: 'look', label: 'Exploring localhost:4100', state: 'running', detail: 'Tapping “Priya”' }, { id: 'research', label: 'Checking what is moving in this topic', state: 'skipped', detail: 'Research is off' }, { id: 'ideas', label: 'Finding stories', state: 'waiting' }] })]
    : scene === 'making' ? [makeJob(), job({ id: 'j2', kind: 'media', title: 'Getting 4 files ready', progress: 0.7, state: 'paused', stages: [] })]
      : scene === 'failed' ? [job({ id: 'j3', kind: 'site', title: 'Opening localhost:4100', state: 'failed', error: { message: 'Nothing answered at localhost:4100.', hint: 'Start your site, check the port, then try again.', retryable: true } }), job({ id: 'j4', kind: 'render', title: 'Exporting “The planner”', state: 'interrupted', error: { message: 'CUT stopped while this was running.', hint: 'Resume to continue with the parts that were already finished.', retryable: true } }), job({ id: 'j5', kind: 'media', title: 'Getting 2 files ready', state: 'done', result: { warnings: ['IMG_4471.MOV has no sound, so CUT worked from the picture alone.'] } })] : [];

  const refuse = () => { throw new ApiFailure(0, OFFLINE_MESSAGE, 'Start it again with ./cut in the CUT folder.'); };
  const ok = <T>(make: () => T) => async (): Promise<T> => { await new Promise((r) => setTimeout(r, 120)); return live ? make() : refuse(); };
  const variant = (seq: string): string => { const m = seq.match(/^seq(\d)(?:o(\d))?$/); return m ? (m[2] && m[2] !== '0' ? `a${Number(m[2]) + 1}0` : `${'abc'[Number(m[1]) - 1]}0`) : 'a0'; };
  Object.assign(url, {
    file: (_: string, path: string) => (path.startsWith('/') ? path : `${M}${path}`), original: () => `${M}c.mp4`,
    still: (_: string, seq: string) => `${M}${variant(seq)}.jpg`, assetFrame: (_: string, id: string) => `${M}c${id === 'ast2' ? 1 : id === 'ast3' ? 2 : 0}.jpg`,
  } satisfies Partial<typeof url>);
  Object.assign(api, {
    events: () => new FakeEvents(live) as unknown as EventSource,
    health: ok(() => health), models: ok(() => [{ id: 'asr-parakeet-v3', label: 'Transcription, 25 languages', purpose: 'Turns speech into text with a time for every word.', bytes: 488_140_948, state: 'missing' as const }, { id: 'tts-kokoro-en', label: 'Narrator', purpose: 'Reads scripts aloud in eleven English voices.', bytes: 319_625_534, state: 'ready' as const }]),
    writer: ok(() => cap('writer', 'Qwen3 4B, on this computer', 'ready', 'Suggests wording. Nothing leaves this computer for it.')), researchNewProjects: async (on: boolean) => cap('research', 'Trend research', on ? 'ready' : 'optional', 'Sends everyday words from the topic', { local: false }), editNotes: async (_: string, id: string) => ({ notes: project.cuts.find((c) => c.id === id)?.warnings ?? [] }),
    projects: ok(() => structuredClone(summaries)), project: ok(payload), createProject: ok(payload), duplicateProject: ok(payload), deleteProject: ok(() => ({ trashed: '/x/prj~1' })), restoreProject: ok(payload),
    updateProject: async (_: string, c: { name?: string }) => { if (c.name) project = { ...project, name: c.name }; rev++; return payload(); },
    patch: async (_: string, r: { patches: Parameters<typeof applyChange>[1] }) => { if (!live) refuse(); await new Promise((d) => setTimeout(d, 200)); project = applyChange(project, r.patches); return { rev: ++rev }; },
    undo: ok(payload), redo: ok(payload), exports: ok(() => exports), jobs: ok(() => jobs), research: ok(research), startResearch: ok(() => job({ id: 'jr', kind: 'research', title: 'Research', state: 'done' })),
    versions: ok(() => [{ id: 'v2', label: 'Before making cuts', createdAt: at(6), rev: 8, auto: true, cuts: 0 }, { id: 'v1', label: 'Friday, the good one', createdAt: at(1500), rev: 3, auto: false, cuts: 3 }]),
    version: ok(() => ({ project: { ...project, cuts: project.cuts.slice(0, 1), brief: { ...project.brief, audience: 'everyone' } } })), restoreVersion: ok(payload), saveVersion: ok(() => undefined),
    switchOpening: async (_: string, cutId: string, v: string) => { const seq = project.cuts.find((c) => c.id === cutId)!.sequenceId; project = structuredClone(project); activateOpening(project, seq, v); rev++; return payload(); },
    make: ok(makeJob), render: ok(() => job({ id: 'j9', kind: 'render', title: 'Exporting' })), renderOpenings: ok(() => job({ id: 'j8', kind: 'opening', title: 'Making openings', input: { cutId: 'cut1' } })), ideas: ok(makeJob), addSite: ok(() => jobs[0] ?? makeJob()), addPaths: ok(makeJob), upload: ok(makeJob),
    cancelJob: async (id: string) => ({ ...jobs.find((j) => j.id === id)!, state: 'cancelled' as const }), pauseJob: async (id: string) => ({ ...jobs.find((j) => j.id === id)!, state: 'paused' as const }), resumeJob: async (id: string) => ({ ...jobs.find((j) => j.id === id)!, state: 'running' as const }), reveal: ok(() => undefined),
    browse: ok((): BrowseResult => ({ path: '/Users/you/Movies', parent: '/Users/you', roots: [{ label: 'Home', path: '/Users/you' }, { label: 'Movies', path: '/Users/you/Movies' }, { label: 'Desktop', path: '/Users/you/Desktop' }], entries: [{ name: 'trip', path: '/Users/you/Movies/trip', kind: 'folder' }, { name: 'podcast', path: '/Users/you/Movies/podcast', kind: 'folder' }, { name: 'IMG_4471.MOV', path: '/Users/you/Movies/IMG_4471.MOV', kind: 'video', size: 182_000_000 }, { name: 'IMG_4472.MOV', path: '/Users/you/Movies/IMG_4472.MOV', kind: 'video', size: 96_400_000 }, { name: 'interview-left-mic.wav', path: '/Users/you/Movies/interview-left-mic.wav', kind: 'audio', size: 604_000_000 }, { name: 'logo.png', path: '/Users/you/Movies/logo.png', kind: 'image', size: 48_000 }] })),
  } as unknown as Partial<typeof api>);
}
