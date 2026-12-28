import type { Interval } from '../calculus/zeros.ts';
import { SMALLEST_NORMAL } from '../exact/rational.ts';
import type { RealFunction } from './compile.ts';
import { GOLDEN_RATIO } from './curve.ts';

/**
 * Numerische Suche für Funktionen ohne exakten Term. Sie findet, was auf dem Raster sichtbar wird;
 * vollständig ist sie nicht. Alle Vergleiche richten sich nach dem Rundungsfehler der Funktion
 * selbst, damit winzige Werte so genau untersucht werden wie große.
 */
export const SCAN_POINTS = 2000;
/** Mit der genauen Rechnung wird weniger oft halbiert: Dicht an der Stelle dauert sie am längsten. */
export const PROVEN_BISECTIONS = 44;
const BISECTIONS = 1100;
/** Dieser Anteil eines Unterschieds muss auch in beliebig kleinen Abschnitten bleiben. */
const REMAINING_JUMP = 2 ** -10;
/** Nach so vielen Halbierungen ist von einem glatten Verlauf fast nichts übrig. */
const JUMP_TESTS = 14;
const SUSPICIOUS = 2 ** -7;
/** Mehr Sprünge zeigt keine Liste mehr einzeln. */
export const MAX_BREAKS = 200;
/** Wo ein Sprung liegt, wird das Raster so viel feiner und das höchstens so oft hintereinander. */
const FINER = 8;
const MAX_DEPTH = 6;
/** Anteil, der auf keine besondere Stelle zwischen zwei Stützstellen fällt */
const MIDDLE = 0.4142;
/** So viele nicht mehr trennbare Sprünge gelten als Häufung. */
const MAX_COLLISIONS = 12;
/** So viele Rundungsfehler muss ein Unterschied mindestens betragen, um einer zu sein. */
const NOTICEABLE = 8;

export interface Sample {
    readonly x: number;
    readonly y: number;
}

export function sampleOf(f: RealFunction, { from, to }: Interval, count: number): Sample[] {
    return Array.from({ length: count + 1 }, (_, index) => {
        const x = index === count ? to : from + ((to - from) * index) / count;
        return { x, y: f(x) };
    });
}

/**
 * So ungenau ist ein Funktionswert dieser Größe mindestens. Unter 2^(−1022) hat er nur noch wenige
 * Stellen, zuletzt eine einzige: 1/(1 + x³⁶⁵) fällt dort in Stufen von 5·10^(−324) und ist null,
 * sobald der Nenner überläuft.
 */
export const roundingOf = (value: number): number =>
    2 * Number.EPSILON * Math.abs(value) + SMALLEST_NORMAL;

/** Rundungsfehler von f(x): So stark ändert sich der Wert schon zwischen benachbarten Zahlen. */
export function noiseAt(f: RealFunction, { x, y }: Sample): number {
    const step = Math.max(Math.abs(x) * 2 ** -51, Number.MIN_VALUE);
    const [a = NaN, b = NaN, c = NaN, d = NaN] = [-2, -1, 1, 2].map((count) => f(x + count * step));
    // An einer Sprungstelle sind die größten Unterschiede der Sprung selbst.
    const spread = [a - b, b - y, y - c, c - d]
        .map(Math.abs)
        .filter((change) => !Number.isNaN(change))
        .toSorted((left, right) => left - right);
    return (spread[1] ?? 0) + roundingOf(y);
}

/** Übliche Änderung zwischen benachbarten Zahlen auf einer Seite von x, ohne die Stelle selbst */
function roughnessBeside(f: RealFunction, x: number, side: -1 | 1): number {
    const step = side * Math.max(Math.abs(x) * 2 ** -51, Number.MIN_VALUE);
    const values = [2, 3, 5, 8, 13, 21].map((count) => f(x + count * step));
    const changes = values
        .slice(1)
        .map((value, index) => Math.abs(value - (values[index] ?? NaN)))
        .filter((change) => !Number.isNaN(change))
        .toSorted((a, b) => a - b);
    const largest = Math.max(0, ...values.filter(Number.isFinite).map(Math.abs));
    return (changes[Math.floor(changes.length / 2)] ?? 0) + roundingOf(largest);
}

/** Halbiert den Abschnitt, bis dazwischen keine Zahl mehr liegt. */
export function narrow(
    from: number,
    to: number,
    keepsLeft: (low: number, middle: number, high: number) => boolean,
    count = BISECTIONS,
): readonly [number, number] {
    let [low, high] = [from, to];
    for (let index = 0; index < count; index += 1) {
        const middle = low + (high - low) / 2;
        if (middle <= low || middle >= high) break;
        if (keepsLeft(low, middle, high)) high = middle;
        else low = middle;
    }
    return [low, high];
}

const GOLDEN_STEPS = 80;

