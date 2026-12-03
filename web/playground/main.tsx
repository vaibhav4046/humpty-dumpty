import { StrictMode, useState } from 'react';
import { createRoot } from 'react-dom/client';
import '../src/styles/pixel.css';
import './playground.css';
import { PixelButton, PixelToastProvider, PixelWorld } from '../src/pixel';
import type { SceneName } from '../src/pixel';
import { PropsSection } from './sections/PropsSection';
import { SpriteSection } from './sections/SpriteSection';
import { UiSection } from './sections/UiSection';

const SCENES: SceneName[] = ['meadow', 'office', 'night'];

function App() {
  const initial = new URLSearchParams(window.location.search).get('scene');
  const [scene, setScene] = useState<SceneName>(SCENES.includes(initial as SceneName) ? (initial as SceneName) : 'meadow');
  const dark = scene === 'night';
  return (
    <PixelToastProvider>
      <PixelWorld scene={scene} />
      <main className={`pg ${dark ? 'px-dark' : ''}`}>
        <header className="pg-header">
          <h1 className="pg-title">Humpty &amp; Dumpty: pixel kit</h1>
          <nav aria-label="Scene" className="pg-row">
            {SCENES.map((s) => (
              <PixelButton key={s} size="sm" variant={s === scene ? 'primary' : 'secondary'} aria-pressed={s === scene} onClick={() => setScene(s)}>
                {s}
              </PixelButton>
            ))}
          </nav>
        </header>
        <SpriteSection />
        <PropsSection />
        <UiSection />
        <p className="pg-foot">Scene: {scene}. Reduced motion shows static frames. Nothing here makes sound.</p>
      </main>
    </PixelToastProvider>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('#root missing');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
