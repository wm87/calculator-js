import { ESCAPE_RADIUS_SQUARED } from './codes.ts';
import { FRACTION_BITS, toFixed, type Fixed } from './fixed.ts';
import { degreeOf, isHolomorphic, type Family, type Plane } from './kinds.ts';

export interface FixedPoint {
    readonly re: Fixed;
    readonly im: Fixed;
}

/** Eine Bahn, mit voller Tiefe gerechnet und auf Gleitkommazahlen gerundet */
export interface Orbit {
    /** z₀, z₁, …, abwechselnd Real- und Imaginärteil */
    readonly points: Float64Array;
    /** Index des letzten Punkts; dort ist die Bahn entkommen oder die Grenze erreicht. */
    readonly last: number;
    readonly isEscaped: boolean;
    /** Ab `start` wiederholt sich die Bahn, bis auf die letzten Bits genau. */
    readonly cycle: { readonly start: number; readonly period: number } | null;
}

/** Referenz eines Bildes: Alle Bildpunkte werden als kleine Abweichung davon gerechnet. */
export interface Reference {
    readonly family: Family;
    readonly plane: Plane;
    /** Punkt des Bildes, zu dem `main` gehört */
    readonly point: FixedPoint;
    readonly bits: number;
    readonly limit: number;
    readonly main: Orbit;
    /** Bahn des kritischen Punkts 0. In der Parameterebene ist das `main` selbst. */
    readonly critical: Orbit;
    /** Periode, wenn die Referenz das Zentrum einer Komponente ist */
    readonly period: number | null;
}

export interface ReferenceRequest {
    readonly family: Family;
    readonly plane: Plane;
    readonly center: FixedPoint;
    /** Konstante c einer Julia-Menge */
    readonly seed: FixedPoint;
    readonly span: number;
    readonly pixel: number;
    readonly limit: number;
}

const GUARD_BITS = 64;

/** So viele Nachkommabits braucht eine Bahn, damit benachbarte Bildpunkte unterscheidbar bleiben. */
export const bitsFor = (pixel: number): number =>
    Math.min(FRACTION_BITS, Math.max(96, Math.ceil(-Math.log2(pixel)) + GUARD_BITS));

const lower = (value: Fixed, bits: number): bigint => value >> BigInt(FRACTION_BITS - bits);

/** Rundet auf Gleitkommazahlen, ohne deren Bereich zu verlassen. */
function createRounder(bits: number): (value: bigint) => number {
    const drop = Math.max(0, bits - 960);
    const scale = 2 ** (drop - bits);
    if (drop === 0) return (value) => Number(value) * scale;
    const shift = BigInt(drop);
    return (value) => Number(value >> shift) * scale;
}

/** Gleich bis auf 16 der 64 Schutzbits. Gerundet verglichen, sähen auch entkommende Bahnen gleich aus. */
const isSame = (a: bigint, b: bigint): boolean => {
    const difference = a - b;
    return difference < 65536n && difference > -65536n;
};

type Step = (x: bigint, y: bigint) => readonly [bigint, bigint];

function createStep(family: Family, cx: bigint, cy: bigint, bits: number): Step {
    const shift = BigInt(bits);
    const half = shift - 1n;
    switch (family) {
        case 'quadratic':
            return (x, y) => [(((x + y) * (x - y)) >> shift) + cx, ((x * y) >> half) + cy];
        case 'tricorn':
            return (x, y) => [(((x + y) * (x - y)) >> shift) + cx, cy - ((x * y) >> half)];
        case 'burningShip':
            return (x, y) => {
                const product = x * y;
                return [
                    (((x + y) * (x - y)) >> shift) + cx,
                    cy - ((product < 0n ? -product : product) >> half),
                ];
            };
        case 'cubic':
            return (x, y) => {
                const [u, v] = [((x + y) * (x - y)) >> shift, (x * y) >> half];
                return [((u * x - v * y) >> shift) + cx, ((u * y + v * x) >> shift) + cy];
            };
        case 'quartic':
            return (x, y) => {
                const [u, v] = [((x + y) * (x - y)) >> shift, (x * y) >> half];
                return [(((u + v) * (u - v)) >> shift) + cx, ((u * v) >> half) + cy];
            };
    }
}

