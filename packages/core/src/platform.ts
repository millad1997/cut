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
    captionLimit: 4000, maxSec: 600, note: 'TikTok publishes no pixel figures, only files to download, because the covered area depends on format and caption length. These are cautious estimates for a long caption. 600 s is the in-app recording limit; uploads can be longer.',
    source: 'https://ads.tiktok.com/help/article/tiktok-auction-in-feed-ads', checkedOn: '2026-12-26, from a search summary of the page',
  },
  reels: {
    id: 'reels', name: 'Instagram Reels', width: 1080, height: 1920, safe: { top: 220, right: 120, bottom: 420, left: 60 },
    overlay: [{ kind: 'header', x: 0, y: 0, w: 1080, h: 220 }, { kind: 'rail', x: 960, y: 1080, w: 120, h: 520 }, { kind: 'caption', x: 0, y: 1500, w: 960, h: 420 }],
    captionLimit: 2200, maxSec: 180, note: 'Estimate for organic posts. Meta’s advice for ads is stricter: keep 14% clear at the top (269 px), 35% at the bottom (672 px) and 6% at the sides. The profile grid also crops the cover to 3:4.',
    source: 'https://www.facebook.com/business/ads-guide/update/image/instagram-reels', checkedOn: '2026-12-26, from a search summary of the page',
  },
  shorts: {
    id: 'shorts', name: 'YouTube Shorts', width: 1080, height: 1920, safe: { top: 192, right: 190, bottom: 480, left: 48 },
    overlay: [{ kind: 'header', x: 0, y: 0, w: 1080, h: 180 }, { kind: 'rail', x: 890, y: 900, w: 190, h: 640 }, { kind: 'caption', x: 0, y: 1500, w: 890, h: 420 }],
    captionLimit: 100, titleLimit: 100, maxSec: 180, note: 'Google’s advice for Shorts ads is to avoid the top 10%, bottom 25% and right 10%; the right side here is wider to clear the buttons. Shorts use a title rather than a long caption. As ads, only the first 60 seconds play.',
    source: 'https://business.google.com/us/ad-solutions/youtube-ads/shorts-ads/', checkedOn: '2026-12-26, from a search summary of the page',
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
