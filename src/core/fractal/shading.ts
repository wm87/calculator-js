import { isEscaped, isInside, OPEN } from './codes.ts';
import { fromLab, TABLE_SIZE } from './palette.ts';
import type { Size } from './region.ts';

export const SHADINGS = {
    smooth: 'Verlauf',
    relief: 'Relief',
    filaments: 'Filamente',
    periods: 'Perioden',
} as const;

export type Shading = keyof typeof SHADINGS;

export const SHADING_NAMES = Object.keys(SHADINGS) as readonly Shading[];

export function isShading(name: string): name is Shading {
    return Object.hasOwn(SHADINGS, name);
}

/** Ordnet Fluchtzeiten den Farben zu; aus den Werten des Bildes selbst bestimmt. */
export interface ColorScale {
    /** Kleinste Fluchtzeit im Bild */
    readonly from: number;
    /** Bereich, über den sich fast alle Fluchtzeiten verteilen */
    readonly spread: number;
}

const MAX_SAMPLES = 20_000;

/** In der Tiefe liegen alle Fluchtzeiten dicht beieinander; erst ihr Bereich ergibt Kontrast. */
export function measureScale(values: Float64Array): ColorScale {
    const step = Math.max(1, Math.floor(values.length / MAX_SAMPLES));
    const escaped: number[] = [];
    for (let index = 0; index < values.length; index += step) {
        const value = values[index] ?? OPEN;
        if (isEscaped(value)) escaped.push(value);
    }
    const sorted = Float64Array.from(escaped).sort();
    const quantile = (share: number): number =>
        sorted[Math.min(sorted.length - 1, Math.floor(share * sorted.length))] ?? 0;
    const from = quantile(0.002);
    return { from, spread: Math.max(1, quantile(0.97) - from) };
}

/** Farbzyklen je Einheit von √Fluchtzeit, solange das Bild davon nicht zu unruhig wird */
const CYCLE_RATE = 0.11;
const MAX_CYCLES = 3.5;
const MIN_CYCLES = 0.7;
/** Anfang des Verlaufs; der sehr dunkle erste Farbton bliebe sonst auf großen Flächen stehen. */
const START = 0.12;
/** Die Wurzel wäre bei 0 unendlich steil und ergäbe dort zu dichte Bänder. */
const SOFTENING = 0.04;

/** Stelle im Farbverlauf, in Umläufen */
export function createPosition({ from, spread }: ColorScale): (value: number) => number {
    const cycles = Math.min(MAX_CYCLES, Math.max(MIN_CYCLES, CYCLE_RATE * Math.sqrt(spread)));
    const base = Math.sqrt(SOFTENING);
    const scale = cycles / (Math.sqrt(1 + SOFTENING) - base);
    return (value) => {
        const share = Math.max(0, (value - from) / spread);
        return START + scale * (Math.sqrt(share + SOFTENING) - base);
    };
}

const INSIDE_LIGHT = [0.0011, 0.0018, 0.003] as const;
/** Licht von links oben, im Bild zeigt y nach unten */
const LIGHT_X = -Math.SQRT1_2;
const LIGHT_Y = -Math.SQRT1_2;
const LIGHT_HEIGHT = 1.4;

/** Der goldene Winkel gibt auch benachbarten Perioden deutlich verschiedene Farbtöne. */
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));

export function periodColor(period: number): readonly [number, number, number] {
    const hue = 0.6 + period * GOLDEN_ANGLE;
    const lightness = period === 1 ? 0.5 : 0.62 + 0.1 * Math.cos(period);
    return fromLab([lightness, 0.13 * Math.cos(hue), 0.13 * Math.sin(hue)]);
}

export interface ShadeOptions {
    readonly shading: Shading;
    readonly scale: ColorScale;
    readonly table: Float32Array;
    /** Grad der Iteration, für den Abstand zum Rand */
    readonly degree: number;
    /** Größe des ganzen Bildes, auch wenn nur eine Kachel davon gefärbt wird */
    readonly picture: Size;
}

