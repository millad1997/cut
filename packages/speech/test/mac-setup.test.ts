/** What ./cut does on a Mac, tried here with stand-ins for macOS, Homebrew and ffmpeg. */
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { findTool, toolDirs, tooOld } from '../../media/src/tools.ts';

const REPO = fileURLToPath(new URL('../../../', import.meta.url));
let root: string;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'cut-mac-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));
const put = (file: string, data: string) => { mkdirSync(dirname(join(root, file)), { recursive: true }); writeFileSync(join(root, file), data); };
const program = (file: string, script: string) => { put(file, `#!/bin/sh\n${script}\n`); chmodSync(join(root, file), 0o755); };

const ALL = ['libx264', 'aac', 'h264_videotoolbox', 'libvpx-vp9', 'prores_ks', 'gif', 'png'];
/** An ffmpeg with these encoders, and its ffprobe. */
function tools(dir: string, encoders = ALL, broken?: string) {
  program(`${dir}/ffmpeg`, broken ?? `case "$*" in *-version*) echo "ffmpeg version 9.1 of ${dir}";; *) printf ' V....D %s  x\\n' ${encoders.join(' ')};; esac`);
  program(`${dir}/ffprobe`, 'exit 0');
}
/** Like Homebrew: the program lives in the Cellar, with a link in the usual folder, or only below opt. */
function brewed(name: string, encoders?: string[], broken?: string) {
  tools(`brew/Cellar/${name}/9.1/bin`, encoders, broken);
  const folder = name === 'ffmpeg' ? 'brew/bin' : `brew/opt/${name}/bin`;
  mkdirSync(join(root, folder), { recursive: true });
  for (const n of ['ffmpeg', 'ffprobe']) symlinkSync(join(root, `brew/Cellar/${name}/9.1/bin/${n}`), join(root, folder, n));
}
const env = (more: Record<string, string> = {}) => ({ PATH: join(root, 'bin'), HOME: join(root, 'home'), HOMEBREW_PREFIX: join(root, 'brew'), ...more });
function onMac<T>(code: string, more?: Record<string, string>): T {
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `Object.defineProperty(process, 'platform', { value: 'darwin' }); const lib = await import(${JSON.stringify(`file://${REPO}scripts/lib.mjs`)}); console.log(JSON.stringify(await (async () => ${code})()));`], { encoding: 'utf8', env: env(more) });
  if (r.status) throw new Error(r.stderr);
  return JSON.parse(r.stdout.trim().split('\n').at(-1)!) as T;
}
interface Finding { id: string; state: string; detail: string; fix?: string }
const check = (more?: Record<string, string>) => onMac<Finding[]>('lib.checkFfmpeg()', more);