/** Kürzer wird keine Bahn, die in einem Zyklus endet. */
const MIN_LENGTH = 1024;

export function computeOrbit(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
    limit: number,
    bits: number,
): Orbit {
    const step = createStep(family, lower(c.re, bits), lower(c.im, bits), bits);
    const round = createRounder(bits);
    let capacity = Math.min(limit + 1, 4096);
    let points = new Float64Array(2 * capacity);
    let [x, y] = [lower(start.re, bits), lower(start.im, bits)];
    let reference: readonly [bigint, bigint] | null = null;
    let checkedAt = 0;
    let checkAt = 64;
    let cycle: Orbit['cycle'] = null;
    for (let index = 0; ; index += 1) {
        if (index === capacity) {
            capacity = Math.min(limit + 1, 2 * capacity);
            const larger = new Float64Array(2 * capacity);
            larger.set(points);
            points = larger;
        }
        const [re, im] = [round(x), round(y)];
        points[2 * index] = re;
        points[2 * index + 1] = im;
        const isEscaped = re * re + im * im > ESCAPE_RADIUS_SQUARED;
        if (
            cycle === null &&
            reference !== null &&
            isSame(x, reference[0]) &&
            isSame(y, reference[1])
        ) {
            cycle = { start: checkedAt, period: index - checkedAt };
        }
        // Nach einer vollen Wiederholung bringt die Fortsetzung nichts Neues. Ein paar mehr davon
        // erlauben längere Abkürzungen.
        const hasRepeated = cycle !== null && index >= cycle.start + 2 * cycle.period;
        const isComplete = hasRepeated && index >= MIN_LENGTH;
        if (isEscaped || isComplete || index === limit) {
            return {
                points: points.slice(0, 2 * index + 2),
                last: index,
                isEscaped,
                cycle: hasRepeated ? shorten(points, cycle) : null,
            };
        }
        if (index === checkAt) {
            checkAt *= 2;
            checkedAt = index;
            reference = [x, y];
        }
        [x, y] = step(x, y);
    }
}

/** Ein Vielfaches der Periode wird auf die Periode gekürzt. */
function shorten(points: Float64Array, cycle: Orbit['cycle']): Orbit['cycle'] {
    if (cycle === null) return null;
    const { start, period } = cycle;
    // Einzelne Punkte können sich zufällig nahe kommen, ein ganzer Umlauf nicht.
    const isPeriod = (shorter: number): boolean => {
        for (let index = 2 * start; index < 2 * (start + period); index += 1) {
            const difference = (points[index + 2 * shorter] ?? 0) - (points[index] ?? 0);
            if (Math.abs(difference) > 1e-9) return false;
        }
        return true;
    };
    for (let shorter = 1; shorter <= period / 2; shorter += 1) {
        if (period % shorter === 0 && isPeriod(shorter)) return { start, period: shorter };
    }
    return cycle;
}

const ORIGIN: FixedPoint = { re: 0n, im: 0n };

/**
 * Schrittzahlen ab `from`, nach denen die Bahn der 0 näher kommt als je zuvor. Unter ihnen ist die
 * Periode jedes Zentrums in der Nähe.
 */
function closestReturns({ points, last }: Orbit, from: number): number[] {
    const returns: number[] = [];
    let minimum = Infinity;
    for (let index = 1; index <= last; index += 1) {
        const [x = 0, y = 0] = [points[2 * index], points[2 * index + 1]];
        const size = x * x + y * y;
        if (size >= minimum) continue;
        minimum = size;
        if (index >= from) returns.push(index);
    }
    return returns;
}

const MAX_NEWTON_STEPS = 40;

/**
 * Zentrum einer hyperbolischen Komponente: das c in der Nähe, dessen Bahn nach `period` Schritten
 * exakt zu 0 zurückkehrt. Gesucht mit dem Newton-Verfahren in voller Tiefe, aber nur im Abstand
 * `reach`; wer weiter läuft, landet bei einem fremden Zentrum.
 */