/** Höchste (`sign` 1) oder tiefste Stelle (−1) nach dem Goldenen Schnitt */
export function climb(f: RealFunction, from: number, to: number, sign: number): number {
    let [low, high] = [from, to];
    for (let count = 0; count < GOLDEN_STEPS; count += 1) {
        const step = GOLDEN_RATIO * (high - low);
        const [a, b] = [high - step, low + step];
        if (!(a > low && b < high)) break;
        if (sign * f(a) >= sign * f(b)) high = b;
        else low = a;
    }
    return [low, low + (high - low) / 2, high].reduce((a, b) =>
        sign * f(b) > sign * f(a) ? b : a,
    );
}

/** Längere Dezimalzahlen sind keine, die jemand gemeint hätte. */
export const MEANT_DIGITS = 8;

/** So viel gröber als die Ungenauigkeit muss eine Dezimalzahl sein, um kein Zufall zu sein. */
const COINCIDENCE = 1000;

/** Die kürzeste Dezimalzahl, die höchstens `tolerance` entfernt liegt, sonst die Zahl selbst */
export function tidy(x: number, tolerance: number): number {
    if (Math.abs(x) <= tolerance) return 0;
    const size = Math.ceil(Math.log10(Math.abs(x)));
    for (let digits = 1; digits <= MEANT_DIGITS; digits += 1) {
        if (10 ** (size - digits) < COINCIDENCE * tolerance) break;
        const rounded = Number(x.toPrecision(digits));
        if (Math.abs(rounded - x) <= tolerance) return rounded;
    }
    return x;
}

/** So ungenau ist eine Stelle, die durch Halbieren gefunden wurde. */
export const placeError = (x: number, { from, to }: Interval): number =>
    2 ** -49 * Math.max(Math.abs(x), (to - from) / 16);

/** Rand des Definitionsbereichs zwischen einer Stelle mit und einer ohne Wert */
export function borderBetween(
    f: RealFunction,
    from: number,
    to: number,
): readonly [number, number] {
    const isUndefined = Number.isNaN(f(to));
    return narrow(from, to, (_, middle) => Number.isNaN(f(middle)) === isUndefined);
}

/** Stellen, die sich einem Rand in festen Verhältnissen nähern, von innen nach außen */
export function approaching(end: number, inside: number): number[] {
    const places: number[] = [];
    for (let step = inside - end; Math.abs(step) > Number.MIN_VALUE; step /= FINER) {
        if (Math.abs(step) <= 2 ** -48 * Math.abs(end)) break;
        places.push(end + step);
    }
    return places;
}

/** Ganze und halbe Zahlen, an denen Funktionen wie sgn² oft einen einzelnen Wert haben */
function meantPlaces({ from, to }: Interval): number[] {
    const [first, last] = [Math.ceil(2 * from), Math.floor(2 * to)];
    if (!(last - first <= SCAN_POINTS / 10)) return from < 0 && to > 0 ? [0] : [];
    return Array.from({ length: last - first + 1 }, (_, index) => (first + index) / 2 + 0);
}

/** Halbiert immer dort weiter, wo der größere Unterschied liegt; eine Lücke zählt als Stelle. */
function followStep(
    f: RealFunction,
    left: Sample,
    right: Sample,
    count = BISECTIONS,
): readonly [Sample, Sample] {
    let [low, high] = [left, right];
    for (let index = 0; index < count; index += 1) {
        const x = low.x + (high.x - low.x) / 2;
        if (x <= low.x || x >= high.x) break;
        const middle = { x, y: f(x) };
        const isLeft =
            Number.isNaN(middle.y) || Math.abs(middle.y - low.y) >= Math.abs(high.y - middle.y);
        if (isLeft) high = middle;
        else low = middle;
    }
    return [low, high];
}

const changeOver = ([low, high]: readonly [Sample, Sample]): number => Math.abs(high.y - low.y);

/** Sammelt Stellen, an denen f abreißt; dicht beieinander liegende sind dieselbe. */
class BreakScanner {
    readonly breaks: number[] = [];
    readonly #f: RealFunction;
    readonly #interval: Interval;
    /** Sprünge, die sich nur noch relativ zu ihrer Größe unterscheiden */
    #collisions = 0;

    constructor(f: RealFunction, interval: Interval) {
        this.#f = f;
        this.#interval = interval;
    }

    get isFull(): boolean {
        return this.breaks.length > MAX_BREAKS || this.#collisions > MAX_COLLISIONS;
    }

    examine(left: Sample, right: Sample): void {
        const [isLeft, isRight] = [left, right].map(({ y }) => !Number.isNaN(y));
        if (isLeft === true && isRight === true) this.#examineStep(left, right, 0);
        if (isLeft !== isRight) this.#examineBorder(left, right);
    }

