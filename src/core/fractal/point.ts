import { toDouble, toFixed } from './fixed.ts';
import {
    degreeOf,
    FRACTALS,
    isHolomorphic,
    type Complex,
    type Family,
    type FractalName,
    type Plane,
} from './kinds.ts';
import { componentAt, magnitude, type Component } from './nucleus.ts';
import { power } from './powers.ts';
import { examine, type Verdict } from './proof.ts';
import type { FixedPoint, Orbit } from './reference.ts';

export interface Distance {
    /** `null`, wenn nicht bewiesen ist, dass die Menge zusammenhängt */
    readonly from: number | null;
    readonly to: number;
}

export type Fate =
    | {
          readonly type: 'escapes';
          /** Erster Schritt, nach dem |z| größer als 2 und |c| ist; von da an wächst es für immer. */
          readonly provenAt: number;
          readonly modulus: number;
          /** Schranken für den Abstand zum Rand der Menge */
          readonly distance: Distance | null;
          /** Greensche Funktion; für späte Fluchten zu klein für eine Gleitkommazahl und dann 0 */
          readonly potential: number;
          /** Ihr Zehnerlogarithmus, der immer darstellbar ist */
          readonly logPotential: number;
      }
    | {
          readonly type: 'open';
          readonly steps: number;
          /** Gesetzt, wenn trotzdem feststeht, dass die Bahn beschränkt bleibt: genau am Hauptkörper */
          readonly isBounded?: true;
      }
    | {
          readonly type: 'periodic';
          readonly period: number;
          /** Schritte, bis die Bahn genau auf dem Zyklus ist; `null`, wenn sie sich ihm nur nähert */
          readonly preperiod: number | null;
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

const valueAt = (points: Float64Array, index: number): Complex => ({
    re: points[2 * index] ?? 0,
    im: points[2 * index + 1] ?? 0,
});

const modulusOf = ({ re, im }: Complex): number => Math.hypot(re, im);
const toDoublePoint = ({ re, im }: FixedPoint): Complex => ({ re: toDouble(re), im: toDouble(im) });

/** Ableitung des letzten Bahnpunkts nach c oder nach dem Startwert */
function derivativeAtEnd({ points, last }: Orbit, degree: number, plane: Plane): number {
    const isParameter = plane === 'parameter';
    let [dx, dy] = isParameter ? [0, 0] : [1, 0];
    for (let index = 0; index < last; index += 1) {
        const { re, im } = valueAt(points, index);
        const [px, py] = power(re, im, degree - 1);
        [dx, dy] = [degree * (px * dx - py * dy), degree * (px * dy + py * dx)];
        if (isParameter) dx += 1;
    }
    return Math.hypot(dx, dy);
}

/** Worauf sich das Schicksal einer Bahn bezieht */
interface Setting {
    readonly family: Family;
    readonly plane: Plane;
    readonly point: Complex;
    readonly c: Complex;
    /** Die Menge, zu der der Abstand gesucht ist, hängt nachweislich zusammen. */
    readonly isConnected: boolean;
}

/** Deckt ab, dass die Greensche Funktion G erst im Grenzwert ln|z|/d^n ist, |z| hier aber endlich. */
const LIMIT_MARGIN = 1e-4;

/**
 * Nach dem Koebe-Viertelsatz ist der Abstand mindestens sinh G/(2·e^G·|G′|). Das setzt eine
 * zusammenhängende Menge voraus. Höchstens ist er 2·G/|G′|, denn G ist außerhalb der Menge positiv
 * und harmonisch (Harnack), und nie mehr als `farthest`.
 */
function distanceFrom(
    potential: number,
    quotient: number,
    isConnected: boolean,
    farthest: number,
): Distance | null {
    // Nahe am kritischen Punkt oder jenseits des Gleitkommabereichs sagt der Quotient nichts aus.
    if (!(quotient > 0 && quotient < Infinity)) return null;
    // sinh G/(G·e^G), auch für winziges G genau
    const share = potential === 0 ? 1 : -Math.expm1(-2 * potential) / (2 * potential);
    return {
        from: isConnected ? ((quotient * share) / 2) * (1 - LIMIT_MARGIN) : null,
        to: Math.min(farthest, 2 * quotient * (1 + LIMIT_MARGIN)),
    };
}

function escapeOf(
    orbit: Orbit,
    provenAt: number,
    { family, plane, point, c, isConnected }: Setting,
): Fate {
    const degree = degreeOf(family);
    // Die Menge liegt ganz im Kreis mit dem Radius max(2, |c|) um 0.
    const farthest = modulusOf(point) + Math.max(2, modulusOf(c));
    const { points, last } = orbit;
    const modulus = modulusOf(valueAt(points, last));
    const growth = Math.log(modulus);
    // In der Parameterebene ist z₁ = c der Startwert.
    const steps = plane === 'parameter' ? last - 1 : last;
    const potential = growth * degree ** -steps;
    return {
        type: 'escapes',
        provenAt,
        modulus: modulusOf(valueAt(points, provenAt)),
        potential,
        logPotential: Math.log10(growth) - steps * Math.log10(degree),
        distance: isHolomorphic(family)
            ? distanceFrom(
                  potential,
                  (modulus * growth) / derivativeAtEnd(orbit, degree, plane),
                  isConnected,
                  farthest,
              )
            : null,
    };
}

function multiplierOf(cycle: Float64Array, family: Family): Complex | null {
    if (!isHolomorphic(family)) return null;
    const degree = degreeOf(family);
    let [re, im] = [1, 0];
    for (let index = 0; 2 * index < cycle.length; index += 1) {
        const point = valueAt(cycle, index);
        const [px, py] = power(point.re, point.im, degree - 1);
        [re, im] = [degree * (re * px - im * py), degree * (re * py + im * px)];
    }
    return { re, im };
}

function fateOf({ orbit, outcome }: Verdict, setting: Setting): Fate {
    if (outcome.type === 'escapes') return escapeOf(orbit, outcome.provenAt, setting);
    if (outcome.type === 'open') {
        const { steps, isBounded } = outcome;
        return { type: 'open', steps, ...(isBounded && { isBounded }) };
    }
    const { cycle } = outcome;
    const period = cycle.length / 2;
    return {
        type: 'periodic',
        period,
        preperiod: outcome.type === 'attracted' ? null : outcome.preperiod,
        multiplier: multiplierOf(cycle, setting.family),
        cycle: Array.from({ length: Math.min(period, MAX_CYCLE_POINTS) }, (_, index) =>
            valueAt(cycle, index),
        ),
    };
}

const isProvenBounded = (fate: Fate): boolean =>
    fate.type === 'periodic' || (fate.type === 'open' && fate.isBounded === true);

/** Untersucht einen Punkt: Bahn, Schicksal, Abstand zum Rand und Komponente. */
export function analysePoint(
    fractal: FractalName,
    point: FixedPoint,
    seed: FixedPoint,
    pixel: number,
    limit: number,
): PointReport {
    const { family, plane } = FRACTALS[fractal];
    const base = { fractal, point, seed };
    // Mehr Bits als im Bild: Der Zyklus soll auch auf einem Bildpunkt genau stimmen.
    const finest = pixel * 2 ** -32;
    /** Bahn von 0 für die Konstante c. Alle Parametermengen hängen zusammen. */
    const examineConstant = (c: FixedPoint) => {
        const verdict = examine(family, ORIGIN, c, finest, limit);
        const place = toDoublePoint(c);
        const setting = { family, plane: 'parameter', point: place, c: place } as const;
        return { verdict, fate: fateOf(verdict, { ...setting, isConnected: true }) };
    };
    if (plane === 'dynamic') {
        const { fate: critical } = examineConstant(seed);
        const verdict = examine(family, point, seed, finest, limit);
        const fate = fateOf(verdict, {
            family,
            plane,
            point: toDoublePoint(point),
            c: toDoublePoint(seed),
            isConnected: isProvenBounded(critical),
        });
        return { ...base, orbit: verdict.orbit, fate, critical, component: null };
    }
    const { verdict, fate } = examineConstant(point);
    const component = componentOf(family, point, fate, verdict.bits);
    return { ...base, orbit: verdict.orbit, fate, critical: null, component };
}

/** So weit liegt ein Punkt höchstens vom Zentrum seiner Komponente, gemessen an deren Größe. */
const FARTHEST = 2;

function componentOf(
    family: Family,
    point: FixedPoint,
    fate: Fate,
    bits: number,
): Component | null {
    if (fate.type !== 'periodic' || fate.multiplier === null) return null;
    if (modulusOf(fate.multiplier) >= 1) return null;
    const component = componentAt(family, point, fate.period, 2, bits);
    if (component?.period !== fate.period) return null;
    const { nucleus } = component;
    const distance = Math.hypot(toDouble(point.re - nucleus.re), toDouble(point.im - nucleus.im));
    return distance <= FARTHEST * magnitude(component) ? component : null;
}

/** Ausdehnung eines Ausschnitts, den eine Kopie der Größe `size` mitsamt ihrer Umgebung füllt */
export const frameSpan = (fractal: FractalName, size: number): number =>
    1.25 * FRACTALS[fractal].home.span * size;

/** Ausschnitt, in dem eine Komponente mitsamt ihrer Umgebung das Bild füllt */
export function regionAround(
    fractal: FractalName,
    { nucleus, size }: Component,
): FixedPoint & { readonly span: number } {
    const { re, im } = FRACTALS[fractal].home;
    return {
        re: nucleus.re + toFixed(re * size.re - im * size.im),
        im: nucleus.im + toFixed(re * size.im + im * size.re),
        span: frameSpan(fractal, Math.hypot(size.re, size.im)),
    };
}
