import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import { registerSW } from 'virtual:pwa-register';
import './styles/index.css';
import { App } from './app/App';
import { initAuth } from './data/auth';
import { initTheme } from './lib/theme';
import { initPrefs } from './lib/prefs';
import { applyDynamicType } from './lib/device';
import { toast } from './ui/Toast';

initTheme();
initPrefs();
applyDynamicType();
initAuth();

// A friend opening a share link (/s/<token>) gets the page only: no service worker caching
// the whole app on their phone, no storage request.
const sharedPage = location.pathname.startsWith('/s/');

if ('serviceWorker' in navigator && import.meta.env.PROD && !sharedPage) {
  const updateSW = registerSW({
    immediate: true,
    onNeedRefresh() {
      toast('A new version of Money Follows is ready.', { tone: 'info', action: { label: 'Update', run: () => updateSW(true) }, duration: 15000 });
    },
  });
}

if (navigator.storage?.persist && !sharedPage) navigator.storage.persist().catch(() => {});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <App />
    </MotionConfig>
  </StrictMode>,
);