describe('ffmpeg on a Mac', () => {
  it('is looked for in the same places before and after CUT has started', async () => {
    const lib = await import(`${REPO}scripts/lib.mjs`) as { toolDirs(e: object): string[] };
    for (const e of [{ PATH: '/a:/b' }, { PATH: '/a', HOMEBREW_PREFIX: '/custom' }, {}]) expect(lib.toolDirs(e)).toEqual(toolDirs(e));
    expect(toolDirs({})).toEqual(expect.arrayContaining(['/opt/homebrew/opt/ffmpeg-full/bin', '/opt/homebrew/bin', '/usr/local/bin']));
  });
  it('is found after “brew install ffmpeg-full”, which does not link it', () => {
    tools('bin', ['aac']); brewed('ffmpeg-full');
    expect(findTool('ffmpeg', env())).toBe(join(root, 'brew/opt/ffmpeg-full/bin/ffmpeg'));
    expect(check()[0]).toMatchObject({ state: 'ok', detail: expect.stringContaining('opt/ffmpeg-full/bin/ffmpeg') });
  });
  it('comes from one folder together with its ffprobe', () => {
    program('bin/ffprobe', 'exit 0'); brewed('ffmpeg');
    expect([findTool('ffmpeg', env()), findTool('ffprobe', env())]).toEqual([join(root, 'brew/bin/ffmpeg'), join(root, 'brew/bin/ffprobe')]);
  });
  it('is Homebrew’s when a cut-down copy of another program comes first', () => {
    tools('bin', ['aac']); brewed('ffmpeg');
    expect(check()[0]).toMatchObject({ state: 'ok', detail: expect.stringContaining('brew/bin/ffmpeg') });
  });
  it('gets advice that can help', () => {
    expect(check()[0]).toMatchObject({ state: 'missing', fix: 'brew install ffmpeg' });
    tools('bin', ['aac']);
    expect(check()[0]).toMatchObject({ state: 'missing', detail: expect.stringContaining('libx264'), fix: 'brew install ffmpeg' });
    brewed('ffmpeg', ['libx264']);   // Homebrew's own copy is the one that lacks something: the same again would not help
    expect(check()[0]).toMatchObject({ state: 'missing', fix: 'brew install ffmpeg-full' });
    expect(check({ CUT_FFMPEG: join(root, 'bin/ffmpeg'), CUT_FFPROBE: join(root, 'bin/ffprobe') })[0]).toMatchObject({ state: 'missing', fix: 'unset CUT_FFMPEG CUT_FFPROBE' });
  });
  it('is refused when it is too old, unless there is a newer one', async () => {
    const lib = await import(`${REPO}scripts/lib.mjs`) as { tooOld(v: string): boolean };
    for (const [v, old] of [['4.2.7', true], ['n4.4.1', true], ['5.0.1-tessus', true], ['5.1', false], ['6.1.1-3ubuntu5', false], ['n7.1', false], ['11.0', false], ['N-118000-g1a2b3c', false], ['2025-01-05-git-19c95ecbff', false], ['', false]] as const) expect([lib.tooOld(v), tooOld(v)], v).toEqual([old, old]);
    const at = (dir: string) => { tools(dir); program(`${dir}/ffmpeg`, readFileSync(join(root, dir, 'ffmpeg'), 'utf8').replace('version 9.1', 'version 4.2.7')); };
    at('bin');
    expect(check()).toMatchObject([{ state: 'missing', detail: expect.stringMatching(/bin\/ffmpeg is version 4\.2\.7\. CUT needs 5\.1/), fix: 'brew install ffmpeg' }]);
    brewed('ffmpeg');
    expect(check()[0]).toMatchObject({ state: 'ok', detail: expect.stringContaining('brew/bin/ffmpeg') });
    rmSync(join(root, 'bin'), { recursive: true }); at('brew/Cellar/ffmpeg/9.1/bin');
    expect(check()[0]).toMatchObject({ state: 'missing', fix: 'brew upgrade ffmpeg' });
  });
  it('may lack libx264 when it has Apple’s encoder', () => {
    brewed('ffmpeg', ['aac', 'h264_videotoolbox', 'libvpx-vp9', 'prores_ks', 'gif', 'png']);
    expect(check().map((f) => [f.id, f.state])).toEqual([['ffmpeg', 'ok'], ['x264', 'note'], ['videotoolbox', 'ok']]);
  });
  it('is explained when macOS ends it without a word', () => {
    brewed('ffmpeg', [], 'exit 134');
    expect(check()[0]).toMatchObject({ detail: expect.stringMatching(/does not run: it ended without saying why/), fix: 'brew reinstall ffmpeg' });
    rmSync(join(root, 'brew'), { recursive: true });
    tools('home/.cut/bin', [], 'kill -9 $$');
    const f = check()[0], at = join(root, 'home/.cut/bin');
    expect(f.detail).toContain('the system stopped it (SIGKILL). macOS does that to programs downloaded with a browser');
    expect(f.fix).toBe(`xattr -d com.apple.quarantine '${at}/ffmpeg' '${at}/ffprobe'`);
  });
});

it('refuses a macOS that cannot run the parts CUT installs', () => {
  const at = (v: string) => onMac<Finding | null>(`lib.checkMacos('${v}')`);
  expect(at('13.7.2')).toMatchObject({ state: 'missing', detail: expect.stringContaining('macOS 14 or newer') });
  expect([at('14.0'), at('26.1')]).toMatchObject([{ state: 'ok' }, { state: 'ok' }]);
  expect(at('')).toBeNull();
});

