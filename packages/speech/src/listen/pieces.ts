/**
 * Where a long job keeps what it has finished. A recording of an hour is heard in pieces of seconds to minutes; with these at
 * hand, listening goes on after a pause, a restart or a crash instead of beginning again. Keys name the piece and its method.
 */
export interface Pieces { get<T>(key: string): T | undefined; put(key: string, value: unknown): void }

/** The piece from last time, or a new one that is kept as soon as it is there. */
export async function piece<T>(p: Pieces | undefined, key: string, make: () => Promise<T>): Promise<T> {
  const had = p?.get<T>(key);
  if (had !== undefined) return had;
  const value = await make();
  p?.put(key, value);
  return value;
}
