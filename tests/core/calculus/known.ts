import * as fc from 'fast-check';
import { parseFunction, type ParsedFunction } from '../../../src/core/calculus/parse.ts';
import type { FunctionName, Term } from '../../../src/core/calculus/term.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import {
    add,
    apply,
    certainSignOf,
    EULER,
    exact,
    fixedPower,
    fractionOf,
    fromDouble,
    GAMMA,
    known,
    minus,
    NOTHING,
    openPower,
    PI,
    plus,
    signOf,
    subtract,
    times,
    toDouble,
    type Big,
    type Estimate,
    type Known,
} from './oracle.ts';

/** Verbindet die Terme des Rechners mit dem Orakel. */

const NAMES: Partial<Readonly<Record<FunctionName, string>>> = {
    acos: 'arccos',
    asin: 'arcsin',
    atan: 'arctan',
};

function combine(
    parts: readonly (Estimate | null)[],
    join: (a: Estimate, b: Estimate) => Estimate,
): Estimate | null {
    return parts.reduce((a, b) => (a === null || b === null ? null : join(a, b)));
}

/** u^v für ein festes v, das nicht als Bruch dasteht */
function constantPower(u: Estimate, v: Estimate): Estimate | null {
    const sign = certainSignOf(u);
    if (sign === 1) return openPower(u, v);
    if (sign === 0) return certainSignOf(v) === 1 ? u : null;
    // Eine negative Basis hat nur dann sicher keine Potenz, wenn v von jeder ganzen Zahl entfernt ist.
    const whole = fractionOf(Math.round(toDouble(v.value)));
    return certainSignOf(minus(v, whole)) === 0 ? fixedPower(u, whole.value.m, 1n) : null;
}

function valueOf(term: Term, x: Big): Estimate | null {
    const at = (part: Term): Estimate | null => valueOf(part, x);
    switch (term.type) {
        case 'number':
            return fractionOf(term.value.n, term.value.d);
        case 'constant':
            return { π: PI, e: EULER, γ: GAMMA }[term.name]();
        case 'variable':
            return exact(x);
        case 'sum':
            return combine(term.terms.map(at), plus);
        case 'product':
            return combine(term.factors.map(at), times);
        case 'power': {
            const { base, exponent } = term;
            const u = at(base);
            if (u === null) return null;
            if (exponent.type === 'number') {
                return fixedPower(u, exponent.value.n, exponent.value.d);
            }
            const v = at(exponent);
            if (v === null) return null;
            return exponent.isConstant ? constantPower(u, v) : openPower(u, v);
        }
        case 'function': {
            const u = at(term.argument);
            return u === null ? null : apply(NAMES[term.name] ?? term.name, u);
        }
    }
}

/** Liest die Funktion ein; `null`, wenn schon das scheitert wie bei ln(−2). */
export function readFunction(source: string): ParsedFunction | null {
    try {
        return parseFunction(source);
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

export const read = (source: string): Term | null => readFunction(source)?.term ?? null;

/** Rechnet, soweit das Orakel reicht; `undefined` bei zu großen Zahlen und nach einer Auslöschung. */
export function tryOracle<T>(compute: () => T): T | undefined {
    try {
        return compute();
    } catch (error) {
        if (error instanceof RangeError) return undefined;
        throw error;
    }
}

/** Wert eines Terms im Orakel: `null`, wo er nicht definiert ist, `undefined`, wo es ihn nicht kennt */
export const evaluate = (term: Term, x: Big = NOTHING): Estimate | null | undefined =>
    tryOracle(() => valueOf(term, x));

/** Vorzeichen im Orakel; `undefined`, wo auch seine Stellen nicht reichen */
export const signIn = (value: Estimate): -1 | 0 | 1 | undefined =>
    tryOracle(() => certainSignOf(value));

export const isAtMost = (a: Big, b: Big): boolean => signOf(subtract(a, b)) <= 0;

/** Ob der Wert zwischen den Schranken liegt, soweit er selbst bekannt ist */
export function encloses(
    { low, high }: { readonly low: number; readonly high: number },
    { value, errorTop }: Estimate,
): boolean {
    const slack: Big = errorTop === -Infinity ? NOTHING : { m: 1n, e: Math.ceil(errorTop) };
    return (
        (low === -Infinity || isAtMost(fromDouble(low), add(value, slack))) &&
        (high === Infinity || isAtMost(subtract(value, slack), fromDouble(high)))
    );
}

const integer = (min: number, max: number): fc.Arbitrary<Known> =>
    fc.integer({ min, max }).map((n) => known.number(n));
const ratio = fc
    .tuple(fc.integer({ min: -5, max: 5 }), fc.constantFrom(2, 3, 4, 7))
    .map(([n, d]) => known.number(n, d));
const root = fc.constantFrom(2, 3, 5).map((n) => known.call('√', known.number(n)));
const knownNumber: fc.Arbitrary<Known> = fc.oneof(
    integer(-4, 5),
    ratio,
    root,
    fc.constant(known.pi),
);

type Exponent = readonly [n: number, d: number];
const EXPONENTS: readonly Exponent[] = [
    [2, 1],
    [3, 1],
    [-1, 1],
    [-2, 1],
    [1, 2],
    [3, 2],
    [-1, 2],
    [1, 3],
    [-4, 3],
    [11, 1],
    [100, 3],
    // Fast ganze und winzige Exponenten löschen in r − k Stellen aus.
    [200_000_001, 200_000_000],
    [1, 200_000],
];

/** Terme mit bekanntem Wert, gebaut aus den genannten Funktionen */
export function knownTerm(names: readonly string[], depth: number): fc.Arbitrary<Known> {
    const linear = fc
        .tuple(knownNumber, knownNumber)
        .map(([a, b]) => known.sum(known.product(a, known.x), b));
    const leaf = fc.oneof(
        { weight: 3, arbitrary: fc.constant<Known>(known.x) },
        { weight: 2, arbitrary: linear },
        { weight: 1, arbitrary: knownNumber },
    );
    if (depth === 0) return leaf;
    const inner = knownTerm(names, depth - 1);
    const pair = fc.tuple(inner, inner);
    return fc.oneof(
        leaf,
        pair.map(([f, g]) => known.sum(f, g)),
        pair.map(([f, g]) => known.difference(f, g)),
        pair.map(([f, g]) => known.product(f, g)),
        pair.map(([f, g]) => known.quotient(f, g)),
        fc.tuple(inner, fc.constantFrom(...EXPONENTS)).map(([f, [n, d]]) => known.power(f, n, d)),
        fc.tuple(inner, fc.constantFrom(...names)).map(([f, name]) => known.call(name, f)),
    );
}

/** Stellen von gewöhnlicher Größe, auffällig oft ganz oder halb */
export const place: fc.Arbitrary<number> = fc.oneof(
    fc.constantFrom(0, 1, -1, 2, -2, 3, 0.5, -0.5),
    fc.double({ min: -4, max: 4, noNaN: true }).filter((x) => x === 0 || Math.abs(x) > 1e-6),
    fc.constantFrom(1e-5, -1e-5, 40, -300, 1e5),
);
