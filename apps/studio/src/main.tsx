import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/fonts.css';
import './styles/tokens.css';
import './styles/base.css';
import './ui/ui.css';

async function start(): Promise<void> {
  if (import.meta.env.DEV && new URLSearchParams(location.search).has('mock')) await (await import('./dev/mock.ts')).install();
  const { App } = await import('./App.tsx');
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
}
void start();
