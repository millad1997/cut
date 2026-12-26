import type { Quality } from '@cut/core';
import { Segmented } from '../ui/index.tsx';

const QUALITY: { value: Quality; label: string; title: string }[] = [
  { value: 'draft', label: 'Draft', title: 'Quickest to make. Full size, with stronger compression. For choosing, not for posting.' },
  { value: 'standard', label: 'Standard', title: 'Full size, ready to post.' },
  { value: 'high', label: 'High', title: 'Full size with less compression. Larger files.' },
  { value: 'max', label: 'Max', title: 'As little compression as possible. Slowest, largest.' },
];
const KEY = 'cut.quality';
export const savedQuality = (): Quality => { const q = localStorage.getItem(KEY) as Quality | null; return QUALITY.some((x) => x.value === q) ? q! : 'standard'; };
export const saveQuality = (q: Quality): void => localStorage.setItem(KEY, q);
export function QualityPicker({ value, onChange }: { value: Quality; onChange(q: Quality): void }) {
  return <Segmented label="Quality" value={value} options={QUALITY} onChange={onChange} />;
}
