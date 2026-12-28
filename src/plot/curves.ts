import { encloseValues } from '../core/calculus/enclosure.ts';
import { toFunction } from '../core/calculus/numeric.ts';
import type { Condition } from '../core/calculus/parse.ts';
import { certainSignAt, sampleAt, valueAt } from '../core/calculus/precise.ts';
import { childrenOf, type Term } from '../core/calculus/term.ts';
import type { RealFunction } from '../core/curve/compile.ts';
import { CURVATURE_BLUR, SLOPE_BLUR } from '../core/curve/difference.ts';
import { meetsConditions, type PlotFunction } from '../core/curve/plot-function.ts';
import { boundsOf, boundsWithin, type Bounds } from '../core/curve/roundoff.ts';
import {
    surveyCurve,
    type Curve,
    type Enclose,
    type Extent,
    type Survey,
} from '../core/curve/sampling.ts';
import { Domain } from '../core/curve/signs.ts';
import { SMALLEST_NORMAL } from '../core/exact/rational.ts';

/** Eine Funktion und ihre Ableitungen in der Form, die das Abtasten braucht */
interface FunctionCurves {
    readonly value: Curve;
    readonly slope: Curve;
    readonly curvature: Curve;
}

/** Ob die Bedingung für keinen Wert in `range` gilt */
function isViolated(kind: Condition['kind'], { low, high }: Extent): boolean {
    switch (kind) {
        case 'nonzero':
            return false;
        case 'positive':
            return high <= 0;
        case 'nonnegative':
            return high < 0;
        case 'unit':
            return low > 1 || high < -1;
    }
}

function encloseTerm(term: Term, conditions: readonly Condition[]): Enclose {
    return (from, to) => {
        const isOutside = conditions.some((condition) => {
            const range = encloseValues(condition.term, from, to);
            return range !== null && isViolated(condition.kind, range);
        });
        return isOutside ? 'undefined' : encloseValues(term, from, to);
    };
}

/** Eine Reihe kostet so viel wie viele Additionen und Produkte. */
const SERIES_COST = 25;
const OPERATION_COST = 1.6;

/**
 * Mikrosekunden, die eine genaue Auswertung mindestens kostet; gleiche Funktionen rechnet sie nur
 * einmal. Bei Ei oder Si kann es je nach Argument ein Vielfaches sein. Das zählt die Abtastung mit,
 * sobald es angefallen ist.
 */
function costOf(term: Term, seen = new Set<string>()): number {
    if (term.type === 'function' || term.type === 'power') {
        if (seen.has(term.key)) return 0;
        seen.add(term.key);
    }
    const total = (own: number, parts: readonly Term[]): number =>
        parts.reduce((cost, part) => cost + costOf(part, seen), own);
    switch (term.type) {
        case 'sum':
            return total(OPERATION_COST, term.terms);
        case 'product':
            return total(OPERATION_COST, term.factors);
        case 'power': {
            const { base, exponent } = term;
            const isShort = exponent.type === 'number' && exponent.value.d <= 2n;
            return total(isShort ? OPERATION_COST : SERIES_COST, [base, exponent]);
        }
        case 'function':
            return total(SERIES_COST, [term.argument]);
        default:
            return OPERATION_COST;
    }
}

/** Mikrosekunden je Summand oder Faktor beim Einschließen */
const ENCLOSURE_STEP_COST = 0.2;

/** Zahl der Rechenschritte, wenn gleiche Teile nur einmal zählen */
function sizeOf(term: Term, seen = new Set<string>()): number {
    if (seen.has(term.key)) return 0;
    seen.add(term.key);
    const parts = childrenOf(term);
    return parts.reduce((size, part) => size + sizeOf(part, seen), parts.length);
}

/**
 * Ob der Wert nur zu klein für eine Gleitkommazahl sein kann wie 10⁻⁴⁰⁰·x. Hebt sich dagegen etwas auf
 * wie in |x| + x, sind die Grenzen viel weiter; genau zu rechnen brächte dort nichts Neues.
 */
function isUnderflow({ low, high }: Extent): boolean {
    const size = Math.max(-low, high);
    return size > 0 && size < SMALLEST_NORMAL;
}

/** Reine Gleitkommarechnung; ±Infinity, wo ein Zwischenwert den Zahlenbereich verlässt */
function estimate(term: Term, conditions: readonly Condition[]): RealFunction {
    const evaluate = toFunction(term);
    const checks = conditions.map((condition) => {
        const measure = toFunction(condition.term);
        const bounds = boundsOf(condition.term);
        return { measure, bounds, conditions: [{ ...condition, evaluate: measure }] };
    });
    return (x) => {
        let isOpen = false;
        for (const { measure, bounds, conditions: single } of checks) {
            const value = measure(x);
            if (!Number.isNaN(value)) {
                if (meetsConditions(single, x)) continue;
                if (value !== 0 || !isUnderflow(bounds(x, x))) return NaN;
            }
            isOpen = true;
        }
        const value = isOpen ? NaN : evaluate(x);
        return Number.isNaN(value) ? Infinity : value;
    };
}

