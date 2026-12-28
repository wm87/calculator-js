import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { gatherHighPowers, opposite } from '../../../src/core/calculus/high-powers.ts';
import { ALONE, IN_FORMULA, ROUNDED } from '../../../src/core/calculus/number-powers.ts';
import { toExtendedFunction, toFunction } from '../../../src/core/calculus/numeric.ts';
import { valueAt } from '../../../src/core/calculus/precise.ts';
import { reportIntegral, reportTangent } from '../../../src/core/calculus/reports.ts';
import { formatTerm, toText } from '../../../src/core/calculus/notation.ts';
import { magnitudeOf, toScaledFunction } from '../../../src/core/calculus/scaled.ts';
import { negate, type Term } from '../../../src/core/calculus/term.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { constant, term, written } from './arbitrary.ts';

/** Zufallsterme mit hohen Potenzen, wie sie bei Zinsen, Zerfall und Wahrscheinlichkeiten vorkommen */
const small = fc.integer({ min: 1, max: 99 });
const divisor = fc.integer({ min: 2, max: 999 });
const exponent = fc.oneof(
    fc.integer({ min: 2, max: 400 }).map(String),
    fc.integer({ min: 2, max: 400 }).map((n) => `(-${n})`),
    fc
        .tuple(fc.integer({ min: 41, max: 700 }), fc.constantFrom(2, 3, 7, 11))
        .map(([n, d]) => `(${n}/${d})`),
    fc
        .tuple(
            fc.integer({ min: 2, max: 400 }),
            fc.constantFrom('333333', '142857', '24', '2425', '01', '000001', '5'),
        )
        .map(([n, digits]) => `${n}.${digits}`),
);
const factor = fc.oneof(
    { weight: 4, arbitrary: fc.tuple(divisor, exponent).map(([d, n]) => `(1+x/${d})^${n}`) },
    fc.tuple(small, divisor, exponent).map(([a, d, n]) => `(${a}-x/${d})^${n}`),
    fc.tuple(small, exponent).map(([a, n]) => `(x+${a})^${n}`),
    fc.tuple(small, fc.integer({ min: 2, max: 900 })).map(([a, n]) => `1.0${a}^${n}`),
    fc.integer({ min: 2, max: 60 }).map((n) => `10^${n}`),
    fc.constantFrom('√3', '2^0.333333', '2^(1/2521)', '1.0007^365', '1.0001^20000'),
    fc.constantFrom('x', 'e^(-x)', 'sin(x)', '3'),
);
const productSource = fc
    .array(factor, { minLength: 1, maxLength: 4 })
    .map((parts) => parts.join('·'));
const powerSource = fc.oneof(
    productSource,
    fc.tuple(productSource, productSource).map(([a, b]) => `${a}+${b}`),
    fc.tuple(productSource, productSource).map(([a, b]) => `√(${a}+${b})`),
    fc.tuple(productSource, productSource).map(([a, b]) => `x-√(${a}-${b})`),
    fc.tuple(productSource, productSource, productSource).map(([a, b, c]) => `${a}/(${b}-${c})`),
);

