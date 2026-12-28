import { ESCAPE_RADIUS_SQUARED, OPEN, smoothEscape } from './codes.ts';
import { scaleByPowerOfTwo } from './fixed.ts';
import { degreeOf, type Family } from './kinds.ts';
import { differenceOfAbsolutes, power, quotient } from './powers.ts';
import { STRIDE, type PerturbationPlan, type Track } from './track.ts';

/** Zustand der Störungsrechnung, sobald δ wieder in den Bereich der Gleitkommazahlen passt */
export interface Arrival {
    readonly track: Track;
    readonly index: number;
    readonly iteration: number;
    readonly dx: number;
    readonly dy: number;
}

/** Komplexe Zahl (x + iy)·2^exponent; der größere Teil von x und y liegt zwischen 1 und 2. */
interface Scaled {
    readonly x: number;
    readonly y: number;
    readonly exponent: number;
}

function normalize(x: number, y: number, exponent: number): Scaled {
    const size = Math.max(Math.abs(x), Math.abs(y));
    if (size === 0) return { x: 0, y: 0, exponent: 0 };
    const shift = Math.floor(Math.log2(size));
    return {
        x: scaleByPowerOfTwo(x, -shift),
        y: scaleByPowerOfTwo(y, -shift),
        exponent: exponent + shift,
    };
}

/** Ist z um mehr als diese Zweierpotenz größer als δ, fällt δ neben z nicht ins Gewicht. */
const NEGLIGIBLE = 60;

/**
 * Anfang einer Bahn der dynamischen Ebene, deren δ für Gleitkommazahlen zu klein ist oder es am
 * kritischen Punkt würde: Dort wird aus δ die Potenz δ^d. Gerechnet wird mit eigenem Exponenten,
 * bis δ groß genug ist. Entscheidet sich der Bildpunkt schon vorher, ist das Ergebnis sein Wert.
 */
export function approach(
    { reference: { family }, main, critical, finest }: PerturbationPlan,
    offsetX: number,
    offsetY: number,
    limit: number,
): Arrival | number {
    const degree = degreeOf(family);
    let track = main;
    let index = 0;
    let iteration = 0;
    let delta = normalize(offsetX, offsetY, 0);
    const arrive = (dx: number, dy: number): Arrival => ({ track, index, iteration, dx, dy });
    while (2 ** delta.exponent < finest && (delta.x !== 0 || delta.y !== 0)) {
        const { points, last, cycle } = track.orbit;
        const [zx, zy] = [points[2 * index] ?? 0, points[2 * index + 1] ?? 0];
        const radius = zx * zx + zy * zy;
        if (radius > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, radius, degree);
        if (iteration >= limit) return OPEN;
        if (index === last) {
            if (cycle !== null) {
                if (2 ** (2 * delta.exponent + 3) < track.trap) return -cycle.period;
                index -= cycle.period;
                continue;
            }
            if (Number.isFinite(track.slack)) return OPEN;
            // Neben dem letzten Punkt der Referenz fällt δ nicht mehr ins Gewicht.
            [track, index] = [critical, 0];
            return arrive(zx, zy);
        }
        const isClose =
            Math.log2(Math.max(Math.abs(zx), Math.abs(zy))) < delta.exponent + NEGLIGIBLE;
        if (isClose) {
            const near = add(zx, zy, delta);
            if (Math.hypot(near.x, near.y) < Math.hypot(delta.x, delta.y)) {
                delta = normalize(near.x, near.y, delta.exponent);
                [track, index] = [critical, 0];
                continue;
            }
        }
        const found = isClose ? null : findShortcut(track, index, delta);
        if (found === null) {
            delta = isClose ? stepNear(family, zx, zy, delta) : stepAside(family, zx, zy, delta);
            index += 1;
            iteration += 1;
        } else {
            const [ax = 0, ay = 0] = track.entries.subarray(found.at, found.at + 2);
            const { x, y, exponent } = delta;
            delta = normalize(ax * x - ay * y, ax * y + ay * x, exponent);
            index += found.steps;
            iteration += found.steps;
        }
    }
    const { x, y, exponent } = delta;
    return arrive(scaleByPowerOfTwo(x, exponent), scaleByPowerOfTwo(y, exponent));
}

/** z + δ in Einheiten von 2^exponent */
function add(zx: number, zy: number, { x, y, exponent }: Scaled): { x: number; y: number } {
    return {
        x: scaleByPowerOfTwo(zx, -exponent) + x,
        y: scaleByPowerOfTwo(zy, -exponent) + y,
    };
}

/** Größte Abkürzung, die an dieser Stelle beginnt und für δ noch gilt */
function findShortcut(
    { orbit: { last }, entries, offsets }: Track,
    index: number,
    { exponent }: Scaled,
): { readonly at: number; readonly steps: number } | null {
    if (index === 0) return null;
    const size = 2 ** (2 * exponent + 3);
    let found: { at: number; steps: number } | null = null;
    let slot = index - 1;
    for (const [level, offset] of offsets.entries()) {
        const steps = 2 << level;
        if ((slot & 1) !== 0 || index + steps > last) break;
        slot >>= 1;
        const at = offset + STRIDE * slot;
        if (!(size < (entries[at + 4] ?? 0))) break;
        found = { at, steps };
    }
    return found;
}

/** f(z + δ) − f(z), wenn δ neben z verschwindet: die Ableitung an der Stelle z */
function stepAside(family: Family, zx: number, zy: number, { x, y, exponent }: Scaled): Scaled {
    const z = normalize(zx, zy, 0);
    if (family === 'burningShip') {
        const product = z.x * z.y;
        const edge = product === 0 ? 0 : product * 2 ** (z.exponent - exponent);
        return normalize(
            2 * (z.x * x - z.y * y),
            -2 * differenceOfAbsolutes(edge, z.x * y + z.y * x),
            exponent + z.exponent,
        );
    }
    const degree = degreeOf(family);
    const [fx, fy] = power(z.x, z.y, degree - 1);
    const [re, im] = [degree * (fx * x - fy * y), degree * (fx * y + fy * x)];
    return normalize(re, family === 'tricorn' ? -im : im, exponent + (degree - 1) * z.exponent);
}

/** f(z + δ) − f(z), wenn z nicht viel größer ist als δ; alles in Einheiten von 2^exponent */
function stepNear(family: Family, zx: number, zy: number, delta: Scaled): Scaled {
    const { x, y, exponent } = delta;
    const [px, py] = [scaleByPowerOfTwo(zx, -exponent), scaleByPowerOfTwo(zy, -exponent)];
    const degree = degreeOf(family);
    if (family === 'burningShip') {
        return normalize(
            (2 * px + x) * x - (2 * py + y) * y,
            -2 * differenceOfAbsolutes(px * py, px * y + py * x + x * y),
            2 * exponent,
        );
    }
    const [fx, fy] = quotient(px, py, x, y, degree);
    const [re, im] = [fx * x - fy * y, fx * y + fy * x];
    return normalize(re, family === 'tricorn' ? -im : im, degree * exponent);
}