/** Prüft die Bedingungen auch dort, wo Auslöschung ihr Vorzeichen verdeckt; `null` lässt es offen. */
function preciseCheck(conditions: readonly Condition[]): (x: number) => boolean | null {
    const measure = (term: Term, x: number): number | null => {
        const value = valueAt(term, x, 'quick') ?? NaN;
        if (value !== 0) return value;
        // Dicht neben der Null gilt 1 − cos x hier schon als 0, obwohl es noch positiv ist.
        const sign = certainSignAt(term, x);
        return sign === null ? null : sign * Number.MIN_VALUE;
    };
    return (x) => {
        let isOpen = false;
        for (const condition of conditions) {
            const value = measure(condition.term, x);
            if (meetsConditions([{ ...condition, evaluate: () => value ?? 0 }], x)) continue;
            if (value !== null) return false;
            isOpen = true;
        }
        return isOpen ? null : true;
    };
}

/** Genauer Wert; `null`, wo Auslöschung ihn trotz vieler Stellen verdeckt */
function preciseValueOf(term: Term): (x: number) => number | null {
    const evaluate = toFunction(term);
    return (x) => {
        const sample = sampleAt(term, x, 'quick');
        if (Math.abs(sample) !== Infinity) return sample;
        // Wo auch die genaue Rechnung überläuft, bleibt noch, ob etwas Unendliches herauskommt.
        const value = valueAt(term, x, 'quick') ?? evaluate(x);
        return Number.isNaN(value) ? null : value;
    };
}

const NOWHERE: Curve = {
    value: () => NaN,
    enclose: () => 'undefined',
    precise: null,
    blur: 0,
};

/** Grenzen an einzelnen Stellen; der Wert einer Stelle und sein Fehler fragen kurz nacheinander. */
function rememberingLast(bounds: Bounds): (x: number) => Extent {
    let last: { readonly x: number; readonly extent: Extent } | null = null;
    return (x) => {
        if (last?.x !== x) last = { x, extent: bounds(x, x) };
        return last.extent;
    };
}

/** Liegen die Grenzen relativ zu ihrer Größe so dicht, ist jede Zahl dazwischen genau genug. */
const NARROW = 2 ** -30;

/**
 * Schneller Wert aus den Grenzen, die jede Stelle ohnehin braucht. Bei der zweiten Ableitung von 30
 * Faktoren dauert die Gleitkommarechnung doppelt so lang; nötig ist sie nur, wo sich etwas aufhebt.
 */
function quickValueOf(boundsAt: (x: number) => Extent, rough: RealFunction): RealFunction {
    return (x) => {
        const { low, high } = boundsAt(x);
        if (Number.isNaN(low)) return NaN;
        const isNarrow = high - low < NARROW * Math.min(Math.abs(low), Math.abs(high));
        return isNarrow ? low + (high - low) / 2 : rough(x);
    };
}

/** Kurve eines exakten Terms; außerhalb der Bedingungen, die die Eingabe stellt, hat sie keine Werte. */
export function curveOf(term: Term, conditions: readonly Condition[]): Curve {
    if (new Domain(conditions).isEmpty) return NOWHERE;
    const isAllowed = preciseCheck(conditions);
    const preciseAt = preciseValueOf(term);
    const boundsAt = rememberingLast(boundsWithin(term, conditions));
    return {
        value: quickValueOf(boundsAt, estimate(term, conditions)),
        enclose: encloseTerm(term, conditions),
        enclosureCost: ENCLOSURE_STEP_COST * sizeOf(term),
        precise: {
            value: (x) => {
                const isInside = isAllowed(x);
                return isInside === true ? preciseAt(x) : isInside === null ? null : NaN;
            },
            cost: conditions.reduce(
                (cost, condition) => cost + costOf(condition.term),
                costOf(term),
            ),
            boundsAt,
        },
        blur: 0,
    };
}

function describe({ value, slope, curvature, exact }: PlotFunction): FunctionCurves {
    if (exact === null) {
        const curve = (f: RealFunction, blur: number): Curve => ({
            value: f,
            enclose: null,
            precise: null,
            blur,
        });
        return {
            value: curve(value, 0),
            slope: curve(slope, SLOPE_BLUR),
            curvature: curve(curvature, CURVATURE_BLUR),
        };
    }
    const { term, first, second, conditions } = exact;
    return {
        value: curveOf(term, conditions),
        slope: curveOf(first, conditions),
        curvature: curveOf(second, conditions),
    };
}

const known = new WeakMap<PlotFunction, FunctionCurves>();

export function curvesOf(plot: PlotFunction): FunctionCurves {
    const found = known.get(plot);
    if (found !== undefined) return found;
    const curves = describe(plot);
    known.set(plot, curves);
    return curves;
}

/** Merkt sich je Kurve nur das letzte Ergebnis; `key` beschreibt die übrigen Angaben. */
function rememberLast<T>(): (curve: Curve, key: string, compute: () => T) => T {
    const last = new WeakMap<Curve, { readonly key: string; readonly result: T }>();
    return (curve, key, compute) => {
        const found = last.get(curve);
        if (found?.key === key) return found.result;
        const result = compute();
        last.set(curve, { key, result });
        return result;
    };
}

const surveys = rememberLast<Survey>();

/** Überblick über die Werte im Intervall; Prüfung und erster Ausschnitt brauchen denselben. */
export const surveyOf = (curve: Curve, from: number, to: number): Survey =>
    surveys(curve, `${from} ${to}`, () => surveyCurve(curve, from, to));
