import { useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { useConnection } from '../state/events.ts';

/** An image from the local server. If it cannot load it shows `fallback`, and tries again when the server is back. */
export function Picture({ src, alt, fallback = null, ...rest }: ImgHTMLAttributes<HTMLImageElement> & { src: string; alt: string; fallback?: ReactNode }) {
  const epoch = useConnection((s) => s.epoch);
  const attempt = `${epoch} ${src}`;
  const [failed, setFailed] = useState('');
  if (failed === attempt) return fallback;
  return <img key={failed ? attempt : src} src={src} alt={alt} decoding="async" onError={() => setFailed(attempt)} {...rest} />;
}
