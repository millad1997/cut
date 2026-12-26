/** JSON Schema helpers: every writer must return what was asked for, whatever its engine can enforce by itself. */
type Schema = Record<string, any>;

/** What is wrong with `value`, in words a model can act on. Covers the keywords CUT uses. */
export function mismatches(schema: Schema, value: unknown, at = 'the answer', root: Schema = schema): string[] {
  if (typeof schema.$ref === 'string') { const target = deref(schema.$ref, root); return target ? mismatches(target, value, at, root) : []; }
  if (schema.enum && !schema.enum.includes(value)) return [`${at} must be one of ${JSON.stringify(schema.enum)}`];
  if ('const' in schema && schema.const !== value) return [`${at} must be ${JSON.stringify(schema.const)}`];
  const options = schema.anyOf ?? schema.oneOf;
  if (options && !options.some((s: Schema) => !mismatches(s, value, at, root).length)) return [`${at} has the wrong form`];
  const out: string[] = (schema.allOf ?? []).flatMap((s: Schema) => mismatches(s, value, at, root));
  const types: string[] = schema.type ? [schema.type].flat() : [], type = value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value;
  if (types.length && !types.includes(type) && !(type === 'number' && types.includes('integer') && Number.isInteger(value))) return [...out, `${at} must be ${types.join(' or ')}`];
  if (typeof value === 'string') {
    if (value.length < (schema.minLength ?? 0)) out.push(`${at} must have at least ${schema.minLength} characters`);
    if (value.length > (schema.maxLength ?? Infinity)) out.push(`${at} must have at most ${schema.maxLength} characters`);
  } else if (typeof value === 'number') {
    if (value < (schema.minimum ?? -Infinity)) out.push(`${at} must be at least ${schema.minimum}`);
    if (value > (schema.maximum ?? Infinity)) out.push(`${at} must be at most ${schema.maximum}`);
  } else if (Array.isArray(value)) {
    if (value.length < (schema.minItems ?? 0)) out.push(`${at} must have at least ${schema.minItems} items`);
    if (value.length > (schema.maxItems ?? Infinity)) out.push(`${at} must have at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((v, i) => out.push(...mismatches(schema.items, v, `${at}[${i}]`, root)));
  } else if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (v[k] === undefined) out.push(`${at}.${k} is missing`);
    for (const [k, s] of Object.entries(schema.properties ?? {})) if (v[k] !== undefined) out.push(...mismatches(s as Schema, v[k], `${at}.${k}`, root));
  }
  return out;
}
const deref = (ref: string, root: Schema): Schema | undefined => ref.replace(/^#\/?/, '').split('/').filter(Boolean).reduce<any>((s, k) => s?.[k.replace(/~1/g, '/').replace(/~0/g, '~')], root);

function walk(schema: Schema, change: (s: Schema) => Schema): Schema {
  const s = change({ ...schema });
  for (const k of ['properties', '$defs', 'definitions']) if (s[k]) s[k] = Object.fromEntries(Object.entries(s[k]).map(([n, x]) => [n, walk(x as Schema, change)]));
  for (const k of ['anyOf', 'oneOf', 'allOf']) if (s[k]) s[k] = s[k].map((x: Schema) => walk(x, change));
  if (s.items) s.items = walk(s.items, change);
  return s;
}
const LIMITS: Record<string, (n: number) => string> = {
  minLength: (n) => `at least ${n} characters`, maxLength: (n) => `at most ${n} characters`, minItems: (n) => `at least ${n} items`, maxItems: (n) => `at most ${n} items`, minimum: (n) => `at least ${n}`, maximum: (n) => `at most ${n}`,
};
/** For the Claude API: it rejects size limits and open objects, so limits become part of the description and are checked on arrival. */
export const forClaude = (schema: Schema): Schema => walk(schema, (s) => {
  const said = Object.entries(LIMITS).flatMap(([k, words]) => (typeof s[k] === 'number' ? [words(s[k])] : []));
  for (const k of [...Object.keys(LIMITS), 'multipleOf', 'pattern', 'uniqueItems', 'default', 'examples', 'minProperties', 'maxProperties', '$schema']) delete s[k];
  if (s.oneOf) { s.anyOf = s.oneOf; delete s.oneOf; }
  if (s.properties || s.type === 'object') { s.properties ??= {}; s.additionalProperties = false; }
  if (said.length) s.description = [s.description, `Must be ${said.join(' and ')}.`].filter(Boolean).join(' ');
  return s;
});
/** For llama.cpp grammars, which know `oneOf` but not `anyOf`. */
export const forGrammar = (schema: Schema): Schema => walk(schema, (s) => { if (s.anyOf) { s.oneOf = s.anyOf; delete s.anyOf; } return s; });
