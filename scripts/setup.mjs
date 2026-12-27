#!/usr/bin/env node
/**
 * Installs what CUT needs, or only reports with --check. Safe to run as often as you like: finished steps are skipped and
 * interrupted downloads continue.
 */
import { totalmem } from 'node:os';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { bold, checkBrowser, checkFfmpeg, checkMacos, checkSpeechEngine, CUT_HOME, dim, ensurePackages, green, installBrowser, MAC, nodeOk, packagesState, Problem, red, requireMacos, run, say, size, translated, which, yellow } from './lib.mjs';

const HELP = `Usage: ./cut setup [options]

  --check             Report what is ready and what is missing. Changes nothing.
  --writer [size]     Also install a local writer: small (2.5 GB) or large (18.6 GB, for 32 GB of memory or more).
                      Without a size, CUT picks the one that suits this computer.
  --better            Also install the models marked “better”.
  --model <id>        Install one model. Can be repeated.
  --no-models         Skip model downloads.
  --accept-changed    Accept a model whose publisher has replaced the file CUT was tested with.
  --yes               Ask nothing. Homebrew may then install ffmpeg without a question.
`;

/** @returns {Promise<import('../packages/speech/src/models/install.ts') & import('../packages/speech/src/models/registry.ts')>} */
const loadModels = async () => ({ ...(await import('../packages/speech/src/models/install.ts')), ...(await import('../packages/speech/src/models/registry.ts')) });
const memoryGb = totalmem() / 2 ** 30;

/** Everything `./cut doctor` shows. */
export async function findings() {
  // An old Node cannot even read the files the other checks need.
  if (!nodeOk()) return [{ id: 'node', label: 'Node', state: 'missing', detail: `Version ${process.versions.node} is too old; CUT needs 22.18 or newer.`, fix: MAC ? 'brew install node@24, or https://nodejs.org/en/download' : 'https://nodejs.org/en/download', essential: true }];
  const out = [translated()
    ? { id: 'node', label: 'Node', state: 'note', detail: `${process.versions.node}, but made for Intel Macs. Drawing, speech and the writer run several times slower, and the writer cannot use the graphics chip.`, fix: 'Install Node for Apple Silicon (https://nodejs.org/en/download), then run ./cut setup', essential: true }
    : { id: 'node', label: 'Node', state: 'ok', detail: process.versions.node, essential: true }];
  const macos = checkMacos();
  if (macos) out.unshift(macos);
  const packages = packagesState();
  out.push({ id: 'packages', label: 'Packages', essential: true, ...(packages === 'ok' ? { state: 'ok', detail: 'Installed and up to date' } : { state: 'missing', detail: packages === 'missing' ? 'Not installed yet.' : 'Out of date.', fix: './cut setup' }) });
  out.push(...checkFfmpeg());
  if (packages !== 'missing') out.push(checkBrowser(), checkSpeechEngine());
  const { MODELS, modelStatus, modelsDir, recommendedWriter } = await loadModels();
  for (const m of MODELS) {
    const s = modelStatus(m.id), ready = s.state === 'ready';
    if (m.tier === 'core') out.push({ id: `model:${m.id}`, label: m.label, essential: true, state: ready ? 'ok' : 'missing', detail: ready ? m.id : `${m.purpose} ${s.state === 'partial' ? `${size(s.downloadedBytes)} of ${size(m.bytes)} downloaded.` : `${size(m.bytes)}.`}` });
    else if (ready) out.push({ id: `model:${m.id}`, label: m.label, state: 'ok', detail: m.id });
  }
  if (!MODELS.some((m) => m.id.startsWith('writer-') && modelStatus(m.id).state === 'ready')) {
    const best = MODELS.find((m) => m.id === recommendedWriter(memoryGb));
    out.push({ id: 'writer', label: 'Local writer', state: 'note', detail: `Not installed, so hooks and lines use CUT’s own wording rules. ${best.label} is ${size(best.bytes)}.`, fix: './cut setup --writer' });
  }
  out.push({ id: 'folders', label: 'Folders', state: 'ok', detail: `Projects in ${CUT_HOME}, models in ${modelsDir()}` });
  return out;
}

