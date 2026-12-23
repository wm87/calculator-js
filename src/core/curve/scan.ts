import type { Interval } from '../calculus/zeros.ts';
import type { RealFunction } from './compile.ts';

/**
 * Numerische Suche für Funktionen ohne exakten Term. Sie findet, was auf dem Raster sichtbar wird;
 * vollständig ist sie nicht.
 */
const SCAN_POINTS = 2000;
const BISECTIONS = 60;
/** So viel größer als die Änderungen ringsum ist ein Sprung. */
const JUMP_FACTOR = 12;
const NEIGHBOURHOOD = 5;
/** Kleinere Unterschiede sind gegenüber den übrigen Werten Rundungsreste. */
const NOISE = 1e-5;
/** Dieser Anteil des Unterschieds muss auch in beliebig kleinen Abschnitten bleiben. */
const REMAINING_JUMP = 0.3;

interface Sample {
    readonly x: number;
    readonly y: number;
}

function sampleOf(f: RealFunction, { from, to }: Interval): Sample[] {
    return Array.from({ length: SCAN_POINTS + 1 }, (_, index) => {
        const x = from + ((to - from) * index) / SCAN_POINTS;
        return { x, y: f(x) };
    });
}

/** Halbiert den Abschnitt, bis er schmaler als `resolution` ist. */
function narrow(
    from: number,
    to: number,
    resolution: number,
    keepsLeft: (low: number, middle: number, high: number) => boolean,
): readonly [number, number] {
    let [low, high] = [from, to];
    for (let index = 0; index < BISECTIONS && high - low > resolution; index += 1) {
        const middle = (low + high) / 2;
        if (middle <= low || middle >= high) break;
        if (keepsLeft(low, middle, high)) high = middle;
        else low = middle;
    }
    return [low, high];
}

/** Rundet Suchergebnisse wie 0.9999999999 auf den gemeinten Wert. */
function tidy([low, high]: readonly [number, number]): number {
    const middle = (low + high) / 2;
    const tolerance = high - low + 1e-10 * Math.max(1, Math.abs(middle));
    for (let digits = 0; digits <= 6; digits += 1) {
        const rounded = Number(middle.toFixed(digits));
        if (Math.abs(rounded - middle) <= tolerance) return rounded === 0 ? 0 : rounded;
    }
    return middle;
}

/** Stellen mit Vorzeichenwechsel; Abschnitte, auf denen f überall 0 ist, zählen nicht. */
export function scanZeros(
    f: RealFunction,
    interval: Interval,
    breaks: readonly number[] = [],
): number[] {
    const samples = sampleOf(f, interval);
    const zeros: number[] = [];
    samples.forEach(({ x, y }, index) => {
        const [previous, next] = [samples[index - 1], samples[index + 1]];
        if (y === 0) {
            if (previous?.y !== 0 && next?.y !== 0) zeros.push(x === 0 ? 0 : x);
            return;
        }
        if (previous === undefined || !(previous.y * y < 0)) return;
        // Ein Vorzeichenwechsel über einen Sprung hinweg ist keine Nullstelle.
        if (breaks.some((point) => point >= previous.x && point <= x)) return;
        const sign = Math.sign(y);
        zeros.push(tidy(narrow(previous.x, x, 0, (_, middle) => Math.sign(f(middle)) === sign)));
    });
    return zeros;
}

const medianOf = (values: readonly number[]): number =>
    values.toSorted((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/**
 * Ränder des Definitionsbereichs und Sprünge. `resolution` ist die kleinste sinnvolle Breite: Ein
 * Differenzenquotient verschmiert Knicke über seine Schrittweite.
 */
export function scanBreaks(f: RealFunction, interval: Interval, resolution = 0): number[] {
    const samples = sampleOf(f, interval);
    const steps = samples
        .slice(1)
        .map(({ y }, index) => Math.abs(y - (samples[index]?.y ?? NaN)) || 0);
    const size = medianOf(samples.flatMap(({ y }) => (Number.isNaN(y) ? [] : [Math.abs(y)])));
    const breaks: number[] = [];
    const add = (range: readonly [number, number]): void => {
        const x = tidy(range);
        // Liegt ein Sprung genau auf dem Raster, fällt er in beiden Nachbarabschnitten auf.
        const isKnown = breaks.some((known) => Math.abs(known - x) <= 2 * resolution + 1e-9);
        if (!isKnown) breaks.push(x);
    };
    steps.forEach((step, index) => {
        const [left, right] = [samples[index], samples[index + 1]];
        if (left === undefined || right === undefined) return;
        const isDefined = (x: number): boolean => !Number.isNaN(f(x));
        const [isLeft, isRight] = [isDefined(left.x), isDefined(right.x)];
        if (isLeft !== isRight) {
            add(narrow(left.x, right.x, 0, (_, middle) => isDefined(middle) === isRight));
            return;
        }
        const usual = medianOf(
            steps.slice(Math.max(0, index - NEIGHBOURHOOD), index + NEIGHBOURHOOD + 1),
        );
        if (!isLeft || step <= Math.max(JUMP_FACTOR * usual, NOISE * Math.max(size, 1e-3))) return;
        const range = narrow(
            left.x,
            right.x,
            resolution,
            (low, middle, high) => Math.abs(f(middle) - f(low)) >= Math.abs(f(high) - f(middle)),
        );
        if (Math.abs(f(range[1]) - f(range[0])) > REMAINING_JUMP * step) add(range);
    });
    return breaks;
}
