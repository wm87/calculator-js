import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps } from '../../../src/core/budget.ts';
import { integrateBetween, type DefiniteResult } from '../../../src/core/calculus/definite.ts';
import { derivativeOf } from '../../../src/core/calculus/differentiate.ts';
import { boundsOver, encloseIntegral } from '../../../src/core/calculus/enclosure.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { fraction, integer, type Term } from '../../../src/core/calculus/term.ts';
import { bound, constant, term } from './arbitrary.ts';
import { encloses, evaluate, knownTerm, place, read } from './known.ts';
import {
    big,
    fixedPower,
    fractionOf,
    fromDouble,
    minus,
    openPower,
    ratio,
    times,
    type Estimate,
} from './oracle.ts';

const FUNCTIONS = ['sin', 'cos', 'tan', 'arctan', 'arcsin', 'exp', 'ln', 'cosh', 'tanh', '√'];

describe('boundsOver', () => {
    it('enthält jeden Wert', async () => {
        const share = fc.double({ min: 0, max: 1, noNaN: true });
        await fc.assert(
            fc.property(
                knownTerm([...FUNCTIONS, 'abs', 'arccos', 'sinh'], 3),
                place,
                share,
                share,
                ({ source }, low, size, at) => {
                    const f = read(source);
                    const range = f === null ? null : boundsOver(f, { low, high: low + size });
                    if (f === null || range === null) return;
                    for (const x of [low, Math.min(low + size, low + at * size), low + size]) {
                        const value = evaluate(f, fromDouble(x));
                        if (value == null) continue;
                        expect(encloses(range, value), `${source} bei ${x}`).toBe(true);
                    }
                },
            ),
            { numRuns: 200 },
        );
    });

    // tanh steigt und bleibt zwischen −1 und 1; tanh 20 weicht um 2/(e⁴⁰ + 1) ≈ 8,5·10⁻¹⁸ von 1 ab.
    it.each([
        ['tanh(x)', 1, 3, Math.tanh(1), Math.tanh(3)],
        ['tanh(x)', -1000, 1000, -1, 1],
        ['1-tanh(x)', 20, 21, 0, 1e-15],
        ['1-tanh(x)', 100, 1000, 0, 1e-15],
        ['1+tanh(x)', -1e300, -400, 0, 1e-15],
    ])('kennt %s auf [%d; %d]', (source, low, high, least, most) => {
        const range = boundsOver(term(source), { low, high });
        expect(range?.low).toBeCloseTo(least, 14);
        expect(range?.high).toBeCloseTo(most, 14);
    });

    it.each([
        ['tanh(x)', '-1', '30', Math.log(Math.cosh(30) / Math.cosh(1))],
        ['tanh(100(x-3))·x', '0', '10', 41],
    ])('schließt ∫ %s von %s bis %s eng ein', (source, from, to, expected) => {
        const result = encloseIntegral(term(source), constant(from), constant(to));
        if (result.type !== 'enclosed') throw new Error(result.type);
        const { low, high } = result.range;
        expect(high - low).toBeLessThan(1e-11 * expected);
        expect((0.5 * (low + high)) / expected).toBeCloseTo(1, 3);
    });
});

/** Ob f sicher überall im Intervall erklärt und damit als Verkettung stetiger Funktionen stetig ist */
function isContinuous(f: Term, from: number, to: number): boolean {
    const step = (to - from) / 64;
    return Array.from({ length: 64 }, (_, k) => from + k * step).every(
        (low) => boundsOver(f, { low, high: low + step }) !== null,
    );
}