export function report(list) {
  const width = Math.max(...list.map((f) => f.label.length)), open = list.filter((f) => f.state === 'missing');
  const models = open.filter((f) => f.id.startsWith('model:')), others = open.filter((f) => !models.includes(f));
  say();
  for (const f of list) {
    const mark = f.state === 'ok' ? green('ready  ') : f.state === 'note' ? yellow('note   ') : red('missing');
    say(`  ${mark}  ${f.label.padEnd(width)}  ${f.state === 'ok' ? dim(f.detail) : f.detail}`);
    if (f.fix) say(`  ${' '.repeat(9 + width)}  ${dim('fix:')} ${f.fix}`);
  }
  say();
  if (!open.length) say(`${bold('Everything CUT needs is installed.')} Start it with ./cut`);
  else {
    say(`${bold('CUT is not complete yet.')} Missing: ${[...others.map((f) => f.label.toLowerCase()), ...(models.length ? [`${models.length} speech and picture ${models.length === 1 ? 'model' : 'models'}`] : [])].join('; ')}.`);
    if (nodeOk()) say('Run ./cut setup to install what is missing. It says so if something needs to be done by hand.');
  }
  return open.length;
}

/** Homebrew changes the whole computer, not only CUT, so it runs after a yes. Without a terminal there is nobody to ask. */
async function mayBrew(command, yes) {
  if (yes) return true;
  if (!process.stdin.isTTY || !process.stdout.isTTY) return false;
  const io = createInterface({ input: process.stdin, output: process.stdout }), answer = await io.question(`Install it now with Homebrew (${command})? [Y/n] `);
  io.close();
  return !/^\s*n/i.test(answer);
}

export async function installFfmpeg(yes) {
  const f = checkFfmpeg()[0];
  if (f.state === 'ok') return;
  say(`${f.detail}`);
  const brew = MAC && f.fix.startsWith('brew ') && which('brew');
  if (brew && await mayBrew(f.fix, yes)) {
    if (await run(brew, f.fix.split(' ').slice(1)) || checkFfmpeg()[0].state !== 'ok') say(red('Homebrew could not install a working ffmpeg. Its messages are above.'));
    return;
  }
  if (MAC && !brew && f.fix.startsWith('brew ')) {
    say(`CUT does not install Homebrew for you. Choose one:
  1. Open https://brew.sh, run the command shown there, then run: ${f.fix}
  2. Or open https://ffmpeg.org/download.html, choose macOS, download ffmpeg and ffprobe for your kind of Mac and unpack them.
     Then put both where CUT looks for them, and tell macOS that you trust them:
       mkdir -p ~/.cut/bin && mv ~/Downloads/ffmpeg ~/Downloads/ffprobe ~/.cut/bin/
       chmod +x ~/.cut/bin/ff* && xattr -c ~/.cut/bin/ff*
Then run ./cut setup again.`);
  } else say(`Run this, then ./cut setup again:\n  ${f.fix}`);
}

async function installModels(ids, acceptChanged) {
  const { ensureModel, modelSpec, modelStatus } = await loadModels();
  const todo = ids.filter((id) => modelStatus(id).state !== 'ready').map(modelSpec);
  if (!todo.length) return true;
  say(`Downloading ${todo.length} ${todo.length === 1 ? 'model' : 'models'}, ${size(todo.reduce((n, m) => n + m.bytes - modelStatus(m.id).downloadedBytes, 0))} in total. You can stop with Ctrl-C and continue later.`);
  const stop = new AbortController(), onInt = () => stop.abort();
  process.on('SIGINT', onInt);
  let complete = true;
  try {
    for (const m of todo) {
      const line = progressLine(`  ${m.label}`);
      try {
        await ensureModel(m.id, { signal: stop.signal, acceptChanged, onProgress: (p) => line.show(p) });
        line.end(green('ready'));
      } catch (e) {
        if (stop.signal.aborted) { line.end('stopped; it continues from here next time'); process.exit(130); }
        line.end(red(e.message)); if (e.hint) say(`    ${e.hint}`);
        complete = false;
      }
    }
  } finally { process.off('SIGINT', onInt); }
  return complete;
}
/** One line that updates in place on a terminal, and a line every 20% elsewhere. */
function progressLine(label) {
  const live = process.stdout.isTTY; let shown = -1, stages = '', at = Date.now(), from = null, last = 0;
  return {
    show({ stage, bytes, total }) {
      const pct = Math.floor((bytes / total) * 100);
      if (stage !== 'downloading') { if (stages.includes(stage)) return; stages += stage; process.stdout.write(live ? `\r\x1b[K${label}  ${stage}…` : `${label}  ${stage}…\n`); return; }
      from ??= (at = Date.now(), bytes);
      if (live) { if (Date.now() - last < 200) return; last = Date.now(); const rate = (bytes - from) / Math.max(1, (Date.now() - at) / 1000); process.stdout.write(`\r\x1b[K${label}  ${pct}%  ${size(bytes)} of ${size(total)}  ${size(rate)}/s`); }
      else if (pct >= shown + 20) { shown = pct - (pct % 20); say(`${label}  ${shown}% of ${size(total)}`); }
    },
    end(text) { process.stdout.write(live ? `\r\x1b[K${label}  ${text}\n` : `${label}  ${text}\n`); },
  };
}

