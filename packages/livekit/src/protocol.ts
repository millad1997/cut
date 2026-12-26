/**
 * How the player and a live demo talk. The demo runs on another origin, so messages are the only way in; each one is checked for
 * the window it came from, its origin, a secret made for this one viewing, and its exact shape.
 *
 * The player asks, the frame answers. A frame may only announce itself (`ready`) and report four things (`notice`).
 */
import { z } from 'zod';
import type { ActionStep } from '@cut/core/schema.ts';
import type { LiveLink, Mark } from './manifest.ts';

export const PROTOCOL = 'cut-live/1' as const;

export interface Measured { selector: string; found: boolean; text: string; rect: [number, number, number, number] | null }
export interface Asks {
  /** First message. Fixes the secret for this document. */
  hello: { calm: boolean };
  /** Performs one scripted step. Answers as soon as it is done, before the page has reacted. */
  act: { step: ActionStep };
  /** Answers when the page shows what the step should lead to and has come to rest. */
  until: { selector?: string; text?: string; expect?: ActionStep['expect']; stableMs: number; timeoutMs: number; label: string };
  /** Undoes small scroll differences, then reports where the marks are. */
  align: { marks: Mark[] };
  /** Puts the cursor back in the field the steps used last. Only works while the frame has the keyboard. */
  focus: Record<string, never>;
  /** Reports `reached` once the page shows this, having not shown it before. */
  watch: { selector: string; text?: string };
}
export type Ask = keyof Asks;
interface Answers { hello: null; act: null; until: null; align: { marks: Measured[] }; focus: null; watch: null }

const Id = z.number().int().nonnegative(), Text = z.string().max(500);
const base = { cut: z.literal(PROTOCOL) };
export const FromFrame = z.discriminatedUnion('type', [
  z.strictObject({ ...base, type: z.literal('ready'), path: z.string().max(4000), problem: Text.optional() }),
  z.strictObject({ ...base, type: z.literal('answer'), nonce: z.string(), id: Id, ok: z.literal(true), value: z.unknown() }),
  z.strictObject({ ...base, type: z.literal('refusal'), nonce: z.string(), id: Id, error: Text }),
  z.strictObject({ ...base, type: z.literal('notice'), nonce: z.string(), what: z.enum(['reached', 'active', 'escape', 'left', 'blocked']), detail: Text }),
]);
export type FromFrame = z.infer<typeof FromFrame>;
export type Notice = Extract<FromFrame, { type: 'notice' }>;
const MeasuredList = z.object({ marks: z.array(z.object({ selector: z.string(), found: z.boolean(), text: z.string(), rect: z.tuple([z.number(), z.number(), z.number(), z.number()]).nullable() })).max(50) });

