/** Shared by setup and start. Uses only what ships with Node, because it runs before anything is installed. */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { accessSync, constants, existsSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const MAC = process.platform === 'darwin';
export const CUT_HOME = process.env.CUT_HOME || join(homedir(), 'CUT');

const paint = process.stdout.isTTY && !process.env.NO_COLOR;
const colour = (code) => (s) => (paint ? `\x1b[${code}m${s}\x1b[0m` : String(s));
export const bold = colour(1), dim = colour(2), red = colour(31), green = colour(32), yellow = colour(33);
export const say = (s = '') => console.log(s);
export const size = (bytes) => (bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`);
export class Problem extends Error { constructor(message, hint) { super(message); this.hint = hint; } }

/** Node 22.18 and 23.6 are the first versions that run TypeScript files directly. */
export function nodeOk([major, minor] = process.versions.node.split('.').map(Number)) { return major >= 24 || (major === 23 && minor >= 6) || (major === 22 && minor >= 18); }

/** Runs a program in the foreground with its own output. Resolves with the exit code. */
export function run(command, args, o = {}) {
  return new Promise((ok, no) => {
    const child = spawn(command, args, { cwd: ROOT, stdio: 'inherit', ...o });
    child.once('error', (e) => no(new Problem(`Could not run ${command}: ${e.message}`)));
    child.once('close', (code, signal) => ok(code ?? (signal === 'SIGINT' ? 130 : 1)));
  });
}
const read = (command, args, ms = 20_000) => { const r = spawnSync(command, args, { cwd: ROOT, encoding: 'utf8', timeout: ms, maxBuffer: 1 << 26 }); return { ok: r.status === 0, out: r.stdout ?? '', err: (r.stderr || r.error?.message || '').trim(), signal: r.signal }; };

const runnable = (f) => { try { accessSync(f, constants.X_OK); return statSync(f).isFile(); } catch { return false; } };
/** Apps opened from Finder do not get the shell's PATH, so Homebrew's folders are always searched. */
export function which(name) {
  for (const dir of [...(process.env.PATH ?? '').split(delimiter), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin']) if (dir && runnable(join(dir, name))) return join(dir, name);
  return null;
}

// ───────────── packages ─────────────

const json = (f) => JSON.parse(readFileSync(f, 'utf8'));
const stamp = (root) => join(root, 'node_modules', '.cut-install.json');
const want = (root) => ({ lock: createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex'), platform: `${process.platform}-${process.arch}` });

/** 'ok', 'missing' or 'stale'. Stale also covers a folder copied from another kind of computer. */
export function packagesState(root = ROOT) {
  const have = join(root, 'node_modules', '.package-lock.json');
  if (!existsSync(have)) return 'missing';
  const w = want(root);
  try { const s = json(stamp(root)); return s.lock === w.lock && s.platform === w.platform ? 'ok' : 'stale'; } catch { /* installed by hand: compare below */ }
  const locked = json(join(root, 'package-lock.json')).packages, installed = json(have).packages;
  for (const [path, p] of Object.entries(locked)) {
    if (!path || p.link || !path.startsWith('node_modules/')) continue;
    const i = installed[path];
    if (i ? i.version !== p.version : !p.optional && !p.peer) return 'stale';
  }
  return existsSync(join(root, 'node_modules', `sherpa-onnx-${w.platform}`)) || !locked['node_modules/sherpa-onnx-node'] ? 'ok' : 'stale';
}
export async function ensurePackages(root = ROOT) {
  const state = packagesState(root);
  if (state === 'ok') return false;
  say(state === 'missing' ? 'Installing CUT’s packages (about a minute the first time)…' : 'CUT has changed since its packages were installed. Updating them…');
  const npm = existsSync(join(dirname(process.execPath), 'npm')) ? join(dirname(process.execPath), 'npm') : 'npm';
  const code = await run(npm, ['ci', '--no-fund', '--no-audit'], { cwd: root });
  if (code) throw new Problem('The packages could not be installed.', 'Check the internet connection and read the npm messages above, then try again.');
  writeFileSync(stamp(root), JSON.stringify({ ...want(root), at: new Date().toISOString() }));
  return true;
}

// ───────────── what CUT needs from this computer ─────────────

/** @typedef {{ id: string, label: string, state: 'ok' | 'missing' | 'note', detail: string, fix?: string, essential?: boolean }} Finding */

/** The browser, the speech engine and the local writer are all built for macOS 14. Null elsewhere, or when the version cannot be read. @returns {Finding | null} */
export function checkMacos(version = MAC ? read('/usr/bin/sw_vers', ['-productVersion']).out.trim() : '') {
  const major = parseInt(version, 10), base = { id: 'macos', label: 'macOS', essential: true };
  if (!major) return null;
  return major >= 14 ? { ...base, state: 'ok', detail: version } : { ...base, state: 'missing', detail: `This Mac has macOS ${version}. CUT needs macOS 14 or newer: the browser it films with and its speech engine do not run on older versions.`, fix: 'Update macOS in System Settings, General, Software Update' };
}
/** Stops before anything is downloaded that this Mac cannot run. */
export function requireMacos() { const m = checkMacos(); if (m?.state === 'missing') throw new Problem(m.detail, `${m.fix}.`); }
/** Whether an Apple Silicon Mac is running this Node as an Intel program. Its packages are then Intel ones too. */
export const translated = () => MAC && process.arch === 'x64' && read('/usr/sbin/sysctl', ['-n', 'hw.optional.arm64']).out.trim() === '1';

/** Where ffmpeg is looked for, best first. packages/media/src/tools.ts has the same list and says why. */
export function toolDirs(env = process.env) {
  const brew = env.HOMEBREW_PREFIX ? [env.HOMEBREW_PREFIX] : ['/opt/homebrew', '/usr/local'];
  return [join(homedir(), '.cut', 'bin'), ...brew.map((d) => join(d, 'opt', 'ffmpeg-full', 'bin')), ...(env.PATH ?? '/usr/bin').split(delimiter).filter(Boolean), ...brew.map((d) => join(d, 'bin')), '/opt/local/bin'];
}
/** Whether this version lacks options CUT uses. packages/media/src/tools.ts has the same rule. */
export function tooOld(version) {
  const m = /^n?(\d{1,2})\.(\d+)/.exec(version);
  return !!m && (Number(m[1]) < 5 || (Number(m[1]) === 5 && Number(m[2]) < 1));
}
const MUST = { libx264: 'H.264 video', aac: 'AAC sound' }, NICE = { 'libvpx-vp9': 'WebM', prores_ks: 'transparent MOV', gif: 'GIF', png: 'PNG sequences' };
/** Runs one ffmpeg to see what it can do. `rank`: 3 can do everything needed, 2 only with Apple's encoder, 1 is too old or lacks something, 0 does not run. */
function tryFfmpeg(ffmpeg, ffprobe) {
  const v = read(ffmpeg, ['-hide_banner', '-version']);
  if (!v.ok) return { ffmpeg, ffprobe, rank: 0, killed: v.signal === 'SIGKILL', why: v.err.split('\n')[0] || (v.signal ? `the system stopped it (${v.signal}).` : 'it ended without saying why.') };
  const has = new Set(Array.from(read(ffmpeg, ['-hide_banner', '-encoders']).out.matchAll(/^ [A-Z.]{6} (\S+)/gm), (m) => m[1]));
  const version = /version (\S+)/.exec(v.out)?.[1] ?? 'unknown version', old = tooOld(version);
  const lacks = Object.keys(MUST).filter((k) => !has.has(k)), apple = MAC && has.has('h264_videotoolbox') && lacks.join() === 'libx264';
  return { ffmpeg, ffprobe, rank: old ? 1 : !lacks.length ? 3 : apple ? 2 : 1, version, old, has, lacks };
}
/** Homebrew's own copy, and the name of its package. */
const CELLAR = /\/Cellar\/(ffmpeg[^/]*)\//;
/** The best ffmpeg on this computer. The first one found may be a cut-down copy that came with another program. */
export function pickFfmpeg() {
  const { CUT_FFMPEG, CUT_FFPROBE } = process.env, dirs = toolDirs(), only = (n) => dirs.map((d) => join(d, n)).find(runnable) ?? null;
  if (CUT_FFMPEG || CUT_FFPROBE) { const f = CUT_FFMPEG || only('ffmpeg'), p = CUT_FFPROBE || only('ffprobe'); return f && p ? { ...tryFfmpeg(f, p), chosen: true } : { ffmpeg: f, ffprobe: p, rank: -1 }; }
  let best = null;
  const seen = new Set();
  for (const d of dirs) {
    const f = join(d, 'ffmpeg'), p = join(d, 'ffprobe');
    if (!runnable(f) || !runnable(p) || seen.has(realpathSync(f))) continue;
    seen.add(realpathSync(f));
    const t = tryFfmpeg(f, p);
    if (!best || t.rank > best.rank) best = t;
    if (t.rank === 3) break;
  }
  return best ? { ...best, brewed: [...seen].some((f) => CELLAR.test(f)) } : { ffmpeg: only('ffmpeg'), ffprobe: only('ffprobe'), rank: -1 };
}
const quoted = (f) => `'${f.replaceAll("'", `'\\''`)}'`;
/** @returns {Finding[]} */
export function checkFfmpeg() {
  const install = MAC ? 'brew install ffmpeg' : 'sudo apt install ffmpeg   (or your distribution’s equivalent)', base = { id: 'ffmpeg', label: 'Video tools', essential: true };
  const t = pickFfmpeg(), { ffmpeg, ffprobe, rank, has } = t;
  if (rank < 0) return [{ ...base, state: 'missing', detail: `${!ffmpeg ? 'ffmpeg' : 'ffprobe'} is not installed.`, fix: install }];
  const cellar = CELLAR.exec(existsSync(ffmpeg) ? realpathSync(ffmpeg) : '')?.[1], other = t.chosen && 'unset CUT_FFMPEG CUT_FFPROBE';
  // Browsers mark downloaded programs, and macOS ends marked programs that Apple has not checked, without a word.
  if (!rank) return [{ ...base, state: 'missing', detail: `${ffmpeg} does not run: ${t.why}${MAC && t.killed && !cellar ? ' macOS does that to programs downloaded with a browser until you allow them.' : ''}`, fix: other || (!MAC ? install : cellar ? `brew reinstall ${cellar}` : t.killed ? `xattr -d com.apple.quarantine ${quoted(ffmpeg)} ${quoted(ffprobe)}` : install) }];
  const cannot = (o) => Object.keys(o).filter((k) => !has.has(k)).map((k) => `${o[k]} (${k})`), nice = cannot(NICE);
  // Installing the same Homebrew package again would give the same program, so the complete one is needed.
  const full = !MAC ? 'Install a complete build of ffmpeg.' : t.brewed ? 'brew install ffmpeg-full' : install;
  if (t.old) return [{ ...base, state: 'missing', detail: `${ffmpeg} is version ${t.version}. CUT needs 5.1 or newer.`, fix: other || (!MAC ? 'Install ffmpeg 5.1 or newer (https://ffmpeg.org/download.html).' : cellar ? `brew upgrade ${cellar}` : install) }];
  const out = [rank === 1
    ? { ...base, state: 'missing', detail: `${ffmpeg} cannot write ${cannot(MUST).join(' or ')}.`, fix: other || full }
    : { ...base, state: 'ok', detail: `ffmpeg ${t.version} at ${ffmpeg}` }];
  if (nice.length) out.push({ id: 'formats', label: 'Export formats', state: 'note', detail: `This ffmpeg cannot write ${nice.join(', ')}. MP4 is not affected.` });
  if (rank === 2) out.push({ id: 'x264', label: 'Software encoding', state: 'note', detail: 'This ffmpeg has no libx264, so MP4 files are always made with Apple’s hardware encoder. Add libx264 for the best quality per megabyte, and as a spare.', fix: other || full });
  if (MAC) out.push({ id: 'videotoolbox', label: 'Hardware encoding', state: has.has('h264_videotoolbox') ? 'ok' : 'note', detail: has.has('h264_videotoolbox') ? 'Apple VideoToolbox is available.' : 'This ffmpeg has no VideoToolbox support, so exports use the processor and take longer.' });
  return out;
}

/** Starts the browser once, because a downloaded browser can still lack system libraries. @returns {Finding} */
export function checkBrowser() {
  const code = `const {chromium}=await import('playwright');const b=await chromium.launch(process.env.CUT_CHROMIUM?{executablePath:process.env.CUT_CHROMIUM}:{});console.log(b.version());await b.close()`;
  const r = read(process.execPath, ['--input-type=module', '-e', code], 60_000), base = { id: 'browser', label: 'Browser for filming websites', essential: true };
  if (r.ok) return { ...base, state: 'ok', detail: `Chromium ${r.out.trim()}, separate from your own browser` };
  if (/Executable doesn't exist/.test(r.err)) return { ...base, state: 'missing', detail: 'It has not been downloaded yet.', fix: 'npx playwright install chromium' };
  if (/missing dependencies|shared libraries/i.test(r.err)) return { ...base, state: 'missing', detail: 'It is downloaded, but this Linux system lacks libraries it needs.', fix: 'sudo npx playwright install-deps chromium' };
  return { ...base, state: 'missing', detail: `It did not start: ${r.err.split('\n').find((l) => /error/i.test(l))?.trim() ?? r.err.split('\n')[0]}`, fix: 'npx playwright install chromium' };
}
export const installBrowser = () => run(process.execPath, [join(ROOT, 'node_modules', 'playwright', 'cli.js'), 'install', 'chromium']);

/** @returns {Finding} */
export function checkSpeechEngine() {
  const r = read(process.execPath, ['-e', `console.log(require(${JSON.stringify(join(ROOT, 'node_modules', 'sherpa-onnx-node'))}).version)`]);
  const base = { id: 'speech', label: 'Speech engine', essential: true };
  return r.ok ? { ...base, state: 'ok', detail: `sherpa-onnx ${r.out.trim()} for ${process.platform} ${process.arch}` } : { ...base, state: 'missing', detail: `It does not load on this computer: ${r.err.split('\n').find((l) => /Error/.test(l)) ?? r.err.split('\n')[0]}`, fix: 'Delete the node_modules folder, then run ./cut setup' };
}

// ───────────── the studio's own build ─────────────

const newest = (path) => {
  const s = statSync(path, { throwIfNoEntry: false });
  if (!s) return 0;
  return s.isDirectory() ? readdirSync(path).filter((n) => n !== 'node_modules' && n !== 'dist').reduce((m, n) => Math.max(m, newest(join(path, n))), 0) : s.mtimeMs;
};
/** 'fresh', 'stale' or 'none' when the app has no page to build. */
export function buildState(app, root = ROOT) {
  const dir = join(root, 'apps', app);
  if (!existsSync(join(dir, 'index.html'))) return 'none';
  const built = statSync(join(dir, 'dist', 'index.html'), { throwIfNoEntry: false })?.mtimeMs ?? 0;
  const inputs = [dir, ...['core', 'renderer', 'audio'].map((p) => join(root, 'packages', p, 'src')), join(root, 'package-lock.json')];
  return built > Math.max(...inputs.map(newest)) ? 'fresh' : 'stale';
}

// ───────────── ports ─────────────

export const portFree = (port) => new Promise((ok) => { const s = createServer(); s.once('error', () => ok(false)); s.listen(port, '127.0.0.1', () => s.close(() => ok(true))); });
export async function freePort(from) {
  for (let p = from; p < from + 50; p++) if (await portFree(p)) return p;
  throw new Problem(`No free port was found between ${from} and ${from + 49}.`, 'Close some local servers, or choose one with --port.');
}
