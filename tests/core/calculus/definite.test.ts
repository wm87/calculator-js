import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { integrateBetween, type DefiniteResult } from '../../../src/core/calculus/definite.ts';
import { encloseConstant, encloseIntegral } from '../../../src/core/calculus/enclosure.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import { call, X } from '../../../src/core/calculus/term.ts';
import { bound, constant, smoothSource, term } from './arbitrary.ts';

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

describe('exakte Werte', () => {
    it.each([
        ['x²', '0', '1', '1/3'],
        ['x²', '√2', 'π', 'π^3/3 − (2·√(2))/3'],
        ['1/x', '2', '3', 'ln(3/2)'],
        ['sin(x)', '0', 'π', '2'],
        ['cos(x)', '0', 'π', '0'],
        ['|x-1|', '0', '3', '5/2'],
        ['x', '1', '0', '−1/2'],
        ['5', '-1', '2', '15'],
        ['x²', '3', '3', '0'],
        ['√(1-x²)', '-1', '1', 'π/2'],
        ['1/(2+cos(x))', '0', '2π', '(2·√(3)·π)/3'],
        ['1/(1+tan(x))', '0', 'π/2', 'π/4'],
        ['e^(-x²)', '0', '1', '(√(π)·erf(1))/2'],
        ['1/√x', '0', '1', '2'],
        ['ln(x)', '0', '1', '−1'],
        ['1/√(1-x²)', '0', '1', 'π/2'],
        ['1/√(x·(1-x))', '0', '1', 'π'],
        ['1/x²', '1', '∞', '1'],
        ['e^x', '-∞', '0', '1'],
        ['x·e^(-x)', '0', '∞', '1'],
        ['1/(1+x²)', '-∞', '∞', 'π'],
        ['1/(1+x^4)', '0', '∞', '(√(2)·π)/4'],
        ['e^(-x²)', '-∞', '∞', '√(π)'],
        ['1/(x·ln²(x))', '2', '∞', '1/ln(2)'],
        ['1/((x+1)·√x)', '0', '∞', 'π'],
        ['sin(x)/x', '0', '∞', 'π/2'],
        ['sin(x)/x', '0', 'π', 'Si(π)'],
        ['sin(x²)', '0', '∞', '√(2·π)/4'],
        ['(1-cos(x))/x²', '0', '∞', 'π/2'],
        ['e^(-x)·sin(x)', '0', '∞', '1/2'],
        ['1/x²', '∞', '1', '−1'],
        ['e^(-|x|)', '-∞', '∞', '2'],
        ['1/√|x|', '-1', '1', '4'],
        ['|x|/x', '-1', '1', '0'],
    ])('∫ %s von %s bis %s = %s', (source, from, to, expected) => {
        const { exact, value } = valueOf(source, from, to);
        expect(exact === null ? null : formatTerm(exact)).toBe(expected);
        expect(Number.isFinite(value)).toBe(true);
    });
});

describe('numerische Werte ohne geschlossene Form', () => {
    it.each([
        ['x³/(e^x-1)', '0', '∞', Math.PI ** 4 / 15],
        ['x^x', '0', '1', 0.7834305107121344],
        ['e^(x³)', '0', '1', 1.3419044179774198],
        ['arctan(x)/x', '0', '1', 0.915965594177219],
        ['ln(sin(x))', '0', 'π/2', (-Math.PI / 2) * Math.LN2],
        ['ln(x)/(1+x²)', '0', '∞', 0],
        ['e^(-x^4)', '-∞', '∞', 1.8128049541109543],
        ['√(1+x³)', '0', '2', 3.241309263195272],
        ['1/(x^5-x-1)', '2', '3', 0.01326567372626775],
        ['e^(-x²)·ln(x²+1)', '-∞', '0', 0.2625],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = valueOf(source, from, to);
        expect(result.exact).toBeNull();
        const precision = source.includes('ln(x²+1)') ? 1 : 11;
        expect(result.value).toBeCloseTo(expected, precision);
        expect(result.enclosure !== null || result.error !== null).toBe(true);
    });
});

