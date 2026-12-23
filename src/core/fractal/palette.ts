type Rgb = readonly [number, number, number];

/** Farbstützpunkte in gleichem Abstand; der Verlauf schließt sich vom letzten zum ersten. */
export const PALETTES = {
    ocean: {
        label: 'Ozean',
        stops: ['#040c30', '#1252b0', '#78caf4', '#fafcf0', '#fab22c', '#702c14'],
    },
    fire: {
        label: 'Feuer',
        stops: ['#140410', '#820e18', '#e85410', '#ffce54', '#fffae0', '#963228'],
    },
    neon: {
        label: 'Neon',
        stops: ['#0c0828', '#5c18c8', '#ec28a0', '#ffc478', '#28dcd2', '#104682'],
    },
    aurora: {
        label: 'Polarlicht',
        stops: ['#03121f', '#0b4f5c', '#1fa187', '#a8e063', '#f5fbd0', '#5b3fa0', '#1b1145'],
    },
    copper: {
        label: 'Kupfer',
        stops: ['#0b0d12', '#3a2a2a', '#a4562f', '#f0b27a', '#fff3e0', '#5f7f86', '#1d2c36'],
    },
    spectrum: {
        label: 'Spektrum',
        stops: ['#e0474c', '#e59a2f', '#a8c53a', '#2fb58a', '#2f8fd0', '#6a5ad6', '#bb4fc0'],
    },
    paper: {
        label: 'Papier',
        stops: ['#fbf7ec', '#d9c9a3', '#8a6f4e', '#2f2a33', '#5b6b83', '#c3cedb'],
    },
    mono: { label: 'Graustufen', stops: ['#101218', '#808692', '#f6f8fc', '#808692'] },
} as const satisfies Record<string, { readonly label: string; readonly stops: readonly string[] }>;

export type PaletteName = keyof typeof PALETTES;

export const PALETTE_NAMES = Object.keys(PALETTES) as readonly PaletteName[];

export function isPaletteName(name: string): name is PaletteName {
    return Object.hasOwn(PALETTES, name);
}

/** Lineares Licht zu einem sRGB-Kanal von 0 bis 1 */
const toLinear = (value: number): number =>
    value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
const toEncoded = (value: number): number =>
    value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;

function parseColor(color: string): Rgb {
    const value = Number.parseInt(color.slice(1), 16);
    return [
        toLinear(((value >> 16) & 255) / 255),
        toLinear(((value >> 8) & 255) / 255),
        toLinear((value & 255) / 255),
    ];
}

/** OKLab: Darin wirken Mischfarben gleichmäßig, ohne graue oder zu dunkle Übergänge. */
function toLab([r, g, b]: Rgb): Rgb {
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
    return [
        0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ];
}

export function fromLab([lightness, a, b]: Rgb): Rgb {
    const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
    const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
    const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
    const clamp = (value: number): number => Math.min(1, Math.max(0, value));
    return [
        clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
        clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
        clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
    ];
}

export const TABLE_SIZE = 2048;

/** Farbtabelle in linearem Licht, drei Werte je Eintrag */
export function createColorTable(name: PaletteName): Float32Array {
    const stops = PALETTES[name].stops.map((stop) => toLab(parseColor(stop)));
    const table = new Float32Array(TABLE_SIZE * 3);
    for (let entry = 0; entry < TABLE_SIZE; entry += 1) {
        const position = (entry / TABLE_SIZE) * stops.length;
        const index = Math.floor(position);
        const from = stops[index] ?? [0, 0, 0];
        const to = stops[(index + 1) % stops.length] ?? from;
        const mix = position - index;
        const blend = (channel: 0 | 1 | 2): number =>
            from[channel] + (to[channel] - from[channel]) * mix;
        table.set(fromLab([blend(0), blend(1), blend(2)]), 3 * entry);
    }
    return table;
}

const ENCODING_STEPS = 4095;
const ENCODED = Uint8ClampedArray.from(
    { length: ENCODING_STEPS + 1 },
    (_, step) => toEncoded(step / ENCODING_STEPS) * 255,
);

/** Mittelt `samples` Farbsummen und schreibt sie als deckende Pixel im Format von `ImageData`. */
export function writePixels(light: Float32Array, samples: number, pixels: Uint32Array): void {
    const scale = ENCODING_STEPS / samples;
    const encode = (value: number): number =>
        ENCODED[Math.min(ENCODING_STEPS, Math.round(value * scale))] ?? 0;
    for (let index = 0; index < pixels.length; index += 1) {
        const at = 3 * index;
        const red = encode(light[at] ?? 0);
        const green = encode(light[at + 1] ?? 0);
        const blue = encode(light[at + 2] ?? 0);
        pixels[index] = 0xff000000 | (blue << 16) | (green << 8) | red;
    }
}
