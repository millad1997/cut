import { describe, expect, it } from 'vitest';
import { actsIn, actsOf, surePattern } from '../src/acts.ts';
import { graphQlBody, isGraphQlRead, operationsOf } from '../src/graphql.ts';

describe('words that say something happens', () => {
  const at = (path: string, reach: Parameters<typeof actsOf>[1] = 'sure') => actsOf(new URL(path, 'http://localhost:3000/'), reach);
  it('are found as words, however they are put together', () => {
    for (const p of ['/deleteUser', '/delete_user', '/DELETE-USER', '/doDelete', '/XMLDelete', '/users/3/delete.json', '/delete2']) expect(at(p), p).toEqual(['delete']);
    for (const p of ['/deleted-scenes', '/undeletable', '/cleared', '/senders', '/abandon', '/historia-del-arte']) expect(at(p), p).toEqual([]);
    expect(at('/tasks/3/rm')).toEqual(['rm']);
    expect(at('/licht/an', 'wide')).toEqual(['an']);
    expect(at('/an-introduction', 'wide'), 'short words only where they stand alone').toEqual([]);
  });
  it('are known in the spellings addresses use', () => {
    for (const p of ['/löschen', '/loeschen', '/loschen', '/L%C3%96SCHEN', '/%2564elete', '/%EF%BD%84elete', '/usuń', '/usun', '/удалить', '/削除', '/删除全部', '/삭제']) expect(at(p), p).toHaveLength(1);
    expect(at('/gate/open')).toEqual(['gate open']);
    expect(at('/sign_out')).toEqual(['sign out']);
  });
  it('count in parameters where those give orders, and not where they hold what somebody looks for', () => {
    for (const p of ['/?action=save', '/cm?cmnd=Power%20TOGGLE', '/x?logout', '/list?delete=3', '/a.js?do=drop']) expect(at(p).length, p).toBeGreaterThan(0);
    for (const p of ['/search?q=delete', '/list?title=send', '/icon?file=delete.svg', '/a.js?remove=1']) expect(at(p), p).toEqual([]);
    expect(at('/relay?state=on', 'wide')).toEqual(['on']);
    expect(at('/translate?t=how+to+open+a+shop', 'wide'), 'a sentence is no order').toEqual([]);
    expect(at('/list?order=asc&open=faq&post=3', 'wide')).toEqual([]);
  });
  it('are left alone in files and in modules of a dev server', () => { for (const p of ['/icons/delete.svg', '/src/remove/index.tsx', '/@id/__x00__clear', '/@fs/home/me/trash']) expect(at(p, 'wide'), p).toEqual([]); });
  it('reach the guard as one pattern, without what the user’s own address says', () => {
    const p = (given: string[]) => new RegExp(surePattern(given), 'u');
    expect(p([]).test('/ws?action=delete&id=3')).toBe(true);
    expect([p(['delete']).test('/delete'), p(['delete']).test('/remove'), p([]).test('/live')]).toEqual([false, true, false]);
  });
  it('are read in labels too', () => { expect(['Raus damit', 'Mettre à la corbeille', 'ON', 'Vypnout'].map((t) => actsIn(t, 'wide').length)).toEqual([1, 1, 1, 1]); expect(['About us', 'Opening hours', 'Pricing', 'Kontakt'].flatMap((t) => actsIn(t, 'wide'))).toEqual([]); });
});

describe('GraphQL', () => {
  it('is parsed, not guessed', () => {
    for (const q of ['{ items { id } }', 'query { a }', 'query Items($id: ID! = "3", $l: [Int!]! @x) @live { a: items(first: 10, w: {k: [1, 2.5, -3e2], s: "x # y", e: ASC, n: null, b: true}) @include(if: $f) { ...F ... on User { id } ... @skip(if: false) { b } } } fragment F on Item @y { id, name }', 'query($a: Int) { a(x: """block "q" \\""" end""") }', '{ a } # note\nquery B { b }']) expect(operationsOf(q), q).not.toBeNull();
    for (const q of ['', '{}', '{x', '{a}}', '{a "x"}', 'query', 'query the best customers of May', '{"cmd":"wipe"}', 'type X { a: Int }', '{a(x:)}', 'fragment on on X {a}', 'query{ok} mutation', '{...}']) expect(operationsOf(q), q).toBeNull();
    expect(operationsOf('{a'.repeat(50_000)), 'nested without end').toBeNull();
    expect(operationsOf('mutation M { kill: removeUser(id: 1) { ok } add }')).toEqual([{ kind: 'mutation', name: 'M', fields: ['removeUser', 'add'] }]);
  });
  it('reads only when every part of a body does, and nothing else is in it', () => {
    const body = (o: unknown) => isGraphQlRead(JSON.stringify(o));
    expect([{ query: '{a}' }, { query: 'query M{ok}', operationName: 'M', variables: { a: 1 }, extensions: {} }, { query: '{a}', variables: null, operationName: null }, [{ query: '{a}' }, { query: 'query{b}' }]].map(body)).toEqual([true, true, true, true]);
    expect([{ query: '{x}', remove: true }, { query: 'mutation{a}' }, { query: 'subscription{a}' }, [{ query: '{a}' }, { query: 'mutation{b}' }], [], {}, null, { query: '{a}', variables: [1] }, { query: 'fragment F on X{a}' }, { query: '{a(x: "#")} mutation B{b}' }].map(body)).toEqual(Array(10).fill(false));
    expect(graphQlBody('query=1')).toBeNull();
  });
});