describe('Fehlerangabe', () => {
    it.each([
        ['√(tan(x))', '0', 'π/2', Math.PI / Math.SQRT2],
        ['1/√(e-e^x)', '0', '1', 1.8221],
        ['1/√(cos(x)-cos(1))', '0', '1', 0],
        ['x^x/√(2-x)', '1', '2', 0],
        ['ln(sin(x))', '0', 'π', -Math.PI * Math.LN2],
    ])('∫ %s von %s bis %s ist nicht zu optimistisch', (source, from, to, expected) => {
        const { value, error } = valueOf(source, from, to);
        // Bei unbekanntem Wert dient dieselbe Aufgabe mit verschobenem Rand als Vergleich.
        const integrand = term(source);
        const f = toFunction(integrand);
        const [a, b] = [from, to].map((edge) =>
            edge === '1'
                ? 1
                : edge === '0'
                  ? 0
                  : edge === '2'
                    ? 2
                    : edge === 'π'
                      ? Math.PI
                      : Math.PI / 2,
        );
        if (a === undefined || b === undefined) throw new Error('Grenze fehlt');
        // t = √(b − x) nimmt der Wurzelsingularität am rechten Rand die Schärfe.
        const width = Math.sqrt(b - a);
        const count = 200_000;
        let total = 0;
        for (let index = 0; index < count; index += 1) {
            const t = (width * (index + 0.5)) / count;
            const y = f(b - t * t);
            if (Number.isFinite(y)) total += 2 * t * y;
        }
        const reference = (total * width) / count;
        expect(Math.abs(value - reference)).toBeLessThan((error ?? 0) + 2e-3);
        if (expected !== 0 && expected !== 1.8221) {
            expect(Math.abs(value - expected)).toBeLessThanOrEqual(2 * (error ?? 0) + 1e-14);
        }
    });
});

describe('Divergenz', () => {
    it.each([
        ['1/x²', '-1', '1', 1, null],
        ['1/x', '0', '1', 1, null],
        ['1/x', '1', '0', -1, null],
        ['1/x', '1', '∞', 1, null],
        ['1/x', '-1', '1', null, '0'],
        ['1/x', '-1', '2', null, 'ln(2)'],
        ['1/x', '2', '-1', null, '−ln(2)'],
        ['1/(x²-4)', '0', '3', null, '−ln(5)/4'],
        ['tan(x)', '0', 'π', null, '0'],
        ['tan(x)', '0', 'π/2', 1, null],
        ['1/(x-1)³', '0', '2', null, '0'],
        ['x', '0', '∞', 1, null],
        ['tan(x)', '0', '50', null, null],
    ])('∫ %s von %s bis %s', (source, from, to, sign, principalValue) => {
        const result = integrate(source, from, to);
        expect(result.type).toBe('divergent');
        if (result.type !== 'divergent') return;
        expect(result.sign).toBe(sign);
        const value = result.principalValue;
        expect(value === null ? null : formatTerm(value)).toBe(principalValue);
    });
});

describe('Fälle ohne Wert', () => {
    it.each([
        ['ln(x)', '-1', '1', 'undefined'],
        ['√x', '-1', '1', 'undefined'],
        ['ln(x)', '-2', '-1', 'undefined'],
        ['arcsin(x)', '0', '2', 'undefined'],
        ['sin(x)', '0', '∞', 'undecided'],
        ['tan(x)', '0', '∞', 'undecided'],
    ])('∫ %s von %s bis %s: %s', (source, from, to, type) => {
        expect(integrate(source, from, to).type).toBe(type);
    });
});

