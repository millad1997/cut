import type { DatabaseSync } from 'node:sqlite';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { FileCache } from './cache.ts';
import type { JobQueue } from './jobs.ts';
import type { Kit } from './pipelines/shared.ts';
import { UserError } from './errors.ts';

/** Everything routes need. */
export interface App extends Kit { http: FastifyInstance; home: string; version: string; db: DatabaseSync; jobs: JobQueue; cache: FileCache }

/** Checks a request body or query and names the first problem in words. */
export function read<S extends z.ZodType>(schema: S, value: unknown): z.infer<S> {
  const r = schema.safeParse(value ?? {});
  if (r.success) return r.data;
  const i = r.error.issues[0];
  throw new UserError(`The request is not valid${i.path.length ? ` at “${i.path.join('.')}”` : ''}: ${i.message}`, { status: 400, retryable: false });
}
export type Params<K extends string> = { Params: Record<K, string> };
