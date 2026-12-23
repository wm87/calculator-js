import { INSIDE } from './fractal.ts';

type Rgb = readonly [number, number, number];

/** Farbstützpunkte in gleichem Abstand; der Verlauf schließt sich vom letzten zum ersten. */
export const PALETTES = {
    ocean: {
        label: 'Ozean',
        stops: [
            [4, 12, 48],
            [18, 82, 176],
            [120, 202, 244],
            [250, 252, 240],
            [250, 178, 44],
            [112, 44, 20],
        ],
    },
    fire: {
        label: 'Feuer',
        stops: [
            [20, 4, 16],
            [130, 14, 24],
            [232, 84, 16],
            [255, 206, 84],
            [255, 250, 224],
            [150, 50, 40],
        ],
    },
    neon: {
        label: 'Neon',
        stops: [
            [12, 8, 40],
            [92, 24, 200],
            [236, 40, 160],
            [255, 196, 120],
            [40, 220, 210],
            [16, 70, 130],
        ],
    },
    mono: {
        label: 'Graustufen',
        stops: [
            [16, 18, 24],
            [128, 134, 146],
            [246, 248, 252],
            [128, 134, 146],
        ],
    },
} as const satisfies Record<string, { readonly label: string; readonly stops: readonly Rgb[] }>;

export type PaletteName = keyof typeof PALETTES;

export const PALETTE_NAMES = Object.keys(PALETTES) as readonly PaletteName[];

export function isPaletteName(name: string): name is PaletteName {
    return Object.hasOwn(PALETTES, name);
}

const INSIDE_COLOR = 0xff_0a_06_04; // ABGR: fast schwarz
const TABLE_SIZE = 2048;
/** Farbzyklen je Einheit von √Fluchtzeit. */
const CYCLE_RATE = 0.11;

/** Farbtabelle; jeder Eintrag ist ein deckendes Pixel im Speicherformat von `ImageData`. */
export function createColorTable(name: PaletteName): Uint32Array {
    const stops: readonly Rgb[] = PALETTES[name].stops;
    const table = new Uint8ClampedArray(TABLE_SIZE * 4);
    for (let entry = 0; entry < TABLE_SIZE; entry += 1) {
        const position = (entry / TABLE_SIZE) * stops.length;
        const index = Math.floor(position);
        const from = stops[index] ?? [0, 0, 0];
        const to = stops[(index + 1) % stops.length] ?? from;
        const mix = position - index;
        for (const channel of [0, 1, 2] as const) {
            table[entry * 4 + channel] = from[channel] + (to[channel] - from[channel]) * mix;
        }
        table[entry * 4 + 3] = 255;
    }
    return new Uint32Array(table.buffer);
}

/** Färbt Fluchtzeiten ein und schreibt sie ab `offset` in die Pixel. */
export function colorize(
    values: Float32Array,
    table: Uint32Array,
    pixels: Uint32Array,
    offset = 0,
): void {
    values.forEach((value, index) => {
        const position = Math.floor(Math.sqrt(value) * CYCLE_RATE * TABLE_SIZE) % TABLE_SIZE;
        pixels[offset + index] = value === INSIDE ? INSIDE_COLOR : (table[position] ?? 0);
    });
}