async function chooseWriter() {
  const { MODELS, modelStatus, recommendedWriter } = await loadModels(), writers = MODELS.filter((m) => m.id.startsWith('writer-'));
  if (writers.some((m) => modelStatus(m.id).state === 'ready')) return [];
  const best = recommendedWriter(memoryGb);
  say(`\nA local writer suggests hooks, lines and post text without sending anything away. CUT also works without one.`);
  writers.forEach((m, i) => say(`  ${i + 1}  ${m.label}, ${size(m.bytes)}${m.id === best ? `  ${dim(`suggested for this computer (${Math.round(memoryGb)} GB of memory)`)}` : ''}`));
  const io = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (await io.question('Type 1 or 2 to install one, or press Return to skip: ')).trim();
  io.close();
  return writers[Number(answer) - 1] ? [writers[Number(answer) - 1].id] : [];
}

/** Installs the essentials. `models` lists extra model ids. Returns the number of things still missing. */
export async function setup(o = {}) {
  if (!nodeOk()) throw new Problem(`Node ${process.versions.node} is too old; CUT needs 22.18 or newer.`, MAC ? 'Run “brew install node@24”, or use the installer from https://nodejs.org/en/download.' : 'See https://nodejs.org/en/download.');
  requireMacos();
  // The downloads can take an hour, and a Mac nobody touches falls asleep before that.
  const { stayAwake } = await import('../packages/server/src/awake.ts'), rest = stayAwake();
  try { return await install(o); } finally { rest(); }
}
async function install(o) {
  await ensurePackages();
  await installFfmpeg(o.yes);
  const browser = checkBrowser();
  if (browser.state !== 'ok') {
    say(browser.detail);
    if (browser.fix.startsWith('sudo')) say(`Run this, then ./cut setup again:\n  ${browser.fix}`);
    else { say('Downloading the browser CUT films with (about 200 MB, from Playwright)…'); await installBrowser(); }
  }
  if (o.models !== null) {
    const { MODELS } = await loadModels();
    await installModels([...MODELS.filter((m) => m.tier === 'core' || (o.better && m.tier === 'better')).map((m) => m.id), ...(o.models ?? [])], o.acceptChanged);
  }
  return report(await findings());
}

async function main() {
  // A lone “--writer” means “choose for me”, which parseArgs cannot express.
  const argv = process.argv.slice(2).flatMap((a, i, all) => (a === '--writer' && !/^(small|large)$/.test(all[i + 1] ?? '') ? ['--writer', 'auto'] : [a]));
  const { values: v } = parseArgs({ args: argv, options: { check: { type: 'boolean' }, writer: { type: 'string' }, better: { type: 'boolean' }, model: { type: 'string', multiple: true }, 'no-models': { type: 'boolean' }, 'accept-changed': { type: 'boolean' }, yes: { type: 'boolean' }, help: { type: 'boolean', short: 'h' } } });
  if (v.help) { say(HELP); return 0; }
  if (v.check) return report(await findings()) ? 1 : 0;
  if (!nodeOk()) return report(await findings());
  const { modelSpec, recommendedWriter } = await loadModels();
  const models = [...(v.model ?? [])];
  models.forEach(modelSpec);
  if (v.writer) models.push(v.writer === 'auto' ? recommendedWriter(memoryGb) : v.writer === 'large' ? 'writer-qwen3-30b' : 'writer-qwen3-4b');
  else if (!v.yes && !v['no-models'] && process.stdin.isTTY && process.stdout.isTTY) models.push(...await chooseWriter());
  return await setup({ models: v['no-models'] ? null : models, better: v.better, acceptChanged: v['accept-changed'], yes: v.yes }) ? 1 : 0;
}
if (process.argv[1] && import.meta.filename === (await import('node:fs')).realpathSync(process.argv[1])) {
  main().then((code) => process.exit(code), (e) => { console.error(`\n${red(e.message)}${e.hint ? `\n${e.hint}` : ''}`); process.exit(1); });
}
