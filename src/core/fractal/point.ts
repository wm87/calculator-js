import { toDouble, toFixed } from './fixed.ts';
import { degreeOf, FRACTALS, isHolomorphic, type Complex, type FractalName } from './kinds.ts';
import { componentAt, type Component } from './nucleus.ts';
import { bitsFor, computeOrbit, power, type FixedPoint, type Orbit } from './reference.ts';

export type Fate =
    | {
          readonly type: 'escapes';
          /** Erster Schritt, nach dem |z| größer als 2 und |c| ist; von da an wächst es für immer. */
          readonly provenAt: number;
          readonly modulus: number;
          /** Schranken für den Abstand zum Rand der Menge, nach dem Koebe-Viertelsatz */
          readonly distance: { readonly from: number; readonly to: number } | null;
          readonly potential: number;
      }
    | { readonly type: 'open'; readonly steps: number }
    | {
          readonly type: 'periodic';
          readonly period: number;
          /** Schritte, bis die Bahn auf dem Zyklus ist; 0, wenn sie sich ihm nur nähert */
          readonly preperiod: number;
          /** Ableitung über einen Umlauf; unter 1 im Betrag zieht der Zyklus an, darüber stößt er ab. */
          readonly multiplier: Complex | null;
          readonly cycle: readonly Complex[];
      };

export interface PointReport {
    readonly fractal: FractalName;
    readonly point: FixedPoint;
    readonly seed: FixedPoint;
    readonly orbit: Orbit;
    readonly fate: Fate;
    /** Schicksal des kritischen Punkts 0; es entscheidet, ob eine Julia-Menge zusammenhängt. */
    readonly critical: Fate | null;
    /** Komponente der Menge, in der c liegt */
    readonly component: Component | null;
}

const ORIGIN: FixedPoint = { re: 0n, im: 0n };
const MAX_CYCLE_POINTS = 64;

function valueAt({ points }: Orbit, index: number): Complex {
    return { re: points[2 * index] ?? 0, im: points[2 * index + 1] ?? 0 };
}

const modulusOf = ({ re, im }: Complex): number => Math.hypot(re, im);

/** Ableitung des letzten Bahnpunkts nach c oder nach dem Startwert */
function derivativeAtEnd(orbit: Orbit, degree: number, isParameter: boolean): number {
    let [dx, dy] = isParameter ? [0, 0] : [1, 0];
    for (let index = 0; index < orbit.last; index += 1) {
        const { re, im } = valueAt(orbit, index);
        const [px, py] = power(re, im, degree - 1);
        [dx, dy] = [degree * (px * dx - py * dy), degree * (px * dy + py * dx)];
        if (isParameter) dx += 1;
    }
    return Math.hypot(dx, dy);
}

function fateOf(orbit: Orbit, name: FractalName, c: Complex): Fate {
    const { family, plane } = FRACTALS[name];
    const degree = degreeOf(family);
    const { last, cycle, isEscaped } = orbit;
    if (isEscaped) {
        const bound = Math.max(2, modulusOf(c));
        let provenAt = 0;
        while (provenAt < last && modulusOf(valueAt(orbit, provenAt)) <= bound) provenAt += 1;
        const modulus = modulusOf(valueAt(orbit, last));
        const potential = Math.log(modulus) * degree ** -last;
        const slope = derivativeAtEnd(orbit, degree, plane === 'parameter');
        const quotient = (modulus * Math.log(modulus)) / slope;
        const stretch = potential < 1e-8 ? 1 : Math.sinh(potential) / potential;
        const hasDistance = isHolomorphic(family) && Number.isFinite(quotient);
        return {
            type: 'escapes',
            provenAt,
            modulus: modulusOf(valueAt(orbit, provenAt)),
            potential,
            distance: hasDistance
                ? {
                      from: (quotient * stretch) / (2 * Math.exp(potential)),
                      to: 2 * quotient * stretch,
                  }
                : null,
        };
    }
    if (cycle === null) return { type: 'open', steps: last };
    const { start, period } = cycle;
    let multiplier: Complex | null = null;
    if (isHolomorphic(family)) {
        let [re, im] = [1, 0];
        for (let index = start; index < start + period; index += 1) {
            const { re: x, im: y } = valueAt(orbit, index);
            const [px, py] = power(x, y, degree - 1);
            [re, im] = [degree * (re * px - im * py), degree * (re * py + im * px)];
        }
        multiplier = { re, im };
    }
    const isRepelling = multiplier !== null && modulusOf(multiplier) >= 1;
    return {
        type: 'periodic',
        period,
        preperiod: isRepelling ? preperiodOf(orbit, period) : 0,
        multiplier,
        cycle: Array.from({ length: Math.min(period, MAX_CYCLE_POINTS) }, (_, index) =>
            valueAt(orbit, start + index),
        ),
    };
}

/** Auf einen abstoßenden Zyklus gerät eine Bahn nur genau, nach endlich vielen Schritten. */
function preperiodOf(orbit: Orbit, period: number): number {
    let index = 0;
    while (index + period <= orbit.last) {
        const [a, b] = [valueAt(orbit, index), valueAt(orbit, index + period)];
        if (Math.hypot(a.re - b.re, a.im - b.im) < 1e-12) return index;
        index += 1;
    }
    return index;
}

const toDoublePoint = ({ re, im }: FixedPoint): Complex => ({
    re: toDouble(re),
    im: toDouble(im),
});

/** Untersucht einen Punkt: Bahn, Schicksal, Abstand zum Rand und Komponente. */
export function analysePoint(
    fractal: FractalName,
    point: FixedPoint,
    seed: FixedPoint,
    pixel: number,
    limit: number,
): PointReport {
    const { family, plane } = FRACTALS[fractal];
    // Mehr Bits als im Bild: Der Zyklus soll auch auf einem Bildpunkt genau stimmen.
    const bits = bitsFor(pixel * 2 ** -32);
    const base = { fractal, point, seed };
    if (plane === 'dynamic') {
        const c = toDoublePoint(seed);
        const orbit = computeOrbit(family, point, seed, limit, bits);
        const critical = computeOrbit(family, ORIGIN, seed, limit, bits);
        return {
            ...base,
            orbit,
            fate: fateOf(orbit, fractal, c),
            critical: fateOf(critical, fractal, c),
            component: null,
        };
    }
    const orbit = computeOrbit(family, ORIGIN, point, limit, bits);
    const fate = fateOf(orbit, fractal, toDoublePoint(point));
    const component =
        fate.type === 'periodic' && fate.preperiod === 0
            ? componentAt(family, point, fate.period, 2)
            : null;
    return { ...base, orbit, fate, critical: null, component };
}

/** Ausschnitt, in dem eine Komponente mitsamt ihrer Umgebung das Bild füllt */
export function regionAround(
    fractal: FractalName,
    { nucleus, size }: Component,
): FixedPoint & { readonly span: number } {
    const { re, im, span } = FRACTALS[fractal].home;
    return {
        re: nucleus.re + toFixed(re * size.re - im * size.im),
        im: nucleus.im + toFixed(re * size.im + im * size.re),
        span: 1.25 * span * Math.hypot(size.re, size.im),
    };
}
