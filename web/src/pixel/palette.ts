// The one palette. 28 colours + transparent. Every sprite grid, scene and CSS token comes from here.
// Warm cream/butter, brick red, meadow green, sky blue, deep indigo night.

export interface PaletteEntry {
  /** Single character used in sprite grids. */
  readonly key: string;
  readonly name: string;
  readonly hex: string;
}

export const TRANSPARENT = '.';
export const MAX_COLOURS = 32;

export const PALETTE: readonly PaletteEntry[] = [
  { key: 'k', name: 'ink', hex: '#2b1d3f' },
  { key: 'K', name: 'void', hex: '#15102b' },
  { key: 'h', name: 'white', hex: '#ffffff' },
  { key: 'w', name: 'ivory', hex: '#fff6df' },
  { key: 'c', name: 'cream', hex: '#f7e4b0' },
  { key: 'C', name: 'butter', hex: '#e8c77d' },
  { key: 'b', name: 'toast', hex: '#c59a55' },
  { key: 'B', name: 'brown', hex: '#8a5a34' },
  { key: 'u', name: 'bark', hex: '#5c3a26' },
  { key: 'r', name: 'brick', hex: '#d2503f' },
  { key: 'R', name: 'brick-dark', hex: '#93312f' },
  { key: 'o', name: 'ember', hex: '#f08a4b' },
  { key: 'p', name: 'blush', hex: '#f4a7a0' },
  { key: 'l', name: 'leaf', hex: '#a8dc72' },
  { key: 'g', name: 'meadow', hex: '#5fae4f' },
  { key: 'G', name: 'fern', hex: '#3a7d44' },
  { key: 'D', name: 'pine', hex: '#1f4f3e' },
  { key: 's', name: 'sky-light', hex: '#8fd4f5' },
  { key: 'S', name: 'sky', hex: '#55a0e0' },
  { key: 'a', name: 'azure', hex: '#2f62b8' },
  { key: 'n', name: 'indigo', hex: '#28307f' },
  { key: 'N', name: 'night', hex: '#161a4f' },
  { key: 'y', name: 'gold', hex: '#ffd94d' },
  { key: 'Y', name: 'amber', hex: '#d79a1c' },
  { key: 'e', name: 'mist', hex: '#e6e1ef' },
  { key: 'E', name: 'dusk', hex: '#a69cc0' },
  { key: 'm', name: 'slate', hex: '#6a5a86' },
];

export type Rgb = readonly [number, number, number];

const HEX_RE = /^#[0-9a-fA-F]{6}$/;

export function hexToRgb(hex: string): Rgb {
  if (!HEX_RE.test(hex)) throw new Error(`Invalid hex colour: ${hex}`);
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Validate a palette definition and return key -> RGB. Throws on any structural error. */
export function parsePalette(entries: readonly PaletteEntry[]): ReadonlyMap<string, Rgb> {
  if (entries.length > MAX_COLOURS) throw new Error(`Palette has ${entries.length} colours (max ${MAX_COLOURS})`);
  const byKey = new Map<string, Rgb>();
  const seenHex = new Set<string>();
  for (const e of entries) {
    if (e.key.length !== 1) throw new Error(`Palette key must be one character: "${e.key}"`);
    if (e.key === TRANSPARENT) throw new Error(`Palette key "${TRANSPARENT}" is reserved for transparency`);
    if (byKey.has(e.key)) throw new Error(`Duplicate palette key "${e.key}"`);
    const hex = e.hex.toLowerCase();
    if (seenHex.has(hex)) throw new Error(`Duplicate palette colour ${hex}`);
    seenHex.add(hex);
    byKey.set(e.key, hexToRgb(e.hex));
  }
  return byKey;
}

export const PALETTE_RGB: ReadonlyMap<string, Rgb> = parsePalette(PALETTE);

/** Hex of a palette entry by its grid key. */
export function hexOf(key: string): string {
  const e = PALETTE.find((p) => p.key === key);
  if (!e) throw new Error(`Unknown palette key "${key}"`);
  return e.hex;
}

/** Named colours as TS constants, e.g. COLOR.brick. Mirrors the --px-* CSS variables. */
export const COLOR = Object.freeze(
  Object.fromEntries(PALETTE.map((p) => [p.name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase()), p.hex])),
) as Readonly<Record<string, string>>;

function channel(v: number): number {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two hex colours. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}
