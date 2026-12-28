import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    conditionsOf,
    newConditions,
    normalizeConditions,
    writeConditions,
} from '../../../src/core/calculus/conditions.ts';
import { derivativeOf } from '../../../src/core/calculus/differentiate.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { parseFunction, type Condition } from '../../../src/core/calculus/parse.ts';
import { evaluate, knownTerm, place, readFunction, signIn, tryOracle } from './known.ts';
import { fractionOf, fromDouble, magnitude, minus, toDouble, type Big } from './oracle.ts';

const written = (conditions: readonly Condition[]): string | null => {
    const notation = writeConditions(conditions);
    return notation === null ? null : toText(notation);
};
const domain = (source: string): string | null => written(parseFunction(source).conditions);
/** Was die Ableitung über f hinaus verlangt */
const added = (source: string): string | null => {
    const { term, conditions } = parseFunction(source);
    return written(newConditions(conditionsOf(derivativeOf(term)), conditions));
};

/** Ob die Bedingung an der Stelle gilt; `null`, wo auch das Orakel zu knapp rechnet */
function holds({ kind, term }: Condition, x: Big): boolean | null {
    const value = evaluate(term, x);
    if (value == null) return value === null ? false : null;
    const sign = signIn(kind === 'unit' ? minus(fractionOf(1), magnitude(value)) : value);
    if (sign === undefined) return null;
    if (sign === 0) return kind === 'unit' || kind === 'nonnegative';
    return kind === 'nonzero' || sign === 1;
}

describe('Schreibweise des Definitionsbereichs', () => {
    it.each([
        ['ln(2x)', 'x > 0'],
        ['ln(-2x-4)', 'x < −2'],
        ['ln(x²)', 'x ≠ 0'],
        ['√(x³)', 'x ≥ 0'],
        ['1/√(x³)', 'x > 0'],
        ['√(1/x³)', 'x > 0'],
        ['ln(x·e^x)', 'x > 0'],
        ['ln(-3x·e^x)', 'x < 0'],
        ['ln(3x²-6)', '|x| > √(2)'],
        ['1/(2x²-2)', 'x ≠ −1, x ≠ 1'],
        ['1/(x²-10^14)', 'x ≠ −10000000, x ≠ 10000000'],
        ['1/(x³+√2·x-1)', 'x^3 + √(2)·x − 1 ≠ 0'],
        ['(2x)^π·ln(x)', 'x > 0'],
        ['ln(-e^x)', '−e^x > 0'],
        ['ln(x^(√2-2))', 'x > 0'],
        // Eine Potenz mit x im Exponenten ist positiv, wo immer sie einen Wert hat.
        ['ln(x^x)', 'x > 0'],
        ['1/x^x', 'x > 0'],
        ['√((x-1)^x)', 'x > 1'],
        ['√(x^(√2-2))', 'x > 0'],
        // Fehlt genau der Rand, ist die Ungleichung streng.
        ['√x/x', 'x > 0'],
        ['√x·ln(x²)', 'x > 0'],
        ['x^π·sin(1/x)', 'x > 0'],
        ['√(-x)/x', 'x < 0'],
        ['√(x-1)/(x-1)', 'x > 1'],
        ['√(x²-1)/((x-1)·(x+1))', '|x| > 1'],
        ['√(-sin(x))/sin(x)', '−sin(x) > 0'],
        ['√(x²-2√2·x+1)/(x²-2√2·x+1)', 'x^2 − 2·√(2)·x + 1 > 0'],
        ['√(x²-1)/(x-1)', '|x| ≥ 1, x ≠ 1'],
        ['√x/(x-1)', 'x ≥ 0, x ≠ 1'],
        ['1/tan(x)', 'cos(x) ≠ 0, sin(x) ≠ 0'],
        ['1/ln(x)', 'x > 0, x ≠ 1'],
        ['1/sinh(2x-4)', 'x ≠ 2'],
        ['x/(x³-x)+1/(x²-1)', 'x ≠ −1, x ≠ 0, x ≠ 1'],
    ])('%s: %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
    });

    it.each([
        ['x^π', 'x ≥ 0'],
        ['x^√2', 'x ≥ 0'],
        ['x^(-π)', 'x > 0'],
        ['x^(√2-2)', 'x > 0'],
        ['x^x', 'x > 0'],
        ['x^(x²+1)', 'x > 0'],
    ])('%s verlangt %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
        expect(written(conditionsOf(parseFunction(source).term))).toBe(expected);
    });

    it.each([
        ['arccos(e^x)', 'x ≤ 0'],
        ['arcsin(2^(-x))', 'x ≥ 0'],
        ['arcsin((1/2)^x)', 'x ≥ 0'],
        ['arcsin(x²+x+1)', 'x^2 + x + 1 ≤ 1'],
        ['arcsin(x³)', '−1 ≤ x^3 ≤ 1'],
        ['arcsin(sin(x))', null],
        ['arccos(tanh(x))', null],
        ['arcsin(Ei(2)^x)', 'x ≤ 0'],
        ['arcsin(erf(1)^x)', 'x ≥ 0'],
    ])('%s verlangt für den Arkusfunktionswert %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
    });

    // Ob ein Faktor negativ ist, weiß bei Integralfunktionen und Unterlauf keine Gleitkommazahl.
    it.each([
        ['√(erf(-1)·x)', 'x ≤ 0'],
        ['√(Ei(-1)·x)', 'x ≤ 0'],
        ['ln(erf(-1)·x)', 'x < 0'],
        ['√(-e^(-1000)·x)', 'x ≤ 0'],
        ['ln(Ei(-1)·x+1)', 'x < −1/Ei(−1)'],
        ['√(x²·e^(-1000)-1)', '|x| ≥ e^500'],
        ['√(1-Si(1)·x²)', '|x| ≤ 1/√(Si(1))'],
        ['√(x²-200000000x+9999999999999999)', 'x^2 − 200000000·x + 9999999999999999 ≥ 0'],
        ['√(x²-2x+1-10^(-10))', '10000000000·x^2 − 20000000000·x + 9999999999 ≥ 0'],
        ['√(x²-2x+1-10^(-20))', '10^20·x^2 − 2·10^20·x + 99999999999999999999 ≥ 0'],
    ])('kennt bei %s das Vorzeichen: %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
    });

    // Der Faktor ist null oder sieht nur so aus; durch ihn zu teilen, ergäbe 0/0.
    it.each([
        ['√((ln(6)-ln(2)-ln(3))·x)', '(−ln(2) − ln(3) + ln(6))·x ≥ 0'],
        ['√((sin(1)·cos(1)-sin(2)/2)·x)', '(2·cos(1)·sin(1) − sin(2))·x ≥ 0'],
        ['1/((ln(6)-ln(2)-ln(3))·x+1)', '1 − (ln(2) + ln(3) − ln(6))·x ≠ 0'],
        ['ln(1-(ln(6)-ln(2)-ln(3))·x²)', '(ln(2) + ln(3) − ln(6))·x^2 + 1 > 0'],
        ['√((ln(7)-ln(2)-ln(3))·x)', 'x ≥ 0'],
        ['√((ln(5)-ln(2)-ln(3))·x)', 'x ≤ 0'],
    ])('teilt in %s nur durch Faktoren, die sicher nicht null sind: %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
    });

    it.each([
        ['√x+√(x+2)', 'x ≥ 0'],
        ['ln(x)+ln(x+1)', 'x > 0'],
        ['√(x-1)+√(x+2)+√(x+3)', 'x ≥ 1'],
        ['√(2-x)+√(5-x)', 'x ≤ 2'],
        ['√(1-x)+ln(x+3)', 'x ≤ 1, x > −3'],
        ['√(x-√2)+ln(x-7/5)', 'x ≥ √(2)'],
        ['√(x-1)+ln(x-1)', 'x > 1'],
        ['√(2x-2)+ln(3x-1)', 'x ≥ 1'],
    ])('nennt für %s nur die schärfste Grenze: %s', (source, expected) => {
        expect(domain(source)).toBe(expected);
    });

    it('beschreibt genau die Stellen, an denen die Funktion erklärt ist', async () => {
        const names = ['√', '√', 'ln', 'arcsin', 'arccos', 'tan', 'Ci', 'exp', 'abs', 'erf'];
        await fc.assert(
            fc.property(knownTerm(names, 2), fc.array(place, { maxLength: 6 }), (known, places) => {
                const f = readFunction(known.source);
                if (f === null) return;
                const conditions = normalizeConditions(f.conditions);
                for (const x of places.map(fromDouble)) {
                    const value = tryOracle(() => known.at(x));
                    const verdicts = conditions.map((condition) => holds(condition, x));
                    if (value === undefined || verdicts.includes(null)) continue;
                    expect(
                        verdicts.every((verdict) => verdict === true),
                        `${known.source} bei ${toDouble(x)}`,
                    ).toBe(value !== null);
                }
            }),
            { numRuns: 300 },
        );
    });
});

