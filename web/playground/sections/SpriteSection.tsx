import { useState } from 'react';
import { PixelPanel, PixelTag, Sprite } from '../../src/pixel';
import type { SpriteState, Who } from '../../src/pixel';

const STATES: SpriteState[] = ['idle', 'listening', 'thinking', 'talking', 'happy', 'sleepy'];
const WHO: Who[] = ['humpty', 'dumpty'];

export function SpriteSection() {
  const [mouth, setMouth] = useState(0.5);
  return (
    <>
      <PixelPanel title="Sprites, every state" tone="glass">
        {WHO.map((who) => (
          <div key={who} className="pg-states" data-who={who}>
            {STATES.map((state) => (
              <figure key={state} className="pg-cell">
                <Sprite who={who} state={state} scale={4} />
                <figcaption>
                  <PixelTag tone={who === 'humpty' ? 'warn' : 'info'}>
                    {state}
                  </PixelTag>
                </figcaption>
              </figure>
            ))}
          </div>
        ))}
      </PixelPanel>

      <PixelPanel title="Close-ups at scale 8" tone="cream">
        <div className="pg-row">
          <Sprite who="humpty" state="idle" scale={8} />
          <Sprite who="dumpty" state="idle" scale={8} />
          <Sprite who="humpty" state="talking" mouth={mouth} scale={8} />
          <Sprite who="dumpty" state="talking" mouth={mouth} scale={8} />
        </div>
        <label className="pg-slider">
          Mouth opening (talking): {mouth.toFixed(2)}
          <input type="range" min={0} max={1} step={0.01} value={mouth} onChange={(e) => setMouth(Number(e.target.value))} />
        </label>
        <div className="pg-row">
          {[0, 0.2, 0.45, 0.9].map((m) => (
            <figure key={m} className="pg-cell">
              <Sprite who="humpty" state="talking" mouth={m} scale={5} />
              <figcaption>
                <PixelTag>mouth {m}</PixelTag>
              </figcaption>
            </figure>
          ))}
        </div>
      </PixelPanel>
    </>
  );
}
