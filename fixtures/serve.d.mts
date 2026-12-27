export function availability(common?: 'one' | 'none' | 'several'): { weekends: string[]; people: { name: string; free: number[] }[] };
export function serve(site: string, o?: { port?: number; common?: 'one' | 'none' | 'several' }): Promise<{ url: string; set(v: { common: 'one' | 'none' | 'several' }): void; close(): Promise<void> }>;