    /** Rand zwischen einer Stelle mit und einer ohne Wert; dicht daneben kann f oft springen. */
    #examineBorder(left: Sample, right: Sample): void {
        const [low, high] = borderBetween(this.#f, left.x, right.x);
        this.#add([low, high]);
        const isDefinedLeft = !Number.isNaN(left.y);
        const [end, inside] = isDefinedLeft ? [low, left.x] : [high, right.x];
        const samples = approaching(end, inside)
            .map((x) => ({ x, y: this.#f(x) }))
            .sort((a, b) => a.x - b.x);
        this.#examineAll(samples, 0);
    }

    #examineStep(left: Sample, right: Sample, depth: number): void {
        const f = this.#f;
        const step = Math.abs(right.y - left.y);
        if (this.isFull) return;
        if (step === 0) {
            // Gleiche Werte an beiden Enden verdecken einen Sprung wie bei √x mod ½.
            const x = left.x + MIDDLE * (right.x - left.x);
            const middle = { x, y: f(x) };
            const isHiding = middle.y !== left.y && !Number.isNaN(middle.y);
            if (!isHiding || depth === MAX_DEPTH) return;
            this.#examineStep(left, middle, MAX_DEPTH);
            this.#examineStep(middle, right, MAX_DEPTH);
            return;
        }
        const near = followStep(f, left, right, JUMP_TESTS);
        const isSteep = !(changeOver(near) <= SUSPICIOUS * step);
        const [low, high] = isSteep ? followStep(f, ...near) : near;
        if (Number.isNaN(high.y)) {
            // Zwischen zwei Stützstellen liegt eine Lücke, vielleicht mit einer gewissen Breite.
            this.#examineBorder(low, high);
            if (right.x > high.x) this.#examineBorder(high, right);
            return;
        }
        const rest = changeOver([low, high]);
        if (!isSteep || !(rest > REMAINING_JUMP * step)) return;
        const noise = Math.max(roughnessBeside(f, low.x, -1), roughnessBeside(f, high.x, 1));
        if (!(rest > NOTICEABLE * noise)) return;
        if (!this.#add([low.x, high.x]) || depth === MAX_DEPTH) return;
        // Zwischen zwei Stützstellen können viele Sprünge liegen, etwa bei floor(1/x) neben null.
        this.#examineAll(sampleOf(f, { from: left.x, to: low.x }, FINER), depth + 1);
        this.#examineAll(sampleOf(f, { from: high.x, to: right.x }, FINER), depth + 1);
    }

    #examineAll(samples: readonly Sample[], depth: number): void {
        samples.slice(1).forEach((right, index) => {
            const left = samples[index] ?? right;
            if (!Number.isNaN(left.y + right.y)) this.#examineStep(left, right, depth);
        });
    }

    /** `false`, wenn die Stelle schon bekannt ist */
    #add([low, high]: readonly [number, number]): boolean {
        const middle = low + (high - low) / 2;
        const error = placeError(middle, this.#interval);
        const x = tidy(middle, error);
        const known = this.breaks.find((other) => Math.abs(other - x) <= 4 * error);
        if (known === undefined) {
            this.breaks.push(x);
            return true;
        }
        // Häufen sich Sprünge vor einer Stelle wie bei floor(ln x), sind es unendlich viele.
        const isDistinct = Math.abs(known - middle) > 2 ** -40 * Math.abs(middle);
        this.#collisions += isDistinct ? 1 : 0;
        return false;
    }
}

export interface BreakSearch {
    readonly breaks: readonly number[];
    /** Es sind zu viele; die Liste enthält nur einen Teil. */
    readonly isCrowded: boolean;
}

/** Ränder des Definitionsbereichs, Pole und Sprünge */
export function scanBreaks(f: RealFunction, interval: Interval): BreakSearch {
    const extra = meantPlaces(interval).map((x) => ({ x, y: f(x) }));
    const samples = [...sampleOf(f, interval, SCAN_POINTS), ...extra].sort((a, b) => a.x - b.x);
    const scanner = new BreakScanner(f, interval);
    for (const [index, right] of samples.slice(1).entries()) {
        scanner.examine(samples[index] ?? right, right);
        if (scanner.isFull) break;
    }
    const breaks = scanner.breaks.toSorted((a, b) => a - b);
    return { breaks, isCrowded: scanner.isFull };
}

/** Stellen, an denen f das Vorzeichen wechselt oder null ist, soweit das Raster sie zeigt */
export function scanSignChanges(f: RealFunction, interval: Interval): number[] {
    const samples = sampleOf(f, interval, SCAN_POINTS);
    return samples.slice(1).flatMap((right, index) => {
        const left = samples[index] ?? right;
        if (right.y === 0) return left.y === 0 ? [] : [right.x];
        if (!(left.y * right.y < 0)) return [];
        const sign = Math.sign(right.y);
        return [narrow(left.x, right.x, (_, middle) => Math.sign(f(middle)) === sign)[1]];
    });
}