export function findNucleus(
    family: Family,
    guess: FixedPoint,
    period: number,
    reach: number,
    bits: number,
): FixedPoint | null {
    if (!isHolomorphic(family) || period < 1) return null;
    const degree = degreeOf(family);
    const round = createRounder(bits);
    const raise = BigInt(FRACTION_BITS - bits);
    const tolerance = 2 ** Math.max(-1000, 24 - bits);
    let [cx, cy] = [lower(guess.re, bits), lower(guess.im, bits)];
    let [movedX, movedY] = [0, 0];
    for (let attempt = 0; attempt < MAX_NEWTON_STEPS; attempt += 1) {
        const step = createStep(family, cx, cy, bits);
        let [x, y] = [0n, 0n];
        let [dx, dy] = [0, 0];
        for (let index = 0; index < period; index += 1) {
            // Ableitung nach c: z′ ↦ d·z^(d−1)·z′ + 1
            const [re, im] = [round(x), round(y)];
            if (re * re + im * im > ESCAPE_RADIUS_SQUARED) return null;
            const [fx, fy] = power(re, im, degree - 1);
            [dx, dy] = [degree * (fx * dx - fy * dy) + 1, degree * (fx * dy + fy * dx)];
            [x, y] = step(x, y);
        }
        const [re, im] = [round(x), round(y)];
        const size = Math.hypot(dx, dy);
        if (!Number.isFinite(size) || size === 0 || !Number.isFinite(re + im)) return null;
        const [ux, uy] = [dx / size, dy / size];
        const [moveX, moveY] = [(re * ux + im * uy) / size, (im * ux - re * uy) / size];
        movedX += moveX;
        movedY += moveY;
        if (!(Math.hypot(movedX, movedY) <= reach)) return null;
        cx -= toFixed(moveX) >> raise;
        cy -= toFixed(moveY) >> raise;
        if (Math.hypot(moveX, moveY) <= tolerance) return { re: cx << raise, im: cy << raise };
    }
    return null;
}

/** (x + iy)^n für kleine n */
export function power(x: number, y: number, exponent: number): readonly [number, number] {
    let [re, im] = [1, 0];
    for (let count = 0; count < exponent; count += 1) [re, im] = [re * x - im * y, re * y + im * x];
    return [re, im];
}

/** Kleinste Schrittzahl, nach der die Bahn des Zentrums wieder bei 0 ist */
export function truePeriod(
    family: Family,
    nucleus: FixedPoint,
    period: number,
    bits: number,
): number {
    const { points } = computeOrbit(family, ORIGIN, nucleus, period, bits);
    const sizeAt = (index: number): number =>
        Math.hypot(points[2 * index] ?? 0, points[2 * index + 1] ?? 0);
    const zero = Math.max(1e3 * sizeAt(period), 2 ** (24 - bits));
    for (let shorter = 1; shorter < period; shorter += 1) {
        if (period % shorter === 0 && sizeAt(shorter) <= zero) return shorter;
    }
    return period;
}

const FIRST_STAGE = 4096;
const STAGE_GROWTH = 4;

export function computeReference(request: ReferenceRequest): Reference {
    const { family, plane, center, seed, span, pixel, limit } = request;
    const bits = bitsFor(pixel);
    const base = { family, plane, bits, limit };
    if (plane === 'dynamic') {
        const main = computeOrbit(family, center, seed, limit, bits);
        const critical = computeOrbit(family, ORIGIN, seed, limit, bits);
        return { ...base, point: center, main, critical, period: null };
    }
    // In Etappen, denn im Inneren genügt eine Periode statt der ganzen Bahn.
    let tried = 0;
    for (let stage = FIRST_STAGE; ; stage *= STAGE_GROWTH) {
        const length = Math.min(stage, limit);
        const main = computeOrbit(family, ORIGIN, center, length, bits);
        if (!main.isEscaped) {
            for (const candidate of closestReturns(main, tried + 1)) {
                const point = findNucleus(family, center, candidate, 2 * span, bits);
                if (point === null) continue;
                // Vom Zentrum aus sind auch Punkte im Inneren schnell als solche zu erkennen.
                const period = truePeriod(family, point, candidate, bits);
                const orbit = computeOrbit(family, ORIGIN, point, period, bits);
                return { ...base, point, main: orbit, critical: orbit, period };
            }
            tried = length;
        }
        if (main.isEscaped || main.cycle !== null || length === limit) {
            return { ...base, point: center, main, critical: main, period: null };
        }
    }
}