describe('encloseIntegral', () => {
    // Der Exponent ist keine Gleitkommazahl, und sein Rundungsfehler wächst mit r·ln x.
    it.each([
        [100, 3, 1, 100],
        [200, 3, 1, 10],
        [200, 3, 10, 20],
        [299, 5, 1, 100],
        [1000, 3, 1, 2],
        [55, 3, 1, 1000],
        [10, 3, 1, 5],
        [-7, 3, 1, 50],
        [200_000_001, 200_000_000, 1, 9],
    ])('enthält ∫ x^(%d/%d) von %d bis %d', (n, d, from, to) => {
        const result = encloseIntegral(term(`x^(${n}/${d})`), integer(from), integer(to));
        if (result.type !== 'enclosed') throw new Error(result.type);
        const power = (x: number): Estimate =>
            fixedPower(fractionOf(x), BigInt(n + d), BigInt(d)) ?? fractionOf(0);
        const exact = times(minus(power(to), power(from)), fractionOf(d, n + d));
        expect(encloses(result.range, exact)).toBe(true);
        const { low, high } = result.range;
        expect(high - low).toBeLessThan(1e-12 * high);
    });

    // (x + 365)^365 und 365^365 liegen beide außerhalb der Gleitkommazahlen, ihr Quotient nicht.
    it.each([
        [365, 365, 0, 1],
        [365, 365, -2, 3],
        [365, -365, 0, 5],
        [100, 200, 0, 1],
        [5000, 5000, 0, 1],
    ])('enthält ∫ (1 + x/%d)^(%d) von %d bis %d', (k, n, from, to) => {
        const result = encloseIntegral(term(`(1+x/${k})^(${n})`), integer(from), integer(to));
        if (result.type !== 'enclosed') throw new Error(result.type);
        const power = (x: number): Estimate =>
            fixedPower(fractionOf(k + x, k), BigInt(n + 1), 1n) ?? fractionOf(0);
        const exact = times(minus(power(to), power(from)), fractionOf(k, n + 1));
        expect(encloses(result.range, exact)).toBe(true);
        const { low, high } = result.range;
        expect(high - low).toBeLessThan(1e-11 * high);
    });

    it.each([
        ['√2', 0, 1],
        ['π', 0, 3],
        ['erf(1)', 0, 2],
        ['π', 1, 5],
        ['-√2', 1, 3],
    ])('enthält ∫ x^(%s) von %d bis %d', (source, from, to) => {
        const result = encloseIntegral(term(`x^(${source})`), integer(from), integer(to));
        if (result.type !== 'enclosed') throw new Error(result.type);
        const exponent = evaluate(constant(`${source}+1`));
        const power = (x: number): Estimate | null =>
            x === 0 || exponent == null ? fractionOf(0) : openPower(fractionOf(x), exponent);
        const [start, end] = [power(from), power(to)];
        if (start === null || end === null || exponent == null) throw new Error(source);
        const exact = ratio(minus(end, start), exponent);
        expect(exact !== null && encloses(result.range, exact)).toBe(true);
        const { low, high } = result.range;
        expect(high - low).toBeLessThan(1e-11 * high);
    });

    it('kennt 0^π = 0 auch unter dem Integral', () => {
        const nothing = encloseIntegral(term('(|x|-x)^π'), integer(0), integer(1));
        expect(nothing).toMatchObject({ type: 'enclosed', range: { low: 0 } });
        const pole = encloseIntegral(term('x^(-π)'), integer(-1), integer(0));
        expect(pole).toEqual({ type: 'undefined', from: -1, to: 0 });
    });

    it('enthält F(b) − F(a) für die Ableitung einer beliebigen Funktion', async () => {
        const eighths = fc.integer({ min: -20, max: 20 });
        const length = fc.integer({ min: 1, max: 12 });
        await fc.assert(
            fc.property(knownTerm(FUNCTIONS, 2), eighths, length, ({ source }, from, size) => {
                const antiderivative = read(source);
                if (antiderivative === null || antiderivative.isConstant) return;
                const integrand = derivativeOf(antiderivative);
                const [a, b] = [fraction(from, 8), fraction(from + size, 8)];
                const result = encloseIntegral(integrand, a, b);
                if (result.type === 'undefined') {
                    // Die genannte Stelle selbst muss außerhalb des Definitionsbereichs liegen.
                    const value = evaluate(integrand, fromDouble(result.from));
                    if (value !== undefined) expect(value, source).toBeNull();
                }
                if (result.type !== 'enclosed') return;
                const [start, end] = [from, from + size].map((x) =>
                    evaluate(antiderivative, big(x, 8)),
                );
                // F kann enger erklärt sein als seine Ableitung und dort springen, etwa arctan(1/x).
                if (start == null || end == null) return;
                if (!isContinuous(antiderivative, from / 8, (from + size) / 8)) return;
                expect(encloses(result.range, minus(end, start)), source).toBe(true);
            }),
            { numRuns: 80 },
        );
    });

    it('nennt als Beispiel eine Stelle, an der f wirklich nicht erklärt ist', () => {
        const result = encloseIntegral(term('x+√(4-x)'), integer(0), integer(6));
        expect(result.type === 'undefined' ? result.from : NaN).toBeGreaterThan(4);
    });

    it.each(['x^200!', 'x^(2^53+1)', '1/(1+x^(10^400))', '(π-x)·x^(10^400)'])(
        'gibt bei %s auf, statt mit einem gerundeten Exponenten zu rechnen',
        (source) => {
            expect(encloseIntegral(term(source), integer(-1), integer(0)).type).toBe('failed');
        },
    );
});

