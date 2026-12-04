import { PixelTag } from '../../pixel/ui/PixelTag';

/** Marks a card whose person or job is fictional sample data. Pass the item's isDemo flag; renders nothing when it is not demo. */
export function DemoBadge({ isDemo = true }: { isDemo?: boolean }) {
  if (!isDemo) return null;
  return <PixelTag tone="warn" title="Fictional sample data, not a real person or job">Demo</PixelTag>;
}
