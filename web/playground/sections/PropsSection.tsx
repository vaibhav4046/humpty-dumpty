import { PixelPanel, PixelProp, PixelTag } from '../../src/pixel';
import type { PropName } from '../../src/pixel';

const PROPS: readonly { name: PropName; scale: number }[] = [
  { name: 'horse', scale: 4 },
  { name: 'tree', scale: 3 },
  { name: 'bush', scale: 4 },
  { name: 'cloud', scale: 3 },
  { name: 'crown', scale: 6 },
  { name: 'envelope', scale: 6 },
  { name: 'briefcase', scale: 6 },
  { name: 'coin', scale: 6 },
  { name: 'firefly', scale: 6 },
  { name: 'flower', scale: 6 },
];

export function PropsSection() {
  return (
    <PixelPanel title="Props and world sprites" tone="glass">
      <div className="pg-row pg-row--end">
        {PROPS.map((p) => (
          <figure key={p.name} className="pg-cell">
            <div className="pg-prop">
              <PixelProp name={p.name} scale={p.scale} label={p.name} />
            </div>
            <figcaption>
              <PixelTag>{p.name}</PixelTag>
            </figcaption>
          </figure>
        ))}
      </div>
    </PixelPanel>
  );
}
