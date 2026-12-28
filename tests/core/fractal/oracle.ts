import { smoothEscape } from '../../../src/core/fractal/codes.ts';
import { FRACTION_BITS, parseFixed } from '../../../src/core/fractal/fixed.ts';
import {
    degreeOf,
    FRACTALS,
    type Family,
    type FractalName,
} from '../../../src/core/fractal/kinds.ts';
import { computeReference, type FixedPoint } from '../../../src/core/fractal/reference.ts';
import { createRegion, pixelSize, pointAt } from '../../../src/core/fractal/region.ts';
import {
    createSampler,
    MAX_REFERENCE_LENGTH,
    planFor,
    reachOf,
} from '../../../src/core/fractal/scene.ts';

export const ORIGIN: FixedPoint = { re: 0n, im: 0n };

export function at(re: string, im = '0'): FixedPoint {
    const [x, y] = [parseFixed(re), parseFixed(im)];
    if (x === null || y === null) throw new Error(`Keine Zahl: ${re}, ${im}`);
    return { re: x, im: y };
}

/** Wie weit Startwert und Konstante neben den gemeinten liegen dürfen */
interface Doubt {
    readonly start: number;
    readonly c: number;
}

export interface Verdict {
    /** Stufenlose Fluchtzeit; `null`, wenn nichts entkommt */
    readonly truth: number | null;
    /** Ob das Ergebnis im Rahmen der Zweifel überall gilt */
    readonly isSettled: boolean;
}

/** Eine Abweichung um diesen Anteil ändert die stufenlose Fluchtzeit um weniger als 0,01. */
const SETTLED = 0.01;

/**
 * Langsames Orakel: iteriert jeden Punkt einzeln mit `bits` Nachkommabits und teilt mit dem
 * geprüften Code nur die Formel für die stufenlose Fluchtzeit. Mit läuft eine Schranke dafür, wie
 * weit die Bahn eines Punkts daneben entfernt sein kann: |a^d − b^d| ≤ d·max(|a|, |b|)^(d−1)·|a − b|,
 * und Spiegeln oder Falten vergrößert keinen Abstand.
 */
export function judgeExactly(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
    limit: number,
    bits: number,
    doubt: Doubt = { start: 0, c: 0 },
): Verdict {
    const degree = degreeOf(family);
    let spread = doubt.start;
    const shift = BigInt(bits);
    const [up, down] = [
        BigInt(Math.max(0, bits - FRACTION_BITS)),
        BigInt(Math.max(0, FRACTION_BITS - bits)),
    ];
    const lift = (value: bigint): bigint => (value << up) >> down;
    let [x, y] = [lift(start.re), lift(start.im)];
    const [cx, cy] = [lift(c.re), lift(c.im)];
    for (let step = 0; step <= limit; step += 1) {
        const radius = Number((x * x + y * y) >> (2n * shift - 40n)) / 2 ** 40;
        const size = Math.sqrt(radius);
        if (radius > 65536) {
            const truth = smoothEscape(step, radius, degree);
            return { truth, isSettled: spread < SETTLED * size };
        }
        // Der Zuschlag gleicht aus, dass der Radius auf 40 Bits abgeschnitten ist.
        spread = degree * (size + 2 ** -20 + spread) ** (degree - 1) * spread + doubt.c;
        let [re, im] = [x, y];
        for (let count = 1; count < degree; count += 1) {
            [re, im] = [(re * x - im * y) >> shift, (re * y + im * x) >> shift];
        }
        if (family === 'tricorn' || (family === 'burningShip' && im > 0n)) im = -im;
        [x, y] = [re + cx, im + cy];
    }
    return { truth: null, isSettled: spread < SETTLED };
}

export const exactEscape = (...parameters: Parameters<typeof judgeExactly>): number | null =>
    judgeExactly(...parameters).truth;

export interface View {
    readonly fractal: FractalName;
    readonly center: FixedPoint;
    readonly span: number;
    readonly seed?: FixedPoint;
    readonly size?: { readonly width: number; readonly height: number };
}

/** Bildpunkte einer Ansicht, einmal wie in der App gerechnet und einmal mit dem Orakel */
export function openView({ fractal, center, span, seed = ORIGIN, size }: View) {
    const { family, plane } = FRACTALS[fractal];
    const region = createRegion(center, span);
    const canvas = size ?? { width: 40, height: 30 };
    const reference = computeReference({
        family,
        plane,
        center: { re: region.re, im: region.im },
        seed,
        span,
        pixel: pixelSize(region, canvas) * 2 ** -24,
        limit: MAX_REFERENCE_LENGTH,
    });
    const plan = planFor(reference, reachOf(region, canvas, reference));
    const scene = { fractal, region, seed };
    const power = plane === 'dynamic' ? degreeOf(family) : 1;
    const bits = Math.ceil(-Math.log2(span)) * power + 300;
    /** Urteil über einen Bildpunkt; `doubt` ist der Zweifel an seiner Lage in Bildpunkten. */
    const judge = (x: number, y: number, limit: number, doubt = 0): Verdict => {
        const point = pointAt(region, canvas, x, y);
        const distance = doubt * pixelSize(region, canvas);
        return plane === 'dynamic'
            ? judgeExactly(family, point, seed, limit, bits, { start: distance, c: 0 })
            : judgeExactly(family, ORIGIN, point, limit, bits, { start: 0, c: distance });
    };
    return {
        reference,
        sampler: (limit: number) => createSampler(scene, canvas, limit, plan),
        direct: (limit: number) => createSampler(scene, canvas, limit, null),
        judge,
        exact: (x: number, y: number, limit: number): number | null => judge(x, y, limit).truth,
    };
}

/** Über das Bild verstreute Stellen, die auf keiner Symmetrieachse liegen */
export const PROBES: readonly (readonly [x: number, y: number])[] = Array.from(
    { length: 10 },
    (_, index) => [(index * 17.31 + 3.2) % 40, (index * 11.77 + 1.9) % 30],
);