describe('./cut on an Apple Silicon Mac', () => {
  const node = (dir: string, arch: string) => program(`${dir}/node`, `case "$1" in -e) exit 0;; -p) echo ${arch};; *) echo "started with the ${arch} Node";; esac`);
  const cut = (more: Record<string, string> = {}) => spawnSync('/bin/bash', [join(REPO, 'cut'), 'doctor'], { encoding: 'utf8', env: env({ PATH: `${join(root, 'bin')}:/usr/bin:/bin`, ...more }) }).stdout.trim();
  beforeEach(() => { program('bin/uname', 'echo Darwin'); program('bin/sysctl', '[ "$2" = hw.optional.arm64 ] && echo 1'); node('bin', 'x64'); });
  it('prefers a Node made for it over an Intel one that comes first', () => {
    node('home/.nvm/versions/node/v24.1.0', 'wrong place'); node('home/.nvm/versions/node/v24.1.0/bin', 'arm64');
    expect(cut()).toBe('started with the arm64 Node');
    expect(cut({ CUT_NODE: join(root, 'bin/node') })).toBe('started with the x64 Node');
  });
  it('makes do with an Intel one when there is no other', () => expect(cut()).toBe('started with the x64 Node'));
  it('takes the first one on an Intel Mac', () => {
    program('bin/sysctl', 'echo "unknown oid" >&2; exit 1'); node('home/.nvm/versions/node/v24.1.0/bin', 'arm64');
    expect(cut()).toBe('started with the x64 Node');
  });
});

it('a second start opens the CUT that had to use another port, and the server uses the ffmpeg that passed the check', async () => {
  // A copy of the start script with a stand-in for the server. Its packages count as installed.
  cpSync(join(REPO, 'scripts'), join(root, 'app/scripts'), { recursive: true });
  put('app/package-lock.json', '{"packages":{}}'); put('app/node_modules/.package-lock.json', '{"packages":{}}');
  put('app/node_modules/.cut-install.json', JSON.stringify({ lock: createHash('sha256').update(readFileSync(join(root, 'app/package-lock.json'))).digest('hex'), platform: `${process.platform}-${process.arch}` }));
  put('app/packages/server/src/main.ts', `import { createServer } from 'node:http'; import { mkdirSync } from 'node:fs'; mkdirSync(process.env.CUT_HOME!, { recursive: true }); console.log('ffmpeg:', process.env.CUT_FFMPEG); process.on('SIGTERM', () => process.exit(0));
    createServer((_q, r) => { r.end(JSON.stringify({ ok: true, dataDir: process.env.CUT_HOME })); }).listen(Number(process.env.CUT_PORT), '127.0.0.1');`);
  tools('bin', ['aac']); brewed('ffmpeg');
  // Somebody else has the usual port. If another program already does, so much the better.
  const other = createServer((s) => s.destroy()); await new Promise<void>((ok) => { other.once('error', () => ok()); other.listen(4747, '127.0.0.1', ok); });
  const args = [join(root, 'app/scripts/start.mjs'), '--no-open', '--no-setup'], o = { env: env({ CUT_HOME: join(root, 'home/CUT') }) };
  const first = spawn(process.execPath, args, o);
  let out = '';
  try {
    const url = await new Promise<string>((ok, no) => { first.stdout.on('data', (b) => { out += b; const m = /CUT is ready.*(http:\/\/127\.0\.0\.1:\d+)/.exec(out); if (m) ok(m[1]); }); first.once('exit', () => no(new Error(out))); });
    expect(url).not.toMatch(/:4747$/);
    expect(out).toContain(`ffmpeg: ${join(root, 'brew/bin/ffmpeg')}`);
    expect(spawnSync(process.execPath, args, { ...o, encoding: 'utf8' })).toMatchObject({ status: 0, stdout: `CUT is already running at ${url}\n` });
  } finally {
    first.kill('SIGTERM'); await new Promise((ok) => { first.exitCode !== null ? ok(0) : first.once('exit', ok); });
    if (other.listening) await new Promise((ok) => other.close(ok));
  }
});
