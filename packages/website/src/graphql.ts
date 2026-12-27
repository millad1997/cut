/**
 * Tells a GraphQL read from everything that only looks like one. A POST that reads is the one POST CUT lets through, so the document
 * is really parsed: a text that merely begins with "query" is not enough, and neither is a body that holds anything else besides.
 *
 * Only what a client may send is understood: operations and fragments, after the grammar of the October 2021 specification.
 */
type Token = { t: 'name' | 'mark' | 'number' | 'text' | 'end'; v: string };
const LEX = /(?:[\s,\ufeff]+|#[^\n\r]*)|(\.\.\.|[!$&()[\]{}:=|@])|([_A-Za-z]\w*)|(-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)(?![\w.])|("""(?:\\"""|[^])*?"""|"(?!"")(?:\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}|u\{[0-9a-fA-F]+\})|[^"\\\n\r])*")/y;
class NotGraphQl extends Error {}

function tokens(src: string): Token[] {
  const out: Token[] = [];
  LEX.lastIndex = 0;
  while (LEX.lastIndex < src.length) {
    const m = LEX.exec(src);
    if (!m) throw new NotGraphQl();
    if (m[1]) out.push({ t: 'mark', v: m[1] }); else if (m[2]) out.push({ t: 'name', v: m[2] }); else if (m[3]) out.push({ t: 'number', v: m[3] }); else if (m[4]) out.push({ t: 'text', v: m[4] });
  }
  return [...out, { t: 'end', v: '' }];
}

export interface Operation { kind: 'query' | 'mutation' | 'subscription'; name: string; /** Names of the fields it asks for at the top: for a mutation, what it does. */ fields: string[] }

class Parser {
  private at = 0;
  private readonly list: Token[];
  constructor(src: string) { this.list = tokens(src); }
  private get now(): Token { return this.list[this.at]; }
  private is(v: string): boolean { return this.now.t === 'mark' && this.now.v === v; }
  private skip(v: string): boolean { if (!this.is(v)) return false; this.at++; return true; }
  private need(v: string): void { if (!this.skip(v)) throw new NotGraphQl(); }
  private name(): string { const { t, v } = this.now; if (t !== 'name') throw new NotGraphQl(); this.at++; return v; }
  /** One or more of something between two signs. */
  private some(open: string, one: () => void, close: string): void { this.need(open); do one(); while (!this.skip(close)); }

  document(): Operation[] {
    const out: Operation[] = [];
    do { const o = this.definition(); if (o) out.push(o); } while (this.now.t !== 'end');
    return out;
  }
  private definition(): Operation | null {
    if (this.is('{')) return { kind: 'query', name: '', fields: this.selection() };
    const word = this.name();
    if (word === 'fragment') { if (this.name() === 'on') throw new NotGraphQl(); if (this.name() !== 'on') throw new NotGraphQl(); this.name(); this.directives(); this.selection(); return null; }
    if (word !== 'query' && word !== 'mutation' && word !== 'subscription') throw new NotGraphQl();
    const name = this.now.t === 'name' ? this.name() : '';
    if (this.is('(')) this.some('(', () => { this.need('$'); this.name(); this.need(':'); this.type(); if (this.skip('=')) this.value(); this.directives(); }, ')');
    this.directives();
    return { kind: word, name, fields: this.selection() };
  }
  private type(): void { if (this.skip('[')) { this.type(); this.need(']'); } else this.name(); this.skip('!'); }
  private directives(): void { while (this.skip('@')) { this.name(); this.args(); } }
  private args(): void { if (this.is('(')) this.some('(', () => { this.name(); this.need(':'); this.value(); }, ')'); }
  private value(): void {
    if (this.skip('$')) { this.name(); return; }
    if (this.skip('[')) { while (!this.skip(']')) this.value(); return; }
    if (this.skip('{')) { while (!this.skip('}')) { this.name(); this.need(':'); this.value(); } return; }
    if (this.now.t === 'mark' || this.now.t === 'end') throw new NotGraphQl();
    this.at++;
  }
  private selection(): string[] {
    const fields: string[] = [];
    this.some('{', () => {
      if (this.skip('...')) {
        if (this.now.t === 'name' && this.now.v !== 'on') { this.name(); this.directives(); return; }
        if (this.now.t === 'name') { this.name(); this.name(); }
        this.directives(); fields.push(...this.selection());
        return;
      }
      let field = this.name();
      if (this.skip(':')) field = this.name();
      this.args(); this.directives();
      if (this.is('{')) this.selection();
      fields.push(field);
    }, '}');
    return fields;
  }
}

/** The operations of a document, or null when it is not one a GraphQL server would accept. */
export function operationsOf(source: string): Operation[] | null {
  if (source.length > 200_000) return null;
  try { return new Parser(source).document(); } catch { /* not GraphQL, or nested deeper than anything real */ return null; }
}

const KEYS = new Set(['query', 'variables', 'operationName', 'extensions']);
const plain = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);
/** What a posted body asks a GraphQL server to do, or null when it is anything but a clean GraphQL request. */
export function graphQlBody(postData: string | null | undefined): Operation[] | null {
  if (!postData) return null;
  let body: unknown;
  try { body = JSON.parse(postData); } catch { return null; }
  const list = Array.isArray(body) ? body : [body], out: Operation[] = [];
  if (!list.length || list.length > 50) return null;
  for (const b of list) {
    if (!plain(b) || typeof b.query !== 'string' || Object.keys(b).some((k) => !KEYS.has(k))) return null;
    if (b.variables != null && !plain(b.variables)) return null;
    // A stored query is named by its fingerprint. What it does stands on the server, where CUT cannot read it.
    if (b.extensions != null && (!plain(b.extensions) || 'persistedQuery' in b.extensions)) return null;
    const ops = operationsOf(b.query);
    if (!ops?.length || (b.operationName != null && !ops.some((o) => o.name === b.operationName))) return null;
    out.push(...ops);
  }
  return out;
}

/** True for a body that holds queries and fragments and nothing else. */
export const isGraphQlRead = (postData: string | null | undefined): boolean => graphQlBody(postData)?.every((o) => o.kind === 'query') === true;
/** Where a GraphQL server listens. */
export const isGraphQlPath = (path: string): boolean => /graphql|gql/i.test(path);
