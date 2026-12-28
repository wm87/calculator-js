import { exactDecimals, toDecimal } from './fixed.ts';
import { degreeOf, type Family } from './kinds.ts';
import type { FixedPoint } from './reference.ts';

/** Bahn, die nach endlich vielen Schritten genau auf einem Zyklus liegt */
export interface ClosedOrbit {
    /** z₀, z₁, … bis zum Ende des ersten Umlaufs, abwechselnd Real- und Imaginärteil */
    readonly points: readonly number[];
    readonly preperiod: number;
    readonly period: number;
}

const MAX_STEPS = 1000;

/** So viele Nachkommastellen braucht ein Punkt, um genau so wieder gelesen zu werden. */
export const decimalsOf = ({ re, im }: FixedPoint): number =>
    Math.max(exactDecimals(re), exactDecimals(im));

/**
 * Rechnet mit den Dezimalzahlen selbst, ganz ohne Rundung: 0.6² ist hier 0.36.
 *
 * Eine geschlossene Bahn hat nirgends mehr Nachkommastellen als c. Sonst enthielte der Nenner von z
 * einen Primfaktor von 10 öfter als der von c, und mit jeder Potenz käme er noch öfter vor. Darum
 * endet die Suche fast immer nach einem Schritt.
 */
export function closeExactly(family: Family, start: FixedPoint, c: FixedPoint): ClosedOrbit | null {
    const decimals = decimalsOf(c);
    if (decimalsOf(start) > decimals) return null;
    const degree = degreeOf(family);
    const one = 10n ** BigInt(decimals);
    const divisor = one ** BigInt(degree - 1);
    const [cx, cy] = [toDecimal(c.re, decimals), toDecimal(c.im, decimals)];
    let [x, y] = [toDecimal(start.re, decimals), toDecimal(start.im, decimals)];
    // Weiter außen als 2 und |c| entkommt die Bahn, und ihre Zahlen würden riesig.
    const [near, own] = [4n * one * one, cx * cx + cy * cy];
    const farthest = near > own ? near : own;
    const seen = new Map<string, number>();
    const points: number[] = [];
    for (let index = 0; index <= MAX_STEPS && x * x + y * y <= farthest; index += 1) {
        const key = `${x},${y}`;
        const preperiod = seen.get(key);
        if (preperiod !== undefined) return { points, preperiod, period: index - preperiod };
        seen.set(key, index);
        points.push(Number(x) / Number(one), Number(y) / Number(one));
        const [re, im] = powerOf(family, x, y, degree);
        if (re % divisor !== 0n || im % divisor !== 0n) return null;
        [x, y] = [re / divisor + cx, im / divisor + cy];
    }
    return null;
}

function powerOf(family: Family, x: bigint, y: bigint, degree: number): readonly [bigint, bigint] {
    let [re, im] = [x, y];
    for (let count = 1; count < degree; count += 1) [re, im] = [re * x - im * y, re * y + im * x];
    if (family === 'tricorn') return [re, -im];
    return [re, family === 'burningShip' && im > 0n ? -im : im];
}

/**
 * Liegt c genau auf dem Rand der Hauptkardioide oder des größten Kreises der Mandelbrot-Menge? Dort
 * ist der Zyklus neutral: Die Bahn bleibt beschränkt, schließt sich aber nie.
 */
export function isOnMainBoundary(c: FixedPoint): boolean {
    const decimals = decimalsOf(c);
    const one = 10n ** BigInt(decimals);
    const [x, y] = [toDecimal(c.re, decimals), toDecimal(c.im, decimals)];
    // q·(q + x − ¼) = ¼·y² mit q = (x − ¼)² + y², durchmultipliziert mit 256
    const [a, b] = [4n * x - one, 4n * y];
    const q = a * a + b * b;
    if (q * (q + 4n * a * one) === 4n * (b * one) ** 2n) return true;
    return 16n * ((x + one) ** 2n + y * y) === one * one;
}