function integrate(source: string, from: string, to: string): DefiniteResult {
    const integrand = term(source);
    const found = findAntiderivative(integrand);
    const antiderivative = found.type === 'found' ? found.antiderivative.term : null;
    return integrateBetween(integrand, bound(from), bound(to), antiderivative);
}

function valueOf(source: string, from: string, to: string) {
    const result = integrate(source, from, to);
    if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
    return result;
}

describe('Integrale, die an der Einschließung hängen', () => {
    it.each([
        ['x^(2^53+1)', '-1', '0', '−1/9007199254740994'],
        // Halbkreise weit weg von null: Der Radikand rundet am Rand auf etwas unter null.
        ['√(5-(x-1000)²)', '1000-√5', '1000+√5', '(5·π)/2'],
        ['√(5-(x-900)²)', '900', '900+√5', '(5·π)/4'],
        ['(5-(x-1000)²)^(3/2)', '1000-√5', '1000+√5', '(75·π)/8'],
    ])('∫ %s von %s bis %s ist %s', (source, from, to, expected) => {
        const { exact } = valueOf(source, from, to);
        expect(exact === null ? null : formatTerm(exact)).toBe(expected);
    });

    it.each([
        ['S(x)', '0', '10^160', 5e159],
        ['C(x)', '0', '10^160', 5e159],
        ['1/(x·Ei(1/10)+e^x)', '0', '1', 1.10817342466634],
        ['x^(100/3)', '1', '100', 1.3519190777512948e67],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        expect(valueOf(source, from, to).value / expected).toBeCloseTo(1, 11);
    });

    it('zählt Flächen auch zwischen zwei Nullstellen vor einem Knick', () => {
        expect(valueOf('x·|x-3|-2', '0', '3').area?.value).toBeCloseTo(11 / 6, 12);
    });

    it('macht aus dem Integral eines Betrags nichts Negatives', () => {
        const result = integrate('|x²-200000000x+9999999999999999|', '99999999', '100000001');
        const enclosure = 'enclosure' in result ? result.enclosure : null;
        expect(enclosure?.low).toBeGreaterThanOrEqual(0);
        expect(enclosure?.high).toBeGreaterThan(4 / 3);
    });

    it('friert auch bei riesigen Exponenten nicht ein', () => {
        const before = spentSteps();
        const { exact, value } = valueOf('x^200!', '0', '1');
        expect(exact).not.toBeNull();
        expect(value).toBe(0);
        expect(integrate('(π-x)·x^(10^400)', '0', '1').type).not.toBe('undefined');
        expect(spentSteps() - before).toBeLessThan(2_000_000);
    });

    it('nennt den Abschnitt ohne Werte', () => {
        const result = integrate('x+√(4-x)', '0', '6');
        expect(result.type === 'undefined' ? result.at : NaN).toBeGreaterThan(4);
    });
});
