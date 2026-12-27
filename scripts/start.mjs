#!/usr/bin/env node
/** Starts CUT: installs what is missing, builds the studio when its source changed, runs the server and opens the browser. */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { bold, buildState, checkFfmpeg, CUT_HOME, dim, ensurePackages, freePort, MAC, nodeOk, pickFfmpeg, portFree, Problem, red, requireMacos, ROOT, run, say, which, yellow } from './lib.mjs';

const PORT = 4747, PORT_FILE = join(CUT_HOME, 'port');
const HELP = `Usage: ./cut [start] [options]

  --port <n>     Use this port. Default ${PORT}, or the next free one.
  --no-open      Do not open the browser.
  --no-setup     Start even if tools or models are missing, without installing them.
  --dev          For working on CUT itself: reload the studio and the server when their source changes.
`;

const { values: v } = (() => { try { return parseArgs({ options: { port: { type: 'string' }, 'no-open': { type: 'boolean' }, 'no-setup': { type: 'boolean' }, dev: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } }); } catch (e) { fail(new Problem(e.message, 'Run ./cut help for the options.')); } })();
if (v.help) { say(HELP); process.exit(0); }

const children = new Set();
let stopping = false;
/** Children get their own process group, so Ctrl-C reaches them once, from here, and they can finish writing. */
function start(args, o = {}) {
  const child = spawn(process.execPath, args, { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'], detached: true, ...o });
  children.add(child);
  child.once('exit', () => children.delete(child));
  return child;
}
function stop(signal) {
  if (!children.size) process.exit(130);
  if (!stopping) say('\nStopping CUT…');
  stopping = true;
  for (const c of children) c.kill(signal);
}
process.on('SIGINT', () => stop('SIGINT'));
process.on('SIGTERM', () => stop('SIGTERM'));
process.on('SIGHUP', () => stop('SIGTERM'));

main().catch(fail);

async function main() {
  if (!nodeOk()) throw new Problem(`Node ${process.versions.node} is too old; CUT needs 22.18 or newer.`, 'Start CUT with ./cut, which finds or installs the right version.');
  const asked = v.port ?? process.env.CUT_PORT;
  if (asked !== undefined && !(Number.isInteger(Number(asked)) && Number(asked) > 0 && Number(asked) < 65536)) throw new Problem(`“${asked}” is not a port number.`);
  // The last start may have had to use another port than the usual one.
  for (const p of new Set([Number(asked ?? PORT), lastPort()])) {
    const running = p ? await cutAt(p) : null;
    if (running && resolve(running.dataDir) === resolve(CUT_HOME)) { say(`CUT is already running at http://127.0.0.1:${p}`); openPage(`http://127.0.0.1:${p}`); return; }
  }

  if (!v['no-setup']) requireMacos();
  await ensurePackages();
  if (!v['no-setup']) await firstRun();
  if (!v.dev) await build();

  const port = asked ? Number(asked) : await freePort(PORT);
  if (asked && !(await portFree(port))) throw new Problem(`Port ${port} is already used by another program.`, 'Leave out --port to use the next free one.');
  const proxied = process.env.HTTPS_PROXY || process.env.https_proxy;
  // The server is told which ffmpeg passed the checks; by itself it would take the first one it finds.
  const tools = pickFfmpeg(), ffmpeg = tools.rank > 0 && { CUT_FFMPEG: tools.ffmpeg, CUT_FFPROBE: tools.ffprobe };
  const env = { ...process.env, CUT_PORT: String(port), CUT_HOME, ...ffmpeg, ...(proxied && { NODE_USE_ENV_PROXY: '1' }) };
  const server = start([...(v.dev ? ['--watch', '--watch-preserve-output'] : []), '--disable-warning=ExperimentalWarning', '--disable-warning=UNDICI-EHPA', join(ROOT, 'packages/server/src/main.ts')], { env });
  const gone = new Promise((ok) => server.once('exit', (code) => ok(code ?? 0)));
  let url = `http://127.0.0.1:${port}`;
  if (!(await healthy(port, server))) { if (!stopping) say(red('CUT did not start. The reason is above.')); stop('SIGTERM'); process.exitCode = (await gone) || 1; return; }
  writeFileSync(PORT_FILE, String(port));
  if (v.dev) url = await devStudio(url);
  say(`\n${bold('CUT is ready')}  ${url}\n${dim('Press Ctrl-C to stop.')}\n`);
  openPage(url);
  const code = await gone;
  if (!stopping && code) say(red('CUT stopped unexpectedly. Finished work is saved; start it again with ./cut'));
  stopping = true;
  for (const c of children) c.kill('SIGTERM');
  process.exitCode = stopping && code === 0 ? 0 : code;
}

/** Runs the full setup when something essential is absent. What cannot be installed does not stop CUT from starting. */
async function firstRun() {
  const { MODELS } = await import('../packages/speech/src/models/registry.ts'), { modelStatus } = await import('../packages/speech/src/models/install.ts');
  const { chromium } = await import('playwright');
  const missing = checkFfmpeg()[0].state !== 'ok' || !existsSync(process.env.CUT_CHROMIUM ?? chromium.executablePath()) || MODELS.some((m) => m.tier === 'core' && modelStatus(m.id).state !== 'ready');
  if (!missing) return;
  say('Some parts of CUT are not installed yet. Installing them now; this happens once.');
  const { setup } = await import('./setup.mjs');
  if (await setup()) say(yellow('Starting anyway. The parts listed above will not work until they are installed.\n'));
}

async function build() {
  for (const app of ['studio', 'live']) {
    if (buildState(app) !== 'stale') continue;
    say(`Building ${app === 'studio' ? 'the studio' : 'CUT Live'}…`);
    const built = existsSync(join(ROOT, 'apps', app, 'dist', 'index.html'));
    if (await run(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), 'build', '--logLevel', 'warn'], { cwd: join(ROOT, 'apps', app) }) === 0) continue;
    if (stopping) process.exit(130);
    if (app === 'studio' && !built) throw new Problem('The studio could not be built. The reason is above.');
    say(yellow(built ? 'The build failed, so the previous version is used.' : 'CUT Live could not be built, so its pages will not open.'));
  }
}

async function devStudio(server) {
  const port = await freePort(5173);
  start([join(ROOT, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: join(ROOT, 'apps/studio'), env: { ...process.env, CUT_SERVER: server } });
  return `http://127.0.0.1:${port}`;
}

function lastPort() { try { return Number(readFileSync(PORT_FILE, 'utf8')); } catch { return 0; } }
async function cutAt(port) {
  try { const r = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(5000) }); const h = await r.json(); return h?.ok === true && typeof h.dataDir === 'string' ? h : null; } catch { return null; }
}
async function healthy(port, server) {
  let alive = true;
  server.once('exit', () => { alive = false; });
  for (const until = Date.now() + 60_000; alive && !stopping && Date.now() < until;) { if (await cutAt(port)) return true; await new Promise((ok) => setTimeout(ok, 150)); }
  return false;
}
function openPage(url) {
  if (v['no-open']) return;
  const opener = MAC ? '/usr/bin/open' : process.env.DISPLAY || process.env.WAYLAND_DISPLAY ? which('xdg-open') : null;
  if (!opener) return;
  spawn(opener, [url], { stdio: 'ignore', detached: true }).on('error', () => say(`Open ${url} in your browser.`)).unref();
}
function fail(e) {
  console.error(`${red(e.message)}${e.hint ? `\n${e.hint}` : ''}`);
  if (!(e instanceof Problem) && !e.hint) console.error(e.stack);
  process.exit(1);
}
