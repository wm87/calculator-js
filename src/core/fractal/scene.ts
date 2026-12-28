import { escapeTime } from './escape.ts';
import { toDouble } from './fixed.ts';
import { degreeOf, FRACTALS, type FractalName } from './kinds.ts';
import { escapeNear } from './perturbation.ts';
import type { FixedPoint, Reference } from './reference.ts';
import { pixelSize, type Region, type Size } from './region.ts';
import { createPlan, type PerturbationPlan } from './track.ts';

export interface Scene {
    readonly fractal: FractalName;
    readonly region: Region;
    /** Konstante c der Julia-Mengen; für die übrigen ohne Bedeutung */
    readonly seed: FixedPoint;
}

/** Darunter reichen 64-Bit-Gleitkommazahlen allein nicht mehr für ein sauberes Bild. */
const DIRECT_SPAN = 1e-9;

/** In der dynamischen Ebene zählt die Potenz: Am kritischen Punkt wird aus dem Abstand δ ja δ^d. */
export function needsReference({ fractal, region }: Pick<Scene, 'fractal' | 'region'>): boolean {
    const { family, plane } = FRACTALS[fractal];
    return region.span ** (plane === 'dynamic' ? degreeOf(family) : 1) < DIRECT_SPAN;
}

/** Länger wird keine Referenzbahn; danach beginnt sie für jeden Bildpunkt von vorn. */
export const MAX_REFERENCE_LENGTH = 400_000;

/** Wert des Bildpunkts mit den Bildkoordinaten (x, y) */
export type Sampler = (x: number, y: number) => number;

export function createSampler(
    { fractal, region, seed }: Scene,
    size: Size,
    limit: number,
    plan: PerturbationPlan | null,
): Sampler {
    const { family, plane } = FRACTALS[fractal];
    const scale = pixelSize(region, size);
    const [left, top] = [-size.width / 2, size.height / 2];
    if (plan !== null) {
        const { point } = plan.reference;
        const originX = toDouble(region.re - point.re);
        const originY = toDouble(region.im - point.im);
        return (x, y) =>
            escapeNear(plan, originX + (left + x) * scale, originY + (top - y) * scale, limit);
    }
    const [re, im] = [toDouble(region.re), toDouble(region.im)];
    if (plane === 'parameter') {
        return (x, y) =>
            escapeTime(family, 0, 0, re + (left + x) * scale, im + (top - y) * scale, limit);
    }
    const [cx, cy] = [toDouble(seed.re), toDouble(seed.im)];
    return (x, y) =>
        escapeTime(family, re + (left + x) * scale, im + (top - y) * scale, cx, cy, limit);
}

/** Größter Abstand eines Bildpunkts von der Referenz, aufgerundet auf eine Zweierpotenz */
export function reachOf(region: Region, size: Size, { point }: Reference): number {
    const scale = pixelSize(region, size);
    const offset = Math.hypot(toDouble(region.re - point.re), toDouble(region.im - point.im));
    const reach = offset + (Math.hypot(size.width, size.height) / 2 + 1) * scale;
    return 2 ** Math.ceil(Math.log2(reach));
}

export const planFor = (reference: Reference, reach: number): PerturbationPlan =>
    createPlan(reference, reach);

export interface Tile extends Size {
    readonly x: number;
    readonly y: number;
}

const SMALLEST_BLOCK = 5;

/**
 * Werte einer Kachel, zeilenweise. `shift` verschiebt die Messpunkte innerhalb der Bildpunkte.
 *
 * Mandelbrot- und Julia-Mengen haben keine Löcher: Liegt ein geschlossener Rand ganz in der Menge,
 * dann auch alles darin. Solche Flächen werden gefüllt statt gerechnet.
 */
export function computeTile(
    sample: Sampler,
    tile: Tile,
    shift: { readonly x: number; readonly y: number },
    isFull: boolean,
): Float64Array<ArrayBuffer> {
    const { width, height } = tile;
    const values = new Float64Array(width * height).fill(NaN);
    const [offsetX, offsetY] = [tile.x + 0.5 + shift.x, tile.y + 0.5 + shift.y];
    const valueAt = (x: number, y: number): number => {
        const index = y * width + x;
        const known = values[index] ?? NaN;
        if (!Number.isNaN(known)) return known;
        const value = sample(offsetX + x, offsetY + y);
        values[index] = value;
        return value;
    };
    const compute = (left: number, top: number, right: number, bottom: number): void => {
        for (let y = top; y <= bottom; y += 1) {
            for (let x = left; x <= right; x += 1) valueAt(x, y);
        }
    };
    /** Gemeinsamer Wert aller Randpunkte, falls sie nicht entkommen */
    const commonValue = (left: number, top: number, right: number, bottom: number) => {
        const first = valueAt(left, top);
        let isCommon = first < 0;
        for (let x = left; x <= right; x += 1) {
            isCommon = valueAt(x, top) === first && valueAt(x, bottom) === first && isCommon;
        }
        for (let y = top; y <= bottom; y += 1) {
            isCommon = valueAt(left, y) === first && valueAt(right, y) === first && isCommon;
        }
        return isCommon ? first : null;
    };
    const divide = (left: number, top: number, right: number, bottom: number): void => {
        const [columns, rows] = [right - left + 1, bottom - top + 1];
        if (Math.min(columns, rows) < SMALLEST_BLOCK) {
            compute(left, top, right, bottom);
            return;
        }
        const common = commonValue(left, top, right, bottom);
        if (common !== null) {
            for (let y = top + 1; y < bottom; y += 1) {
                values.fill(common, y * width + left + 1, y * width + right);
            }
        } else if (columns >= rows) {
            const middle = (left + right) >> 1;
            divide(left, top, middle, bottom);
            divide(middle, top, right, bottom);
        } else {
            const middle = (top + bottom) >> 1;
            divide(left, top, right, middle);
            divide(left, middle, right, bottom);
        }
    };
    if (isFull) divide(0, 0, width - 1, height - 1);
    else compute(0, 0, width - 1, height - 1);
    return values;
}

/** Beim Burning Ship ist die Eigenschaft nicht bewiesen, dort zählt jeder Punkt einzeln. */
export const hasNoHoles = (name: FractalName): boolean => FRACTALS[name].family !== 'burningShip';
