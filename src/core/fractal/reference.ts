import { ESCAPE_RADIUS_SQUARED } from './codes.ts';
import { FRACTION_BITS, toDouble, toFixed, type Fixed } from './fixed.ts';
import { degreeOf, isHolomorphic, type Family, type Plane } from './kinds.ts';
import { power } from './powers.ts';

export interface FixedPoint {
    readonly re: Fixed;
    readonly im: Fixed;
}

/** Eine Bahn, mit voller Tiefe gerechnet und auf Gleitkommazahlen gerundet */
export interface Orbit {
    /** z₀, z₁, …, abwechselnd Real- und Imaginärteil */
    readonly points: Float64Array;
    /** Index des letzten Punkts; dort ist die Bahn entkommen, geschlossen oder die Grenze erreicht. */
    readonly last: number;
    readonly isEscaped: boolean;
    /** Vorzeitig beendet, weil weitere Punkte nichts mehr nützen */
    readonly isStopped: boolean;
    /**
     * Ab `start` wiederholt sich die Bahn, bis auf die letzten Bits genau. Nähert sie sich dem
     * Zyklus nur, kann `period` ein Vielfaches der wahren Periode sein.
     */
    readonly cycle: { readonly start: number; readonly period: number } | null;
}

/** Betrag eines Bahnpunkts */
export const sizeAt = (points: Float64Array, index: number): number =>
    Math.hypot(points[2 * index] ?? 0, points[2 * index + 1] ?? 0);