/**
 * Kürzere Bildseite, bei der ein Bildpunkt die Längeneinheit für Abstände ist. Größere Bilder
 * zeigen denselben Schein um den Rand feiner aufgelöst statt schmaler.
 */
const UNIT_SIDE = 300;

/**
 * Färbt eine Fläche aus Fluchtzeiten und addiert das Licht auf `light` (drei Werte je Bildpunkt).
 *
 * Der Abstand zum Rand folgt aus dem Potential G = d^−ν: |G / ∇G| = 1 / (ln d · |∇ν|). Der
 * Gradient kommt aus den Nachbarpunkten und gilt so für jedes Fraktal und jede Tiefe.
 */
export function shade(
    values: Float64Array,
    { width, height }: Size,
    { shading, scale, table, degree, picture }: ShadeOptions,
    light: Float32Array,
): void {
    const positionOf = createPosition(scale);
    const unit = Math.min(picture.width, picture.height) / UNIT_SIDE;
    const logDegree = Math.log(degree);
    const periodColors = new Map<number, readonly [number, number, number]>();
    const slope = (index: number, step: number, hasBefore: boolean, hasAfter: boolean): number => {
        const value = values[index] ?? 0;
        const before = hasBefore ? (values[index - step] ?? -1) : -1;
        const after = hasAfter ? (values[index + step] ?? -1) : -1;
        if (before >= 0 && after >= 0) return (after - before) / 2;
        if (after >= 0) return after - value;
        return before >= 0 ? value - before : 0;
    };

    for (let index = 0; index < values.length; index += 1) {
        const value = values[index] ?? OPEN;
        const at = 3 * index;
        let red: number;
        let green: number;
        let blue: number;
        if (value < 0) {
            [red, green, blue] = INSIDE_LIGHT;
            if (shading === 'periods' && isInside(value)) {
                let color = periodColors.get(value);
                if (color === undefined) {
                    color = periodColor(-value);
                    periodColors.set(value, color);
                }
                [red, green, blue] = color;
            }
        } else {
            const position = positionOf(value);
            const entry = 3 * Math.floor((position - Math.floor(position)) * TABLE_SIZE);
            red = table[entry] ?? 0;
            green = table[entry + 1] ?? 0;
            blue = table[entry + 2] ?? 0;
            if (shading !== 'smooth') {
                const column = index % width;
                const gx = slope(index, 1, column > 0, column < width - 1);
                const gy = slope(index, width, index >= width, index < width * (height - 1));
                const steepness = Math.hypot(gx, gy);
                let factor = 1;
                let glow = 0;
                if (shading === 'relief') {
                    const facing = steepness === 0 ? 0 : -(gx * LIGHT_X + gy * LIGHT_Y) / steepness;
                    const lit = Math.max(0, (facing + LIGHT_HEIGHT) / (1 + LIGHT_HEIGHT));
                    factor = 0.12 + 1.25 * lit * lit;
                    glow = 0.35 * lit ** 24;
                } else {
                    // Kehrwert des Abstands; aus dem Abstand wird 1 / (1 + Abstand / 2).
                    const inverse = logDegree * steepness * unit;
                    const nearness = inverse / (inverse + 0.5);
                    if (shading === 'filaments') {
                        factor = 0.03 + 0.95 * nearness ** 2;
                        glow = 0.16 * nearness ** 4;
                    } else {
                        // Die Perioden stehen im Vordergrund, außen genügt die Form.
                        const gray = 0.02 + 0.5 * nearness;
                        red = gray * 0.8;
                        green = gray * 0.9;
                        blue = gray;
                    }
                }
                red = red * factor + glow;
                green = green * factor + glow;
                blue = blue * factor + glow;
            }
        }
        light[at] = (light[at] ?? 0) + Math.min(1, red);
        light[at + 1] = (light[at + 1] ?? 0) + Math.min(1, green);
        light[at + 2] = (light[at + 2] ?? 0) + Math.min(1, blue);
    }
}
