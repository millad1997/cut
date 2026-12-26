/** Files from a drop or a picker, including whole folders. */
const MEDIA = /\.(mp4|mov|m4v|mkv|webm|avi|mts|m2ts|mpg|mpeg|3gp|mxf|wmv|flv|ogv|mp3|wav|m4a|aac|flac|ogg|opus|aif|aiff|wma|png|jpe?g|webp|heic|heif|gif|tiff?|avif|bmp)$/i;
export const isMediaFile = (f: { name: string; type?: string }): boolean => !f.name.startsWith('.') && (MEDIA.test(f.name) || /^(video|audio|image)\//.test(f.type ?? ''));

const readAll = async (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
  const reader = dir.createReader(), out: FileSystemEntry[] = [];
  for (;;) { // a reader returns at most 100 entries per call
    const batch = await new Promise<FileSystemEntry[]>((ok, no) => reader.readEntries(ok, no));
    if (!batch.length) return out;
    out.push(...batch);
  }
};
async function walk(entry: FileSystemEntry): Promise<File[]> {
  if (entry.isFile) return [await new Promise<File>((ok, no) => (entry as FileSystemFileEntry).file(ok, no))];
  const inside: File[] = [];
  for (const e of await readAll(entry as FileSystemDirectoryEntry)) inside.push(...await walk(e));
  return inside;
}

/** An exported cut: a whole project in one file. */
export const isCutFile = (f: { name: string }): boolean => /^[^.].*\.cut$/i.test(f.name);
export interface Picked { media: File[]; skipped: string[]; folder?: string; /** Exported projects, which open on their own instead of going into another one. */ cuts?: File[] }
export function sortPicked(files: File[], folder?: string): Picked {
  const visible = files.filter((f) => !f.name.startsWith('.'));
  const cuts = visible.filter(isCutFile);
  return { media: visible.filter(isMediaFile), skipped: visible.filter((f) => !isMediaFile(f) && !isCutFile(f)).map((f) => f.name), folder, ...(cuts.length && { cuts }) };
}
export async function filesFromDrop(data: DataTransfer): Promise<Picked> {
  // Entries must be collected before the first await: the browser empties the DataTransfer after the event.
  const entries = [...data.items].map((i) => i.webkitGetAsEntry?.()).filter((e): e is FileSystemEntry => !!e);
  if (!entries.length) return sortPicked([...data.files]);
  const files: File[] = [];
  for (const e of entries) files.push(...await walk(e));
  return sortPicked(files, entries.length === 1 && entries[0].isDirectory ? entries[0].name : undefined);
}
export const hasFiles = (e: { dataTransfer: DataTransfer | null }): boolean => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