describe('Zusatzangaben', () => {
    it('nennt die Fläche nur bei wechselndem Vorzeichen', () => {
        expect(valueOf('sin(x)', '0', '2π').area).toBeCloseTo(4, 12);
        expect(valueOf('x³', '-1', '2').area).toBeCloseTo(4.25, 12);
        expect(valueOf('sin(x)', '0', 'π').area).toBeNull();
    });

    it('nennt die uneigentlichen Stellen mit führender Ordnung', () => {
        const { improper, enclosure } = valueOf('1/((x+1)·√x)', '0', '∞');
        expect(
            improper.map(({ leading }) => (leading === null ? '' : formatTerm(leading))),
        ).toEqual(['1/√(x)', '1/x^(3/2)']);
        expect(enclosure).toBeNull();
    });

    it('behandelt hebbare Lücken als eigentliches Integral', () => {
        expect(valueOf('(x²-1)/(x-1)', '0', '2').improper).toEqual([]);
        expect(valueOf('sin(x)/x', '-1', '1').improper).toEqual([]);
    });
});

describe('bewiesene Einschließung', () => {
    it.each([
        ['x²', '0', '1', 1 / 3],
        ['e^(-x²)', '0', '1', 0.7468241328124271],
        ['√x', '0', '1', 2 / 3],
        ['√(1-x²)', '-1', '1', Math.PI / 2],
        ['x^x', '1', '2', 2.0504462345347307],
        ['sin(x²)', '0', '10', 0.5836708999296233],
        ['1/(1+100x²)', '-1', '1', Math.atan(10) / 5],
        ['cos(100x)', '0', '1', Math.sin(100) / 100],
        ['tan(x)', '0', '1', -Math.log(Math.cos(1))],
        ['arcsin(x)', '0', '1', Math.PI / 2 - 1],
        ['arccos(x)', '-1/2', '1/2', Math.PI / 2],
        ['arctan(x)', '0', '1', Math.PI / 4 - Math.LN2 / 2],
        ['sinh(x)+cosh(x)', '0', '1', Math.E - 1],
        ['tanh(x)', '0', '2', Math.log(Math.cosh(2))],
        ['x^(-3)', '1', '2', 3 / 8],
        ['x^(-1/2)', '1', '4', 2],
        ['|x|', '-1', '2', 2.5],
        ['3^x', '0', '1', 2 / Math.log(3)],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = encloseIntegral(term(source), constant(from), constant(to));
        expect(result.type).toBe('enclosed');
        if (result.type !== 'enclosed') return;
        const { low, high } = result.range;
        const margin = 4 * Number.EPSILON * Math.abs(expected);
        expect(low).toBeLessThanOrEqual(expected + margin);
        expect(high).toBeGreaterThanOrEqual(expected - margin);
        expect(high - low).toBeLessThan(2e-12 * Math.max(0.1, Math.abs(expected)));
    });

    it('enthält das Ergebnis einer unabhängigen Quadratur', async () => {
        await fc.assert(
            fc.property(smoothSource, (source) => {
                const integrand = term(source);
                const result = encloseIntegral(integrand, constant('-1'), constant('3/2'));
                if (result.type !== 'enclosed') return;
                const f = toFunction(integrand);
                const count = 4000;
                let total = 0;
                for (let index = 0; index < count; index += 1) {
                    total += f(-1 + (2.5 * (index + 0.5)) / count);
                }
                const middle = (total * 2.5) / count;
                const { low, high } = result.range;
                const tolerance = 1e-3 * Math.max(1, Math.abs(middle));
                expect(middle).toBeGreaterThan(low - tolerance);
                expect(middle).toBeLessThan(high + tolerance);
            }),
            { numRuns: 60 },
        );
    });

    it('meldet, wo sie nicht gelingt', () => {
        expect(encloseIntegral(term('1/x'), constant('-1'), constant('1')).type).toBe('failed');
        expect(encloseIntegral(term('ln(x)'), constant('-2'), constant('-1')).type).toBe(
            'undefined',
        );
        expect(encloseIntegral(term('x'), constant('1'), constant('0')).type).toBe('failed');
        expect(encloseIntegral(call('Si', X), constant('0'), constant('1')).type).toBe('failed');
        expect(encloseConstant(call('erf', constant('1')))).toBeNull();
        expect(encloseConstant(constant('π'))?.low).toBeLessThan(Math.PI);
    });
});