/** Referenz eines Bildes: Alle Bildpunkte werden als kleine Abweichung davon gerechnet. */
export interface Reference {
    readonly family: Family;
    readonly plane: Plane;
    /** Punkt des Bildes, zu dem `main` gehört */
    readonly point: FixedPoint;
    readonly bits: number;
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

/**
 * Nachkommabits für die Referenz eines Bildes. In der dynamischen Ebene wird am kritischen Punkt aus
 * dem Abstand δ die Potenz δ^d; erst auf so viele Stellen genau unterscheidet c dort zwei Punkte.
 */
export function referenceBits(family: Family, plane: Plane, pixel: number): number {
    if (plane === 'parameter') return bitsFor(pixel);
    return Math.max(96, degreeOf(family) * Math.ceil(-Math.log2(pixel)) + GUARD_BITS);
}

/** Bringt eine Festkommazahl auf `bits` Nachkommabits. */
export const lower = (value: Fixed, bits: number): bigint =>
    bits <= FRACTION_BITS
        ? value >> BigInt(FRACTION_BITS - bits)
        : value << BigInt(bits - FRACTION_BITS);

/** Rundet auf Gleitkommazahlen, ohne deren Bereich zu verlassen. */
export function createRounder(bits: number): (value: bigint) => number {
    const drop = Math.max(0, bits - 960);
    const scale = 2 ** (drop - bits);
    const shift = BigInt(drop);
    return (value) => {
        const rounded = Number(drop === 0 ? value : value >> shift) * scale;
        // Ab 2^64 ist der Zwischenwert zu groß; so weit draußen kommt es auf die Zeit nicht an.
        return Number.isFinite(rounded) ? rounded : toDouble(value, bits);
    };
}

/** Gleich bis auf 16 der 64 Schutzbits. Gerundet verglichen, sähen auch entkommende Bahnen gleich aus. */
const isSame = (a: bigint, b: bigint): boolean => {
    const difference = a - b;
    return difference < 65536n && difference > -65536n;
};

type Step = (x: bigint, y: bigint) => readonly [bigint, bigint];

export function createStep(family: Family, cx: bigint, cy: bigint, bits: number): Step {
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

/** Begleitet eine Bahn Punkt für Punkt, angefangen bei z₀, und meldet, ab wann sie enden kann. */
export type Watch = (x: number, y: number) => boolean;

/**
 * Beendet eine Referenz, sobald benachbarte Bildpunkte dort einen Abstand über 1 haben. Beginnt die
 * Störungsrechnung danach von vorn, verschiebt ihr Rundungsfehler den Bildpunkt um weit weniger als
 * seine eigene Größe.
 */
export function watchSeparation(family: Family, plane: Plane, pixel: number): Watch {
    const degree = degreeOf(family);
    if (plane === 'dynamic') {
        // Jede Familie streckt in alle Richtungen gleich, um |d·z^(d−1)|; am kritischen Punkt zählt δ^d.
        let distance = Math.log2(pixel);
        return (x, y) => {
            const isSeparated = distance >= 0;
            const size = Math.max(Math.log2(Math.hypot(x, y)), distance);
            distance += Math.log2(degree) + (degree - 1) * size;
            return isSeparated;
        };
    }
    if (!isHolomorphic(family)) return () => false;
    let [dx, dy] = [0, 0];
    return (x, y) => {
        const isSeparated = Math.hypot(dx, dy) * pixel >= 1;
        [dx, dy] = derive(x, y, dx, dy, degree);
        return isSeparated;
    };
}

/** Ableitung nach c, einen Schritt weiter: z′ ↦ d·z^(d−1)·z′ + 1 */
function derive(
    x: number,
    y: number,
    dx: number,
    dy: number,
    degree: number,
): [dx: number, dy: number] {
    const [px, py] = power(x, y, degree - 1);
    return [degree * (px * dx - py * dy) + 1, degree * (px * dy + py * dx)];
}

/** So weit wird eine geschlossene Bahn mindestens fortgesetzt; das erlaubt lange Abkürzungen. */
const MIN_LENGTH = 1024;

export function computeOrbit(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
    limit: number,
    bits: number,
    watch: Watch = () => false,
    escapeSquared = ESCAPE_RADIUS_SQUARED,
): Orbit {
    const step = createStep(family, lower(c.re, bits), lower(c.im, bits), bits);
    const round = createRounder(bits);
    let capacity = Math.min(limit + 1, 4096);
    let points = new Float64Array(2 * capacity);
    let [x, y] = [lower(start.re, bits), lower(start.im, bits)];
    let reference: readonly [bigint, bigint] | null = null;
    let checkedAt = 0;
    let checkAt = 64;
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
        const isEscaped = re * re + im * im > escapeSquared;
        if (reference !== null && isSame(x, reference[0]) && isSame(y, reference[1])) {
            const cycle = { start: checkedAt, period: index - checkedAt };
            const last = Math.max(MIN_LENGTH, index + cycle.period);
            return { ...repeat(points, index, last, cycle.period), cycle };
        }
        const isStopped = watch(re, im);
        if (isEscaped || isStopped || index === limit) {
            const reached = points.slice(0, 2 * index + 2);
            return { points: reached, last: index, isEscaped, isStopped, cycle: null };
        }
        if (index === checkAt) {
            checkAt *= 2;
            checkedAt = index;
            reference = [x, y];
        }
        [x, y] = step(x, y);
    }
}

/** Setzt eine geschlossene Bahn bis `last` fort, ohne weiter zu rechnen. */
function repeat(points: Float64Array, index: number, last: number, period: number) {
    const longer = new Float64Array(2 * last + 2);
    longer.set(points.subarray(0, 2 * index + 2));
    for (let at = 2 * index + 2; at < longer.length; at += 1) {
        longer[at] = longer[at - 2 * period] ?? 0;
    }
    return { points: longer, last, isEscaped: false, isStopped: false };
}

const ORIGIN: FixedPoint = { re: 0n, im: 0n };

/** So groß darf dz/dc höchstens werden; darüber besteht z nur noch aus Rundungsfehlern. */
const steepestFor = (bits: number): number => 2 ** (bits - 32);

/** Mögliches Zentrum: seine Periode und der Abstand, in dem das Newton-Verfahren es suchen darf */
interface Guess {
    readonly period: number;
    readonly reach: number;
}

/**
 * Zentren in der Nähe von c. Ihre Perioden sind Schrittzahlen ab `from`, nach denen die Bahn der 0
 * näher kommt als je zuvor. Weiter weg als `NEAR_REACH` lohnt sich ein Zentrum nur, wenn c zu
 * seiner verkleinerten Kopie der Menge gehört.
 */
function closestReturns(
    degree: number,
    { points, last }: Orbit,
    from: number,
    span: number,
    bits: number,
): Guess[] {
    const guesses: Guess[] = [];
    let minimum = Infinity;
    let [x, y, dx, dy] = [0, 0, 0, 0];
    /** Zweierlogarithmus der Ableitung von z₁ nach z_n */
    let stretch = 0;
    for (let period = 1; period <= last; period += 1) {
        [dx, dy] = derive(x, y, dx, dy, degree);
        [x, y] = [points[2 * period] ?? 0, points[2 * period + 1] ?? 0];
        const slope = Math.hypot(dx, dy);
        if (!(slope <= steepestFor(bits))) break;
        const size = Math.hypot(x, y);
        if (size < minimum) {
            minimum = size;
            // Nach n Schritten ist die Abbildung nahe 0 fast z ↦ L·z^d + z_n. In den Koordinaten
            // der ganzen Menge entspricht das der Konstante L^(1/(d−1))·z_n.
            const isInCopy = Math.log2(size) + stretch / (degree - 1) <= 1;
            const reach = (isInCopy ? MAX_DISTANCE : NEAR_REACH) * span;
            // Der erste Newton-Schritt steht damit schon fest.
            if (period >= from && size <= 1.01 * reach * slope) guesses.push({ period, reach });
        }
        stretch += Math.log2(degree) + (degree - 1) * Math.log2(size);
    }
    return guesses;
}

const MAX_NEWTON_STEPS = 40;
/** Kleinere Schritte gehen im Rundungsfehler der Gleitkommazahlen unter. */
const SMALLEST_MOVE = 2 ** -930;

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
    const tolerance = Math.max(SMALLEST_MOVE, 2 ** (24 - bits));
    const steepest = steepestFor(bits);
    let [cx, cy] = [lower(guess.re, bits), lower(guess.im, bits)];
    let [movedX, movedY] = [0, 0];
    for (let attempt = 0; attempt < MAX_NEWTON_STEPS; attempt += 1) {
        const step = createStep(family, cx, cy, bits);
        let [x, y] = [0n, 0n];
        let [dx, dy] = [0, 0];
        for (let index = 0; index < period; index += 1) {
            const [re, im] = [round(x), round(y)];
            if (re * re + im * im > ESCAPE_RADIUS_SQUARED) return null;
            [dx, dy] = derive(re, im, dx, dy, degree);
            // Ein kleiner Newton-Schritt bewiese dann nichts mehr: Klein wäre er für jedes z.
            if (!(Math.hypot(dx, dy) <= steepest)) return null;
            [x, y] = step(x, y);
        }
        const [re, im] = [round(x), round(y)];
        const size = Math.hypot(dx, dy);
        if (size === 0) return null;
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

/** Kleinste Schrittzahl, nach der die Bahn des Zentrums wieder bei 0 ist */
export function truePeriod(
    family: Family,
    nucleus: FixedPoint,
    period: number,
    bits: number,
): number {
    const { points } = computeOrbit(family, ORIGIN, nucleus, period, bits);
    const zero = Math.min(2 ** -20, Math.max(1e3 * sizeAt(points, period), 2 ** (24 - bits)));
    for (let shorter = 1; shorter < period; shorter += 1) {
        if (period % shorter === 0 && sizeAt(points, shorter) <= zero) return shorter;
    }
    return period;
}

const FIRST_STAGE = 4096;
const STAGE_GROWTH = 4;
/** So nah am Bild, gemessen an dessen Ausdehnung, ist ein Zentrum die beste Referenz. */
const NEAR_REACH = 2;
/** So weit darf eine Referenz neben dem Bild liegen, gemessen an dessen Ausdehnung. */
export const MAX_DISTANCE = 1000;

export function computeReference(request: ReferenceRequest): Reference {
    const { family, plane, center, seed, span, pixel, limit } = request;
    const bits = referenceBits(family, plane, pixel);
    const base = { family, plane, bits };
    if (plane === 'dynamic') {
        const orbitOf = (start: FixedPoint): Orbit =>
            computeOrbit(family, start, seed, limit, bits, watchSeparation(family, plane, pixel));
        const critical = orbitOf(ORIGIN);
        const main = center.re === 0n && center.im === 0n ? critical : orbitOf(center);
        return { ...base, point: center, main, critical, period: null };
    }
    /** Vom Zentrum aus sind auch Punkte im Inneren schnell als solche zu erkennen. */
    const fromNucleus = (orbit: Orbit, from: number): Reference | null => {
        if (!isHolomorphic(family)) return null;
        for (const guess of closestReturns(degreeOf(family), orbit, from, span, bits)) {
            const point = findNucleus(family, center, guess.period, guess.reach, bits);
            if (point === null) continue;
            const period = truePeriod(family, point, guess.period, bits);
            const main = computeOrbit(family, ORIGIN, point, period, bits);
            return { ...base, point, main, critical: main, period };
        }
        return null;
    };
    // In Etappen, denn im Inneren genügt eine Periode statt der ganzen Bahn.
    let tried = 0;
    for (let stage = FIRST_STAGE; ; stage *= STAGE_GROWTH) {
        const length = Math.min(stage, limit);
        const watch = watchSeparation(family, plane, pixel);
        const main = computeOrbit(family, ORIGIN, center, length, bits, watch);
        const own = { ...base, point: center, main, critical: main, period: null };
        if (main.isEscaped) return own;
        const nucleus = fromNucleus(main, tried + 1);
        if (nucleus !== null) return nucleus;
        if (main.isStopped || main.cycle !== null || length === limit) return own;
        tried = length;
    }
}
