/** What can be said truthfully about each voice: accent and register from the model's author, pitch and pace measured on one test sentence. */
export interface Voice { id: string; label: string; lang: string; style?: string; /** Index inside the voice file. */ sid: number }

export const KOKORO_VOICES: Voice[] = [
  { id: 'bella', sid: 1, label: 'Bella', lang: 'en-US', style: 'American woman, mid pitch, quick and expressive' },
  { id: 'sarah', sid: 3, label: 'Sarah', lang: 'en-US', style: 'American woman, mid pitch, wide range, quick' },
  { id: 'michael', sid: 6, label: 'Michael', lang: 'en-US', style: 'American man, low pitch, moderate pace' },
  { id: 'emma', sid: 7, label: 'Emma', lang: 'en-GB', style: 'British woman, slightly lower pitch, even delivery' },
  { id: 'george', sid: 9, label: 'George', lang: 'en-GB', style: 'British man, mid pitch, moderate pace' },
  { id: 'nicole', sid: 2, label: 'Nicole', lang: 'en-US', style: 'American woman, close to a whisper, slow' },
  { id: 'isabella', sid: 8, label: 'Isabella', lang: 'en-GB', style: 'British woman, mid pitch, even delivery, quick' },
  { id: 'sky', sid: 4, label: 'Sky', lang: 'en-US', style: 'American woman, lower pitch, the quickest' },
  { id: 'blend', sid: 0, label: 'Bella and Sarah', lang: 'en-US', style: 'American woman, a blend of two voices, mid pitch, quick' },
  { id: 'adam', sid: 5, label: 'Adam', lang: 'en-US', style: 'American man, low pitch, quick, rougher sound' },
  { id: 'lewis', sid: 10, label: 'Lewis', lang: 'en-GB', style: 'British man, low pitch' },
];
