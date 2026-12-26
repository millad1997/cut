import type { Destination, Platform } from './schema.ts';

export interface PlatformProfile {
  id: Platform; name: string;
  width: number; height: number;
  /** Insets in px at 1080×1920 that the app's own interface may cover. Adjustable guides, not guarantees. */
  safe: { top: number; right: number; bottom: number; left: number };
  /** Rough shapes for the overlay preview, in 1080×1920 px. */
  overlay: { kind: 'rail' | 'caption' | 'header'; x: number; y: number; w: number; h: number }[];
  captionLimit: number; titleLimit?: number;
  maxSec: number;
  note: string; source: string; checkedOn: string;
}

/** Guides differ by device, account type and ad format, so users can edit them; the renderer never draws them into exports. */
export const PLATFORMS: Record<Platform, PlatformProfile> = {
  tiktok: {
    id: 'tiktok', name: 'TikTok', width: 1080, height: 1920, safe: { top: 130, right: 140, bottom: 484, left: 44 },
    overlay: [{ kind: 'header', x: 0, y: 0, w: 1080, h: 130 }, { kind: 'rail', x: 940, y: 860, w: 140, h: 620 }, { kind: 'caption', x: 0, y: 1436, w: 940, h: 484 }],
    captionLimit: 4000, maxSec: 600, note: 'Based on TikTok in-feed ad guidance with a long caption; organic posts usually leave more room.',
    source: 'https://ads.tiktok.com/business/en/guides/video-advertising-guide', checkedOn: 'unverified',
  },
  reels: {
    id: 'reels', name: 'Instagram Reels', width: 1080, height: 1920, safe: { top: 220, right: 120, bottom: 420, left: 60 },
    overlay: [{ kind: 'header', x: 0, y: 0, w: 1080, h: 220 }, { kind: 'rail', x: 960, y: 1080, w: 120, h: 520 }, { kind: 'caption', x: 0, y: 1500, w: 960, h: 420 }],
    captionLimit: 2200, maxSec: 180, note: 'Approximate organic layout. The profile grid also crops the cover to 3:4.',
    source: 'https://www.facebook.com/business/help/980593475366490', checkedOn: 'unverified',
  },
  shorts: {
    id: 'shorts', name: 'YouTube Shorts', width: 1080, height: 1920, safe: { top: 180, right: 190, bottom: 480, left: 48 },
    overlay: [{ kind: 'header', x: 0, y: 0, w: 1080, h: 180 }, { kind: 'rail', x: 890, y: 900, w: 190, h: 640 }, { kind: 'caption', x: 0, y: 1500, w: 890, h: 420 }],
    captionLimit: 100, titleLimit: 100, maxSec: 180, note: 'Approximate. Shorts use a title rather than a long caption.',
    source: 'https://support.google.com/youtube/answer/15424877', checkedOn: 'unverified',
  },
};
export const isPlatform = (d: Destination): d is Platform => d === 'tiktok' || d === 'reels' || d === 'shorts';

/** Safe insets scaled to any vertical size; other destinations get a plain 5% title-safe margin. */
export function safeArea(dest: Destination, width: number, height: number): { x: number; y: number; w: number; h: number } {
  if (isPlatform(dest) && height > width) {
    const s = PLATFORMS[dest].safe, kx = width / 1080, ky = height / 1920;
    return { x: s.left * kx, y: s.top * ky, w: width - (s.left + s.right) * kx, h: height - (s.top + s.bottom) * ky };
  }
  return { x: width * 0.05, y: height * 0.05, w: width * 0.9, h: height * 0.9 };
}