export const newNonce = (): string => Array.from(globalThis.crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

/** Carries messages one way or the other. The player's checks window and origin; the build-time check runs in its own browser. */
export interface Wire { send(message: object): void; /** Calls back with data that provably came from the demo's window. */ listen(fn: (data: unknown) => void): () => void }

/** The page answered, and could not do what was asked. */
export class StepRefused extends Error { constructor(message: string) { super(message); this.name = 'StepRefused'; } }
/** No answer. That says nothing about the page itself: it may be slow, or stopped. */
export class DemoGone extends Error { constructor(message: string) { super(message); this.name = 'DemoGone'; } }

/** The player's end of the conversation. Survives the demo loading another of its own pages. */
export class FrameTalk {
  readonly #wire: Wire; readonly #nonce = newNonce(); readonly #calm: boolean; readonly #off: () => void;
  readonly #open = new Map<number, { ask: Ask; body: object; ok(v: unknown): void; no(e: Error): void }>();
  readonly #arrivals = new Set<() => void>();
  #next = 1; #ready = false;
  onNotice: (n: Notice) => void = () => {};
  /** The frame opened a page that cannot be used; the reason is written for the viewer. */
  onProblem: (why: string) => void = () => {};

  constructor(wire: Wire, o: { calm: boolean }) {
    this.#wire = wire; this.#calm = o.calm;
    this.#off = wire.listen((data) => this.#take(data));
  }
  #take(data: unknown): void {
    const r = FromFrame.safeParse(data);
    if (!r.success) return;
    const m = r.data;
    if (m.type === 'ready') {
      if (m.problem) { const e = new DemoGone(m.problem); for (const o of this.#open.values()) o.no(e); this.#open.clear(); return this.onProblem(m.problem); }
      void this.#greet();
      return;
    }
    if (m.nonce !== this.#nonce) return;
    if (m.type === 'notice') return this.onNotice(m);
    const o = this.#open.get(m.id);
    if (!o) return;
    this.#open.delete(m.id);
    if (m.type === 'answer') o.ok(m.value); else o.no(new StepRefused(m.error));
  }
  async #greet(): Promise<void> {
    // A new page: what was being done on the old one is over, what was being waited for continues here.
    const pending = [...this.#open.entries()];
    this.#ready = false;
    for (const [id, o] of pending) if (o.ask === 'act' || o.ask === 'hello') { this.#open.delete(id); o.ok(null); }
    await this.#send('hello', { calm: this.#calm });
    this.#ready = true;
    for (const [id, o] of this.#open) if (o.ask !== 'hello') this.#wire.send({ cut: PROTOCOL, nonce: this.#nonce, id, ask: o.ask, ...o.body });
    for (const f of this.#arrivals) f();
    this.#arrivals.clear();
  }
  #send<A extends Ask>(ask: A, body: Asks[A]): Promise<Answers[A]> {
    const id = this.#next++;
    return new Promise((ok, no) => { this.#open.set(id, { ask, body, ok: ok as (v: unknown) => void, no }); this.#wire.send({ cut: PROTOCOL, nonce: this.#nonce, id, ask, ...body }); });
  }
  /** Resolves when a page of the demo has answered. */
  async connected(timeoutMs: number): Promise<void> {
    if (this.#ready) return;
    await limit(new Promise<void>((ok) => this.#arrivals.add(ok)), timeoutMs, 'The live demo did not answer in time.');
  }
  async ask<A extends Ask>(ask: A, body: Asks[A], timeoutMs = 15_000): Promise<Answers[A]> {
    const v = await limit(this.#send(ask, body), timeoutMs, 'The live demo stopped answering.');
    return (ask === 'align' ? MeasuredList.parse(v) : null) as Answers[A];
  }
  close(): void { this.#off(); const e = new DemoGone('The live demo was closed.'); for (const o of this.#open.values()) o.no(e); this.#open.clear(); }
}

function limit<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([p, new Promise<never>((_, no) => { timer = setTimeout(() => no(new DemoGone(why)), ms); })]).finally(() => clearTimeout(timer));
}

export interface Reached { same: boolean; /** What is not as filmed, in plain words. */ differences: string[]; marks: Measured[] }
/** The words alone; see the same function in agent.ts. */
const words = (s: string) => s.replace(/[\s\u00b7]+/g, '');
const short = (s: string) => (s.length > 48 ? `${s.slice(0, 47)}…` : s);

/** Holds what the page shows now against what was filmed: the same words in the same places. */
export function compareMarks(marks: Mark[], now: Measured[]): Reached {
  const differences: string[] = [];
  marks.forEach((m, i) => {
    const n = now[i];
    if (!n?.found || !n.rect) differences.push(`“${short(m.text || m.selector)}” is not on the page.`);
    else if (words(n.text) !== words(m.text)) differences.push(`Where the film shows “${short(m.text)}”, the page now says “${short(n.text)}”.`);
    else if (n.rect.some((v, k) => Math.abs(v - m.rect[k]) > 2.5)) differences.push(`“${short(m.text || m.selector)}” has moved or changed size.`);
  });
  return { same: differences.length === 0, differences, marks: now };
}

/** Brings a freshly opened demo to the filmed state. Used by the player and by the check made when a live version is built. */
export async function reachState(talk: FrameTalk, link: Pick<LiveLink, 'steps' | 'marks'>, onStep: (done: number, total: number) => void = () => {}, patienceMs = 12_000): Promise<Reached> {
  await talk.connected(patienceMs);
  await talk.ask('until', { stableMs: 150, timeoutMs: 6000, label: 'Opening the page' });
  for (const [i, step] of link.steps.entries()) {
    onStep(i, link.steps.length);
    await talk.ask('act', { step });
    const w = step.waitFor;
    await talk.ask('until', { ...(w?.selector && { selector: w.selector }), ...(w?.text && { text: w.text }), ...(step.expect && { expect: step.expect }), stableMs: i === link.steps.length - 1 ? 220 : 60, timeoutMs: Math.max(4000, w?.timeoutMs ?? 0), label: step.label });
  }
  onStep(link.steps.length, link.steps.length);
  const { marks } = await talk.ask('align', { marks: link.marks });
  return compareMarks(link.marks, marks);
}