function read(source: string): Term | null {
    try {
        return term(source);
    } catch (error) {
        // Zahlen mit mehr als 9600 Ziffern lehnt schon der Kern ab.
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/** Ob beide Werte bekannt und verschieden sind */
function isDifferent(a: number | null, b: number | null, tolerance: number): boolean {
    if (a === null || b === null || Object.is(a, b) || a === b) return false;
    return !(Math.abs(a - b) <= tolerance * Math.abs(a));
}

const PLACES = [0.75, 2.5, -1.25];

function expectSameValues(a: Term, b: Term): void {
    const wrong = PLACES.filter((x) => isDifferent(valueAt(a, x), valueAt(b, x), 1e-12));
    expect(wrong).toEqual([]);
}

describe('Umstellen hoher Potenzen', () => {
    it('ändert den Wert nicht', async () => {
        await fc.assert(
            fc.property(powerSource, (source) => {
                const original = read(source);
                if (original === null) return;
                expectSameValues(original, gatherHighPowers(original));
            }),
            { numRuns: 150 },
        );
    });

    it('schreibt eine Formel, die eingelesen denselben Wert hat', async () => {
        await fc.assert(
            fc.property(powerSource, (source) => {
                const original = read(source);
                const back = original === null ? null : read(written(source));
                if (original !== null && back !== null) expectSameValues(original, back);
            }),
            { numRuns: 150 },
        );
    });

    it('schreibt eine Formel immer gleich, gleich was vorher geschrieben wurde', async () => {
        const afresh = (source: string): string =>
            withBudget(
                1e9,
                () => written(source),
                () => 'zu umfangreich',
            );
        const plain = fc.constantFrom(
            'π·(x²+x+π)',
            '√π·√(x²+π)',
            '1/(x²+π)^4',
            'e^x·(x²+e)^3',
            '2·√(x+1)',
        );
        await fc.assert(
            fc.property(plain, powerSource, (source, other) => {
                const before = afresh(source);
                if (read(other) !== null) afresh(`π·(${other})`);
                expect(afresh(source)).toBe(before);
            }),
            { numRuns: 100 },
        );
    });

    it('verwechselt dabei die Maße nicht, nach denen ein Term geschrieben wird', () => {
        const standards = [ALONE, IN_FORMULA, ROUNDED];
        const inOneBudget = <T>(compute: () => T): T | null => withBudget(1e9, compute, () => null);
        for (const source of ['100·1.04^18', '(x-0.0000002718281828459045)^2·1.7^30']) {
            const own = term(source);
            const keys = standards.map((standard) =>
                inOneBudget(() => gatherHighPowers(own, standard).key),
            );
            expect(new Set(keys).size).toBeGreaterThan(1);
            for (const order of [standards, standards.toReversed()]) {
                const together = inOneBudget(() =>
                    order.map((standard) => [standard, gatherHighPowers(own, standard).key]),
                );
                expect(together).toEqual(order.map((one) => [one, keys[standards.indexOf(one)]]));
            }
        }
    });

    it('verändert dabei keine Faktoren, die auch in anderen Termen stehen', () => {
        written('√(1.01^14·(1+x/100)^117+x)');
        expect(written('√3·√x')).toBe('√(3·x)');
    });

    it('dreht das Vorzeichen, ohne Zahlen wieder auszumultiplizieren', () => {
        const sources = [
            '(1+x/365)^365',
            '-7·(1+x/365)^365',
            '√((1+x/20)^365+2)',
            '3',
            'x-3',
            '-x',
        ];
        for (const source of sources) {
            const original = gatherHighPowers(term(source));
            const turned = opposite(original);
            expectSameValues(negate(term(source)), turned);
            expect(formatTerm(opposite(turned))).toBe(formatTerm(original));
            expect(gatherHighPowers(turned)).toBe(turned);
        }
    });

    // Jede dieser Formeln verlor einmal einen Zahlenfaktor.
    it.each([
        ['√(1.01^14·(1+x/100)^117+x²)', 0.75, 1.82148596679],
        ['√(1.05^18·(1+x/100)^261+1)', 0.75, 4.2330055],
        ['x·√(9^35·(1+x/10)^224+1)', 0.75, 1.236e20],
        ['1/√(4·10^57·(1+x²/52)^316+2)', 0.75, 2.89e-30],
    ])('schreibt %s mit allen Faktoren', (source, x, expected) => {
        const value = valueAt(term(written(source)), x) ?? NaN;
        expect(Math.abs(value / expected - 1)).toBeLessThan(5e-3);
    });

    it.each([
        // Die Konstante der Klammer geht vor, auch wenn die Zahl davor dann länger ist.
        ['10^30·(1+x/256)^365', '10^30·(x/256 + 1)^365'],
        ['1.23456789·(1+x/100)^365', '(123456789·(x/100 + 1)^365)/100000000'],
        ['3^50·(1+x/27)^400', '3^50·(x/27 + 1)^400'],
        ['1.05^10·(1+x/100)^365', '(21/20)^10·(x/100 + 1)^365'],
        ['(5+x/12)^90', '(x/12 + 5)^90'],
        ['(0.97+x/100)^300', '(x/100 + 97/100)^300'],
        ['1000·(5+x/12)^20', '1000·(x/12 + 5)^20'],
        // Exponenten müssen keine einfachen Brüche sein.
        ['(1+x/365)^365.24', '(x/365 + 1)^(9131/25)'],
        ['(1+x/365)^365.2425', '(x/365 + 1)^(146097/400)'],
        ['(1+x/12)^(392/11)', '(x/12 + 1)^(392/11)'],
        ['(1+x/12)^(250/11)', '(x/12 + 1)^(250/11)'],
        ['2^0.333333·(1+x/12)^40', '2^(333333/1000000)·(x/12 + 1)^40'],
        ['x·2^(1/2521)·7^300', '2^(1/2521)·7^300·x'],
        // Mehrere Potenzen nebeneinander und Primfaktoren über 10 000
        ['x·(5/6)^2471·(20/21)^7281', '(20/21)^7281·(5/6)^2471·x'],
        ['x·1.01^1000·1.02^900', '(5151/5000)^900·(101/100)^100·x'],
        ['x·1.0007^365', '(10007/10000)^365·x'],
        ['x·(1+0.02/365)^365', '(18251/18250)^365·x'],
        ['x·1.0001^2000·1.0001^2000·1.0001^9999', '(10001/10000)^13999·x'],
        ['x·√(1+x/365)^7517', 'x·(x/365 + 1)^(7517/2)'],
        ['x·(-1)^3·1.0001^20000', '−(10001/10000)^20000·x'],
    ])('schreibt %s als %s', (source, expected) => {
        expect(written(source)).toBe(expected);
    });

    it.each([
        '(1.0000000000001x+1.0000000000001)^36500',
        '(1.0000000000000000001x+1.0000000000000000001)^1000000',
        '(x/1000003^4+1/1000003^4)^(10^9)',
        '(1.05126749646745x+1.05126749646745)^3650',
    ])('stellt %s mit wenig Aufwand um', (source) => {
        const start = spentSteps();
        expect(written(source).length).toBeLessThan(200);
        expect(spentSteps() - start).toBeLessThan(20_000);
    });
});

describe('Gleitkommazahlen mit eigenem Exponenten', () => {
    it('stimmen mit der genauen Rechnung überein', async () => {
        await fc.assert(
            // Differenzen fast gleicher Summanden verlieren auch hier Ziffern.
            fc.property(productSource, (source) => {
                const parsed = read(source);
                if (parsed === null) return;
                const evaluate = toScaledFunction(parsed);
                const wrong = PLACES.filter((x) => {
                    const expected = valueAt(parsed, x);
                    // Die Ziffern der allerkleinsten Zahlen sind auch gerundet nicht vollständig.
                    const isTiny = expected !== null && Math.abs(expected) < 1e-300;
                    return !isTiny && isDifferent(expected, evaluate(x), 1e-9);
                });
                expect(wrong).toEqual([]);
            }),
            { numRuns: 300 },
        );
    });

    it.each([
        ['ln(e^(-x^2)+e^(-2x^2))', 100, -10000],
        ['(x+1)^200·(x+2)^200/((x+3)^150·(x+4)^150)', 10, 1.2708024499112964e85],
        ['1/(1+e^(x^9))', 100, 0],
        ['√(|x|-x)', 0.3, 0],
        ['√(1-|x|-|1-|x||)', 0.3, 0],
        ['1/(1+√(|x|-x))', 0.3, 1],
        ['ln(e^(-24.5x)·x^19)', 30, -670.3772497484191],
        ['(x^400-1)^(1/3)/x^133', 1e5, 46.415888336127786],
        ['e^(2000x)·ln(x)/e^(2000x)', 2, Math.LN2],
        ['erfi(x)/e^(x²)', 1000.123, 5.641204787714461e-4],
        ['Ei(x)/e^x', 5000, 2.0004001600960766e-4],
        ['Ei(x)/e^x', -5000, -1.9996001599040768e-4],
        ['sinh(x)/cosh(x)', -900, -1],
        ['(1+x/50)^(177/2)·10^(-318)', 1, 5.769195e-318],
        ['2^x/3^x·1.5^x', 3000, 1],
        ['x^x/x^(x-2)', 1000, 1e6],
        ['|x^300|/x^299', -50, -50],
        ['(-x)^301/x^300', 50, -50],
        ['tanh(e^x)', 900, 1],
    ])('%s bei %d', (source, x, expected) => {
        for (const value of [toFunction(term(source))(x), toExtendedFunction(term(source))(x)]) {
            if (expected === 0) expect(Math.abs(value)).toBe(0);
            else expect(Math.abs(value / expected - 1)).toBeLessThan(1e-9);
        }
    });

    it('verwechselt Lücken, Überlauf und Unbekanntes nicht', () => {
        const evaluate = (source: string, x: number): number | null =>
            toScaledFunction(term(source))(x);
        // Eine Lücke bleibt eine, auch neben riesigen Summanden.
        expect(evaluate('ln(x)+e^(2000x²)', -1)).toBeNaN();
        expect(evaluate('√x·e^(2000x²)', -1)).toBeNaN();
        expect(evaluate('1/x+e^(2000)', 0)).toBeNaN();
        expect(evaluate('e^x-e^(3x)', 1000)).toBe(-Infinity);
        expect(evaluate('e^(e^x)', 100)).toBe(Infinity);
        expect(evaluate('1/e^(e^x)', 100)).toBe(0);
        expect(evaluate('x^x', -2)).toBeNaN();
        expect(evaluate('sin(e^x)', 800)).toBeNull();
        expect(evaluate('cosh(x)²-sinh(x)²', 830)).toBeNull();
    });

    it('kennen die Größe von Zahlen weit außerhalb', () => {
        expect(magnitudeOf(constant('7^3000'))).toBeCloseTo(3000 * Math.log2(7), 8);
        expect(magnitudeOf(constant('1/10^5000'))).toBeCloseTo(-5000 * Math.log2(10), 8);
        expect(magnitudeOf(constant('1.0001^50000'))).toBeCloseTo(50000 * Math.log2(1.0001), 8);
    });
});

describe('Integrale und Tangenten mit hohen Potenzen', () => {
    const valueOfIntegral = (source: string, from: string, to: string): string =>
        toText(reportIntegral(source, from, to, null).result).split(' ≈ ')[1] ?? '';

    // Sollwerte aus einer unabhängigen Simpson- oder Decimal-Rechnung
    it.each([
        ['(1+x/12)^40.333333', '0', '1', '7.64774026278'],
        ['x·2^0.333333·(1+x/12)^40', '0', '1', '6.88389176411'],
        ['x·3^1.0000001·(1+x/12)^40', '0', '1', '16.3912511299'],
        ['√(x+|x|)', '-1', '2', '2.66666666667'],
        ['√(|x|-x)', '-1', '2', '0.942809041582'],
        ['1/(e^x+e^(-x)+sin(x))', '-1000', '1000', '1.62998457232'],
        ['cos(x)/√(1+e^x)', '0', '2000', '0.249428724279'],
        ['√x/(1+e^(x-5))', '0', '2000', '7.83797605729'],
        ['1/(1+e^(x^2))', '-100', '100', '1.07215492994'],
        ['1/(1+e^(x^9))', '0', '∞', '0.4968785429'],
        ['10^30·(1+x/256)^365·e^(-x²)', '0', '1', '1.47452922878·10^30'],
        ['√x·(1+x/365)^(-7523/2)', '0', '∞', '0.0268015036408'],
        ['e^(-x)·(1+x/5000)^(5211/2)', '0', '∞', '2.08717179229'],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        expect(valueOfIntegral(source, from, to)).toContain(expected);
    });

    it.each([
        ['(1+x/365)^3650-3', '2', 'y ≈ 4568841102.46·x − 8678294623.09'],
        ['√((1+x/365)^3650+2)', '1', 'y ≈ 734.962207265·x − 587.553479076'],
        ['(1+x/365)^1400', '2', 'y = (280·(367/365)^1399·x)/73 − (2433·(367/365)^1399)/365'],
        ['x²', '3', 'y = 6·x − 9'],
    ])('schreibt die Tangente an %s bei %s kurz', (source, x0, expected) => {
        const { result, facts } = reportTangent(source, x0, null);
        expect(toText(result)).toBe(expected);
        for (const { content } of facts) expect(toText(content).length).toBeLessThan(200);
    });
});
