import { splitName } from '../lib/format.ts';

/** One line that is shortened in its middle, because names of takes and alternates differ at their end. `tail` names the part that must stay. */
export function SplitName({ name, tail, title }: { name: string; tail?: string; title?: string }) {
  const [start, end] = tail && name.endsWith(tail) ? [name.slice(0, -tail.length), tail] : splitName(name);
  return <span className="split-name" title={title ?? name}><span>{start}</span>{end && <span>{end}</span>}</span>;
}