describe('Zusätzliche Bedingungen der Ableitung', () => {
    it.each([
        'atanh(x)',
        'ln((x-1)/(x+1))',
        'ln(x²)',
        'ln(-x)',
        'ln(2-x)',
        'ln(1-x²)',
        'ln(3x²-6)',
        '(2x)^π',
        '(x²)^x',
        '√(x³)',
        'x^π',
        '(1+1/x)^x',
        'cot(x)',
        'ln(sin(x))',
        'ln|sin(x)|',
        '√x/x',
        '√x·ln(x²)',
        '√(x-1)/(x-1)',
        '√(x+2)/(x+2)²',
        '√(x²-x)/(x³-x²)',
        '√(cos(x))·tan(x)',
        'arcsin(x)/(x²-1)',
        'arcsin(x/2)/(x²-4)',
    ])('%s: keine', (source) => {
        expect(added(source)).toBeNull();
    });

    it.each([
        ['√x', 'x > 0'],
        ['x^(π-3)', 'x > 0'],
        ['arcsin(x)', '|x| < 1'],
        ['arcsin(x)/(x-1)', '|x| < 1'],
        ['√(x²-x)/x', 'x^2 − x > 0'],
        ['√x/(x-1)', 'x > 0'],
        ['|x|', 'x ≠ 0'],
        ['√(x²-x)', 'x^2 − x > 0'],
        ['√x·|x²-3x+2|', 'x > 0, x ≠ 1, x ≠ 2'],
        ['ln(x)·|x²-x-2|', 'x ≠ 2'],
        // In der Ableitung steht arcsin(x − 1); |x − 1| ≤ 1 verlangt nicht mehr als |1 − x| ≤ 1.
        ['x·arcsin(1-x)', '2·x − x^2 > 0'],
    ])('%s: %s', (source, expected) => {
        expect(added(source)).toBe(expected);
    });
});
