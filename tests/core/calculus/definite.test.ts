import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { integrateBetween, type DefiniteResult } from '../../../src/core/calculus/definite.ts';
import { countWaves } from '../../../src/core/calculus/definite/estimate.ts';
import {
    boundsOver,
    encloseConstant,
    encloseIntegral,
} from '../../../src/core/calculus/enclosure.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toExtendedFunction, toFunction } from '../../../src/core/calculus/numeric.ts';
import { call, X } from '../../../src/core/calculus/term.ts';
import { fromTerm } from '../../../src/core/calculus/value.ts';
import { searchGaps } from '../../../src/core/calculus/zeros.ts';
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
        ['1/(3+2cos(x)+2sin(x))', '0', '2π', '2·π'],
        ['ln(-x)²', '-2', '-1', '2·ln(2)^2 − 4·ln(2) + 2'],
        ['x^π', '0', '1', '1/(π + 1)'],
        ['x^(-π)', '1', '∞', '1/(π − 1)'],
        ['667/10^13/x²', '1', '∞', '667/10000000000000'],
        ['√(1-x/50)/√x', '0', '50', '(5·√(2)·π)/2'],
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
        ['(x-1)·e^(-x)', '0', '∞', '0'],
        ['x³·e^(-x²)', '-∞', '∞', '0'],
        ['(x³-6x²+18x-24)·e^(-x)', '0', '∞', '−12'],
    ])('∫ %s von %s bis %s = %s', (source, from, to, expected) => {
        const { exact, value } = valueOf(source, from, to);
        expect(exact === null ? null : formatTerm(exact)).toBe(expected);
        expect(Number.isFinite(value)).toBe(true);
    });
});

describe('numerische Werte ohne geschlossene Form', () => {
    it.each([
        ['x³/(e^x-1)', '0', '∞', Math.PI ** 4 / 15],
        // ∫₀^∞ dx/(1 + xᵃ) = (π/a)/sin(π/a)
        ['1/(1+x^π)', '0', '∞', 1 / Math.sin(1)],
        ['1/(1+x^√2)', '0', '∞', Math.PI / Math.SQRT2 / Math.sin(Math.PI / Math.SQRT2)],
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

describe('exakte Werte neben breiten Einschließungen und Auslöschung', () => {
    // Vergleichswerte mit 30 und mehr Stellen, unabhängig vom Programm bestimmt
    it.each([
        ['x^10·e^x', '0', '1', 0.2280015154864418],
        ['x-sin(x)', '0', '0,01', 4.166652777802579e-10],
        ['x^7·e^(-x)', '0', '0,01', 1.2389387377203196e-17],
        ['e^(-x²)', '5', '10', 1.3625382666231868e-12],
        ['e^(-x²/2)/√(2π)', '8', '∞', 6.220960574271785e-16],
        ['e^(-x²)', '6', '∞', 1.9071370103270753e-17],
        ['x^20·e^x', '0', '1', 0.12380383076256998],
        ['1/x', '1E-20', '1', 20 * Math.LN10],
        ['1/x', '1E-50', '1', 50 * Math.LN10],
        ['1/√x', '1E-30', '1', 2 - 2e-15],
        ['sin(x)', '0', '10000', 1 - Math.cos(10_000)],
        ['sin(1000x)', '0', '10', (1 - Math.cos(10_000)) / 1000],
        ['sin(1000x²)', '0', '10', 0.0198666045194726],
        ['x^1000', '0', '2', 2.1408763380344997e298],
        ['1/(x-1)', '1+10^(-12)', '2', 12 * Math.LN10],
        ['1/(1+(x-1000)^4)', '0', '∞', Math.PI / Math.SQRT2 - 1 / 3e9],
        ['2x', '10^20', '10^20+1', 2e20],
        ['x', '1', '1+10^(-20)', 1e-20],
        ['|x|·e^(-x²)', '-∞', '1', 1 - 0.5 / Math.E],
        ['e^(2x)·|x|', '-2', '3', (5 * Math.exp(6) + 2 - 5 * Math.exp(-4)) / 4],
        ['|x-1|·e^(-x)', '0', '∞', 2 / Math.E],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const { exact, value, enclosure, isConfirmed } = valueOf(source, from, to);
        expect(exact).not.toBeNull();
        expect(isConfirmed).toBe(true);
        // S(x) ist für große Argumente nur auf elf Ziffern bekannt.
        const tolerance = source === 'sin(1000x²)' ? 1e-10 : 1e-14;
        expect(Math.abs(value / expected - 1)).toBeLessThan(tolerance);
        if (enclosure === null) return;
        const margin = 4 * Number.EPSILON * Math.abs(value);
        expect(value).toBeGreaterThanOrEqual(enclosure.low - margin);
        expect(value).toBeLessThanOrEqual(enclosure.high + margin);
    });

    it.each([
        ['|sin(x)|', '0', '1000', 637 - Math.cos(1000)],
        ['|x²-2|·√(x+1)', '0', '3', 11.455068363079976],
        ['cos(x)/(x²+1)', '0', '∞', Math.PI / (2 * Math.E)],
        ['sin(x)/(x²+1)', '0', '∞', 0.6467611227791301],
        ['|x²-1|·e^x', '-∞', '0', 8 / Math.E - 1],
        ['e^(-x)·|sin(x)|', '0', '∞', 0.5 / Math.tanh(Math.PI / 2)],
    ])('∫ %s von %s bis %s, nur als Zahl', (source, from, to, expected) => {
        const { exact, value, enclosure, error } = valueOf(source, from, to);
        expect(exact).toBeNull();
        expect(Math.abs(value / expected - 1)).toBeLessThan(1e-12);
        if (enclosure !== null) expect(enclosure.high - enclosure.low).toBeLessThan(1e-9 * value);
        else expect(error).toBeLessThan(1e-9);
    });

    it('widerspricht nie der eigenen Einschließung', async () => {
        const edge = fc.integer({ min: -30, max: 30 });
        await fc.assert(
            fc.property(smoothSource, edge, edge, (source, a, b) => {
                fc.pre(a !== b);
                const result = integrate(source, `${a}/10`, `${b}/10`);
                if (result.type !== 'value' || result.enclosure === null) return;
                const { value, enclosure } = result;
                const margin = 4 * Number.EPSILON * Math.abs(value);
                expect(value).toBeGreaterThanOrEqual(enclosure.low - margin);
                expect(value).toBeLessThanOrEqual(enclosure.high + margin);
            }),
            { numRuns: 60 },
        );
    });

    it('sagt, wenn nur die Stammfunktion den Wert belegt', () => {
        expect(valueOf('x^200', '0', '100').isConfirmed).toBe(false);
        expect(valueOf('sin(x²)', '0', '∞').isConfirmed).toBe(false);
        // Bis 10⁻³⁰⁸ hat x^(10^(−7)) seinen Weg zu null kaum begonnen.
        expect(valueOf('x^(-0,9999999)', '0', '1')).toMatchObject({
            value: 1e7,
            isConfirmed: false,
        });
        expect(valueOf('sin(x)/x', '0', '∞').isConfirmed).toBe(true);
        expect(valueOf('x·e^(-x²)', '-∞', '∞').isConfirmed).toBe(true);
    });

    it('nennt die Sprungstellen der Stammfunktion', () => {
        const jumpsOf = (from: string, to: string): string[] =>
            valueOf('1/(3+2cos(x)+2sin(x))', from, to).jumps.map(formatTerm);
        expect(jumpsOf('0', '4π')).toEqual(['π', '3·π']);
        expect(jumpsOf('4π', '0')).toEqual(['3·π', 'π']);
        expect(valueOf('1/(2+cos(x))', '0', '2π').jumps).toEqual([]);
    });
});

describe('schmale Spitzen fern vom Rand', () => {
    const ROOT_PI = Math.sqrt(Math.PI);

    it.each([
        ['e^(-(x-1000)²)', '-∞', '∞', ROOT_PI],
        ['e^(-(x-1000)²)', '0', '∞', ROOT_PI],
        ['e^(-(x-999)²)', '0', '∞', ROOT_PI],
        ['e^(-(x-10^6)²)', '0', '∞', ROOT_PI],
        ['e^(-(x-50)²/(2·0,1²))/(0,1·√(2π))', '-∞', '∞', 1],
        ['e^(-(x-500)²/2)/√(2π)', '-∞', '∞', 1],
        ['x²·e^(-(x-400)²)', '0', '∞', 160_000.5 * ROOT_PI],
        ['e^(-(x-400)²)+e^(-(x-700)²)', '0', '∞', 2 * ROOT_PI],
    ])('∫ %s von %s bis %s ist exakt und bestätigt', (source, from, to, expected) => {
        const { exact, value, isConfirmed } = valueOf(source, from, to);
        expect(exact).not.toBeNull();
        expect(isConfirmed).toBe(true);
        expect(value / expected).toBeCloseTo(1, 13);
    });

    it.each([
        ['e^(-(x-300)²)·cos(x)', '-∞', '∞', Math.sqrt(Math.PI) * Math.exp(-0.25) * Math.cos(300)],
        ['cos(x)/(1+(x-300)²)', '-∞', '∞', (Math.PI / Math.E) * Math.cos(300)],
        ['sin(x)/(1+(x-300)²)', '-∞', '∞', (Math.PI / Math.E) * Math.sin(300)],
        ['cos(x)/(1+(x-1000)²)', '-∞', '∞', (Math.PI / Math.E) * Math.cos(1000)],
        // Vergleichswerte aus einer Gauß-Legendre-Summe über jede Halbperiode
        ['sin(10x)/(1+(x-30)²)', '0', '∞', -0.0000316128488],
        ['cos(3x)/(1+(x-100)²)', '0', '∞', -0.0034563695771],
        ['|sin(40x)|/cosh(x/2-12,5)', '0', '∞', 3.99999051],
        ['ln(x)·e^(-10^6·(x-1/3)²)', '0', '1', -0.00194724357],
    ])('∫ %s von %s bis %s, nur als Zahl', (source, from, to, expected) => {
        const { exact, value, error } = valueOf(source, from, to);
        expect(exact).toBeNull();
        expect(error).toBeLessThan(1e-9 * Math.max(1e-3, Math.abs(expected)));
        expect(Math.abs(value / expected - 1)).toBeLessThan(1e-8);
    });

    it('findet jede Lage und Breite', async () => {
        const center = fc.integer({ min: 5, max: 20_000 });
        const width = fc.constantFrom('0,1', '1', '3', '20');
        await fc.assert(
            fc.property(center, width, (a, w) => {
                const size = Number(w.replace(',', '.'));
                const bell = valueOf(`e^(-((x-${a})/${w})²)`, '-∞', '∞');
                expect(bell.value / (size * ROOT_PI)).toBeCloseTo(1, 13);
                expect(bell.isConfirmed).toBe(true);
                const wave = valueOf(`cos(x)/(1+(x-${a})²)`, '-∞', '∞');
                const expected = (Math.PI / Math.E) * Math.cos(a);
                expect(Math.abs(wave.value - expected)).toBeLessThan((wave.error ?? 0) + 1e-11);
            }),
            { numRuns: 25 },
        );
    });
});

describe('Auslöschung weit weg von null', () => {
    it.each([
        ['|x²-2000·x+999999|', '999', '1001'],
        ['|x²-200000·x+9999999999|', '99999', '100001'],
        ['|x²-20000000·x+99999999999999|', '9999999', '10000001'],
        ['|x²-2·10^8·x+9999999999999999|', '99999999', '100000001'],
    ])('∫ %s von %s bis %s ist 4/3', (source, from, to) => {
        const { value, enclosure } = valueOf(source, from, to);
        expect(value).toBeCloseTo(4 / 3, 13);
        expect((enclosure?.high ?? Infinity) - (enclosure?.low ?? 0)).toBeLessThan(1e-12);
    });

    it.each([
        ['|x³-206x²+14144x-323680|', '66', '72', 100 / 3],
        ['|x³-503x²+84336x-4713408|+1', '166', '175', 8701 / 12],
        ['|x³-206x²+14144x-323680|', '72', '66', -100 / 3],
        ['|x³+206x²+14144x+323680|', '-72', '-66', 100 / 3],
        ['|x²-20x+99|', '9', '11', 4 / 3],
        // Ohne Verschieben verfälscht schon die gerundete obere Grenze die letzten Ziffern.
        ['√(x^4+4)', '8259', '8259.032', 2182763.0492269234],
    ])('∫ %s von %s bis %s auf alle gezeigten Ziffern', (source, from, to, expected) => {
        const { value } = valueOf(source, from, to);
        expect(Math.abs(value / expected - 1)).toBeLessThan(2e-13);
    });

    // Unabhängig berechnet mit 60 Stellen. Zu x addiert, wäre t im Argument auf 10⁻¹⁰ gerundet.
    it.each([
        ['sin(-x-6)/(x²+3)', '566943,2', '566943,2029', 8.9653738352557e-15],
        ['sin(-x-6)/(x²+3)', '566943,2', '566944', 2.11357213475919e-12],
        ['sin(9x)·cos(x-18)/x', '191730,62', '191730,747', -1.0126431450588926e-7],
        ['sin(2x)·cos(x-13)/x', '-1716753', '-1716752,2616', -4.6933655602877025e-8],
        ['|sin(x/5)|·x', '280465,415', '280465,4461', 442.21221178806974],
        ['sin(7x)·cos(x+4)/x', '650,956', '651,1418', -3.918079341445945e-6],
    ])('∫ %s von %s bis %s trotz großer Winkel', (source, from, to, expected) => {
        const { value, enclosure } = valueOf(source, from, to);
        expect(Math.abs(value / expected - 1)).toBeLessThan(2e-13);
        const width = (enclosure?.high ?? Infinity) - (enclosure?.low ?? 0);
        expect(Math.abs(width / expected)).toBeLessThan(1e-11);
    });

    // Unabhängig berechnet mit 70 Stellen, die Fläche einzeln zwischen den Nullstellen
    it.each([
        ['sin(x+1000000)/(x+1)', '0', '5', 0.4975605550268471, 0.9534558758241345],
        ['cos(x-1000000000)·e^(-x)', '0', '3', 0.7269924857931018, 0.7734331257896443],
        ['sin(x-1E16)', '0', '4', -0.4453892174686142, null],
        // Der Tangens nah an seinen Polen, deshalb auf Stücken von höchstens 0,05 nachgerechnet
        ['tan(x-7600000000000)', '2.68', '3.68', 0.8596065674641411, null],
        ['tan(x+5·10^77)', '-1.18', '-0.18', 2.532338706773175, null],
        ['tan(3x²-28·10^146)', '0.18', '0.28', -0.014642837000692367, null],
    ])('∫ %s von %s bis %s trotz großer Verschiebung', (source, from, to, expected, size) => {
        const { value, enclosure, area } = valueOf(source, from, to);
        expect(Math.abs(value / expected - 1)).toBeLessThan(2e-13);
        const width = (enclosure?.high ?? Infinity) - (enclosure?.low ?? 0);
        expect(width).toBeLessThan(1e-12);
        if (size !== null) expect(Math.abs((area?.value ?? NaN) / size - 1)).toBeLessThan(5e-13);
    });

    // Von S(394/√π) stehen nur elf Ziffern fest, die Einschließung kennt mehr.
    it.each([
        ['sin(x²/2)', '391', '394', '√(π)·(S(394/√(π)) − S(391/√(π)))'],
        ['sin(x²/2)', '191', '194', '√(π)·(S(194/√(π)) − S(191/√(π)))'],
        ['cos(x²/2)', '391', '394', '√(π)·(C(394/√(π)) − C(391/√(π)))'],
    ])('behält die geschlossene Form von ∫ %s von %s bis %s', (source, from, to, expected) => {
        const { exact, value, enclosure, isConfirmed } = valueOf(source, from, to);
        expect(exact === null ? null : formatTerm(exact)).toBe(expected);
        expect(isConfirmed).toBe(true);
        const { low, high } = enclosure ?? { low: NaN, high: NaN };
        expect(Math.abs(value - (low + high) / 2)).toBeLessThan(1e-10);
        expect(high - low).toBeLessThan(1e-9);
    });

    /** ∫ sin(x²) dx und ∫ cos(x²) dx als asymptotische Reihe; ab x = 1000 auf 20 Stellen genau */
    const tail = (name: string, x: number): number => {
        const [s, c] = [Math.sin(x * x), Math.cos(x * x)];
        return name === 'sin'
            ? -c / (2 * x) - s / (4 * x ** 3) + (3 * c) / (8 * x ** 5)
            : s / (2 * x) - c / (4 * x ** 3) - (3 * s) / (8 * x ** 5);
    };
    it.each([
        ['cos', 1000, 1003, 2e-8],
        ['sin', 1000, 1005, 2e-4],
        ['sin', 2088, 2090, 2e-6],
        ['cos', -1003, -1000, 2e-8],
    ])('schließt ∫ %s(x²) von %s bis %s eng ein', (name, from, to, width) => {
        const { enclosure } = valueOf(`${name}(x²)`, String(from), String(to));
        const expected = tail(name, to) - tail(name, from);
        const { low, high } = enclosure ?? { low: -Infinity, high: Infinity };
        expect(low).toBeLessThanOrEqual(expected);
        expect(high).toBeGreaterThanOrEqual(expected);
        expect(high - low).toBeLessThan(width);
    });

    // Unabhängig berechnet mit einer Substitution wie x = 2 + u², die den Pol am Rand beseitigt.
    it.each([
        ['sin(x²)/(x²-4x+4)^(1/4)', '2', '5', -0.9344802154417845],
        ['cos(x)/√(x³-6x²+11x-6)', '3', '4', -1.1116653793316689],
        ['cos(x)/(x²-2√3·x+3)^(1/4)', '√3', '5', -1.9636158824948857],
        ['e^(-x²)/√(x^4-5x²+4)', '2', '∞', 0.004187001886378189],
    ])('∫ %s von %s bis %s trotz Auslöschung am unbeschränkten Rand', (source, from, to, value) => {
        const result = valueOf(source, from, to);
        expect(Math.abs(result.value / value - 1)).toBeLessThan(5e-13);
        expect(result.error).toBeLessThan(1e-13);
    });

    it('lässt Potenzen ohne Auslöschung stehen, damit die Einschließung eng bleibt', () => {
        const { value, enclosure, area } = valueOf('sin(x^30)', '1', '1.05');
        expect(value).toBeCloseTo(0.0251380437986, 12);
        expect((enclosure?.high ?? Infinity) - (enclosure?.low ?? 0)).toBeLessThan(1e-13);
        expect(area?.value).toBeCloseTo(0.0362489727705, 12);
    });

    it('bestätigt den exakten Wert trotz Auslöschung', () => {
        const { exact, isConfirmed } = valueOf('x²-2·10^8·x+10^16', '10^8-1', '10^8+1');
        expect(exact === null ? '' : formatTerm(exact)).toBe('2/3');
        expect(isConfirmed).toBe(true);
    });

    it('hängt nicht von der Lage des Intervalls ab', async () => {
        const center = fc.integer({ min: 4, max: 40_000_000 });
        const width = fc.integer({ min: 1, max: 3 });
        await fc.assert(
            fc.property(center, width, (a, w) => {
                const shifted = `|x²-${2 * a}·x+${a * a - 1}|`;
                const far = valueOf(shifted, String(a - w), String(a + w));
                expect(far.value).toBeCloseTo(4 / 3 + 2 * (w ** 3 / 3 - w + 2 / 3), 11);
            }),
            { numRuns: 30 },
        );
    });
});

describe('Widerspruch zwischen Stammfunktion und Zahlenrechnung', () => {
    const check = (source: string, wrong: string, to: string): DefiniteResult =>
        integrateBetween(term(source), bound('0'), bound(to), term(wrong));

    it('zeigt keinen der beiden Werte, wenn beide nur geschätzt oder ungeprüft sind', () => {
        expect(check('e^(-x)', '-2e^(-x)', '∞').type).toBe('imprecise');
        expect(check('e^(-(x-300)²)', '√π·erf(x-300)', '∞').type).toBe('imprecise');
        // Die Einschließung ist hier so breit, dass sie auch den falschen Wert enthält.
        expect(check('sin(x)', '-cos(x)', '50000')).toMatchObject({ isConfirmed: true });
        expect(check('sin(x)', '-cos(x)+x/10^6', '50000').type).toBe('imprecise');
    });

    it('verlässt sich bei eigentlichen Integralen auf die Einschließung', () => {
        const result = check('x²', 'x³', '1');
        expect(result).toMatchObject({ type: 'value', exact: null });
        expect(result.type === 'value' ? result.value : NaN).toBeCloseTo(1 / 3, 14);
    });
});

describe('eigentliche Integrale ohne genauen Wert', () => {
    // Die Werte in der letzten Spalte sind bekannt, aber hier nicht mit vertretbarem Aufwand.
    it.each([
        ['√(x)·sin(x)', '0', '10^6', -936.1256],
        ['√(x)·sin(x)', '0', '10^8', 3634.48],
        ['arctan(x)·sin(x)', '0', '10^6', 0],
        ['sin(x²)·arctan(x)', '0', '1000', 0],
        // Als cosh(x)^(−1/5) hebt sich nichts auf; der Wert stammt aus einer Gauß-Legendre-Regel.
        ['(1-tanh(x)²)^(1/10)', '0', '100', 5.661_543_475_769_658],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        expect(result).toMatchObject({ type: 'imprecise', improper: [] });
        if (result.type !== 'imprecise') return;
        expect(result.enclosure?.low).toBeLessThan(expected);
        expect(result.enclosure?.high).toBeGreaterThan(expected);
        const reversed = integrate(source, to, from);
        expect(reversed.type === 'imprecise' ? reversed.enclosure?.low : NaN).toBe(
            -(result.enclosure?.high ?? NaN),
        );
    });

    it('hält eine echte Null weiterhin für null', () => {
        expect(valueOf('|x|-x²/x', '1/2', '10')).toMatchObject({ value: 0, isConfirmed: true });
        expect(valueOf('sin(x)·e^(-x²)', '-3', '3').value).toBe(0);
        expect(valueOf('sin(x)³·e^(cos(x))', '0', '2π').value).toBe(0);
    });

    it.each([
        ['e^(x-3)/(cos(40x)+2)+1/(x^4+1)', '1/3', '-20', -1.48299173328],
        ['1/(1+x·sin(10x)²)', '0', '20', 7.15546199638],
        ['x³/(1+cos(2x)²)', '-20', '100', 17_705_374.7167],
    ])('∫ %s von %s bis %s hat zwölf Ziffern', (source, from, to, expected) => {
        const { value, enclosure } = valueOf(source, from, to);
        expect(Math.abs(value / expected - 1)).toBeLessThan(5e-12);
        expect(value).toBeGreaterThanOrEqual(enclosure?.low ?? Infinity);
        expect(value).toBeLessThanOrEqual(enclosure?.high ?? -Infinity);
    });
});

describe('konvergent ohne genauen Wert', () => {
    it.each([
        ['x^(-0,999999)·cos(x)', '0', '1'],
        ['cos(x)·cos(√2·x)/(x²+1)', '0', '∞'],
    ])('∫ %s von %s bis %s', (source, from, to) => {
        const result = integrate(source, from, to);
        expect(result.type).toBe('imprecise');
        expect(result.type === 'imprecise' ? result.improper : []).toHaveLength(1);
        expect(integrate(source, to, from).type).toBe('imprecise');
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
        // Drei Pole im Abstand 1
        ['1/(x³-x)', '-2', '3', null, '(5·ln(2))/2 − (3·ln(3))/2'],
        ['1/(x³-x)', '-∞', '∞', null, '0'],
        ['1/((x²-1)·(2x-1))', '0', '∞', null, '−(2·ln(2))/3'],
        ['x', '0', '∞', 1, null],
        ['tan(x)', '0', '50', null, null],
        // Die Stammfunktion springt bei π, obwohl der Pol bei 0 liegt.
        [
            '1/x+1/(3+2cos(x)+2sin(x))',
            '-1',
            '6',
            null,
            '2·arctan(tan(1/2) − 2) + 2·arctan(tan(3) + 2) + ln(6) + 2·π',
        ],
        [
            '1/x+1/(3+2cos(x)+2sin(x))',
            '6',
            '-1',
            null,
            '−2·arctan(tan(1/2) − 2) − 2·arctan(tan(3) + 2) − ln(6) − 2·π',
        ],
        // Neben dem Pol bei 0 liegt bei 1 ein doppelter, dort gibt es keinen Hauptwert.
        ['1/x+1/sin((x-1)/2)²', '-1', '2', null, null],
        // An 0 geht das Integral gegen +∞, das Verhalten im Unendlichen ist offen oder −∞.
        ['1/x-1-sin(x)²', '0', '∞', null, null],
        ['1/x-2x-x·sin(x)', '0', '∞', null, null],
        ['1/x+x·sin(x)', '0', '∞', null, null],
        // Hier belegt der Grenzwert der Stammfunktion, dass der offene Rand nichts ändert.
        ['cos(x)/x', '0', '∞', 1, null],
        ['cos(x)/x', '-∞', '∞', null, '0'],
        ['sin(x)/(x+1)', '-∞', '∞', null, 'π·cos(1)'],
        ['x^(1/3)/(x²-1)', '0', '∞', null, '(√(3)·π)/6'],
        ['√x/(x²-1)', '0', '∞', null, 'π/2'],
    ])('∫ %s von %s bis %s', (source, from, to, sign, principalValue) => {
        const result = integrate(source, from, to);
        expect(result.type).toBe('divergent');
        if (result.type !== 'divergent') return;
        expect(result.sign).toBe(sign);
        const value = result.principalValue;
        expect(value === null ? null : formatTerm(value)).toBe(principalValue);
    });

    it('nennt den Hauptwert auch bei langer Stammfunktion', () => {
        const result = integrate('x^(1/3)/(x²-1)', '1/2', '∞');
        const value = result.type === 'divergent' ? result.principalValue : null;
        // Vergleichswert aus der symmetrischen Simpson-Regel um den Pol bei 1
        expect(value === null ? NaN : toFunction(value)(0)).toBeCloseTo(1.24000688461, 9);
    });
});

describe('Pole ohne exakten Ausdruck', () => {
    it.each([
        ['1/(x³+x-1)', '0', '1', 0.6823278038280193, null],
        ['1/(x³+x-1)²', '0', '1', 0.6823278038280193, 1],
        ['-1/(x³+x-1)²', '1', '0', 0.6823278038280193, 1],
        ['e^x/(x³+x-1)+x', '0', '1', 0.6823278038280193, null],
        ['1/(cos(x)-x)', '0', '1', 0.7390851332151607, null],
        ['1/(e^x-x-2)²', '0', '2', 1.1461932206205825, 1],
        ['1/(x^5-x-1)', '0', '∞', 1.1673039782614187, null],
    ])('∫ %s von %s bis %s divergiert', (source, from, to, pole, sign) => {
        const result = integrate(source, from, to);
        expect(result).toMatchObject({
            type: 'divergent',
            sign,
            principalValue: null,
            point: { location: { type: 'numeric' }, leading: null },
        });
        if (result.type !== 'divergent' || result.point.location.type !== 'numeric') return;
        expect(result.point.location.value).toBeCloseTo(pole, 9);
    });

    it('nennt lieber eine exakte Stelle', () => {
        const result = integrate('(5x³+3x+2)/(x^4+x²+x)', '-2', '3');
        const leading = result.type === 'divergent' ? result.point.leading : null;
        expect(leading === null ? null : formatTerm(leading)).toBe('2/x');
    });

    // Der Winkel durchläuft jeweils mehr als eine halbe Periode oder trifft nachgerechnet einen Pol.
    it.each([
        ['1/cos(x-1E16)²', '0', '1', 1],
        ['1/cos(x-1E13)²', '0', '4', 1],
        ['1/sin(x)²', '1E13', '1E13+4', 1],
        ['1/sin(x-1E100)²', '4', '0', -1],
        ['tan(x-1E16)', '0', '4', null],
        ['cos(x-1E16)/sin(x-1E16)³', '0', '4', null],
        ['1/cos(x²-1E16)²', '0', '2', 1],
        // Pole bei 0,11704665; 1,25997689; 1,67790661 und 1,96429417
        ['1/cos(x³+x-1E18)²', '0', '2', 1],
    ])('∫ %s von %s bis %s divergiert auch bei riesigen Winkeln', (source, from, to, sign) => {
        expect(integrate(source, from, to)).toMatchObject({ type: 'divergent', sign });
    });

    // In allen Fällen durchläuft der Winkel mehr als eine Periode π, es gibt also sicher einen Pol.
    it.each([
        ['1/sin(e^(40+x/1E17))²', '0', '4'],
        ['1/cos(x-1E3000)²', '0', '4'],
        ['1/cos(x-1E3000)²+1/√x', '0', '4'],
        ['1/cos(x²-10^309)²', '0', '4'],
        ['1/sin(x²·e^900)', '1', '4'],
    ])('nennt zu ∫ %s keinen Wert, solange Pole fehlen können', (source, from, to) => {
        expect(integrate(source, from, to).type).toBe('undecided');
        expect(integrate(source, to, from).type).toBe('undecided');
    });

    it('nennt das Vorzeichen auch bei offener Polsuche, wenn kein weiterer Pol es ändern kann', () => {
        // Bis auf den Summanden x ist der Winkel konstant 5·10⁴·π; zu sehen ist das nur an Stichproben.
        const angle = 'x+10^5·arctan(x)+10^5·arctan(1/x)';
        const signOf = (source: string): unknown => {
            expect(searchGaps(term(source), { from: 1, to: 5 }).isComplete).toBe(false);
            const result = integrate(source, '1', '5');
            return result.type === 'divergent' ? result.sign : result.type;
        };
        expect(signOf(`1/cos(${angle})²`)).toBe(1);
        expect(signOf(`-1/cos(${angle})²`)).toBe(-1);
        expect(signOf(`1/cos(${angle})`)).toBeNull();
    });

    it('findet in jeder Entfernung den Pol, den vier Einheiten enthalten müssen', async () => {
        await fc.assert(
            fc.property(
                fc.integer({ min: 0, max: 300 }),
                fc.integer({ min: 1, max: 99 }),
                (exponent, factor) => {
                    const source = `1/cos(x-${factor}·10^${exponent})²`;
                    expect(integrate(source, '0', '4')).toMatchObject({
                        type: 'divergent',
                        sign: 1,
                    });
                },
            ),
            { numRuns: 30 },
        );
    });

    it('behauptet nichts, wo sich die Ordnung nicht beweisen lässt', () => {
        // Neben der Nullstelle wächst der Integrand nur wie 1/√(x − s), das Integral konvergiert.
        expect(integrate('1/√|x³+x-1|', '0', '1').type).toBe('undecided');
    });
});

describe('Hauptwert', () => {
    /** Mittelpunktsregel für ∫ f(p + t) + f(p − t) dt und für das übrige Stück */
    const symmetric = (source: string, pole: number, radius: number, end: number): number => {
        const f = toFunction(term(source));
        const midpoint = (g: (t: number) => number, a: number, b: number): number => {
            const count = 100_000;
            const h = (b - a) / count;
            let total = 0;
            for (let index = 0; index < count; index += 1) total += g(a + (index + 0.5) * h);
            return total * h;
        };
        return (
            midpoint((t) => f(pole + t) + f(pole - t), 0, radius) + midpoint(f, pole + radius, end)
        );
    };

    it.each([
        ['1/x+1/(3+2cos(x)+2sin(x))', '-1', '6', 0, 1, 6],
        ['1/x+1/(3+2cos(x)+2sin(x))', '-1', '20', 0, 1, 20],
        ['1/x+1/(2+cos(x))', '-1', '6', 0, 1, 6],
        ['1/(x³-2)', '0', '2', Math.cbrt(2), 2 - Math.cbrt(2), 2],
        ['x/(x²-1)', '0', '3', 1, 1, 3],
    ])('von ∫ %s, %s bis %s', (source, from, to, pole, radius, end) => {
        const result = integrate(source, from, to);
        const value = result.type === 'divergent' ? result.principalValue : null;
        expect(value).not.toBeNull();
        if (value === null) return;
        const start = Number(from);
        const inside = symmetric(source, pole, radius, end);
        // Links vom symmetrischen Stück bleibt manchmal ein Rest.
        const f = toFunction(term(source));
        const [a, b] = [start, pole - radius];
        const count = 100_000;
        let rest = 0;
        for (let index = 0; index < count; index += 1) {
            rest += f(a + ((index + 0.5) * (b - a)) / count);
        }
        const expected = inside + (rest * (b - a)) / count;
        expect(fromTerm(value).value).toBeCloseTo(expected, 6);
    });
});

describe('bedingt konvergente Integrale', () => {
    /** Γ(z) nach Stirling, weit rechts ausgewertet und zurückgerechnet */
    const gamma = (z: number): number => {
        const w = z + 50;
        const series = 1 / (12 * w) - 1 / (360 * w ** 3) + 1 / (1260 * w ** 5);
        const far = Math.sqrt((2 * Math.PI) / w) * (w / Math.E) ** w * Math.exp(series);
        return Array.from({ length: 50 }, (_, k) => z + k).reduce((value, k) => value / k, far);
    };

    /** Der Wert muss im angegebenen Fehler stimmen, und der darf nicht groß sein. */
    function expectValue(source: string, from: string, to: string, expected: number): void {
        const { value, error } = valueOf(source, from, to);
        expect(error ?? 0, source).toBeLessThan(1e-9);
        expect(Math.abs(value - expected), source).toBeLessThan(1e-13 + 2 * (error ?? 0));
    }

    it.each<[string, string, string, number]>([
        ['x·sin(x)/(x²+1)', '0', '∞', Math.PI / (2 * Math.E)],
        ['x·sin(x)/(x²+1)', '-∞', '∞', Math.PI / Math.E],
        ['x³·sin(x)/(x^4+4)', '0', '∞', (Math.PI * Math.cos(1)) / (2 * Math.E)],
        ['sin(x)·ln(x)/x', '0', '∞', (-0.5772156649015329 * Math.PI) / 2],
        [
            'sin(x)³/x^(1/3)',
            '0',
            '∞',
            gamma(2 / 3) * Math.sin(Math.PI / 3) * (0.75 - 0.25 * 3 ** (-2 / 3)),
        ],
        // ½·∫ sin(2x)/√x dx
        ['e^(1/(x+1))·sin(x)·cos(x)/√x·e^(-1/(x+1))', '0', '∞', Math.sqrt(Math.PI) / 4],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        expectValue(source, from, to, expected);
    });

    it('stimmen mit den Formeln für ∫ sin(ax)/xᵖ dx und ∫ x·sin(ax)/(x² + b²) dx überein', async () => {
        const tenth = fc.integer({ min: 1, max: 9 }).map((n) => n / 10);
        const rate = fc.integer({ min: 1, max: 5 });
        await fc.assert(
            fc.property(tenth, rate, rate, (p, a, b) => {
                const fresnel = gamma(1 - p) * Math.cos((p * Math.PI) / 2) * a ** (p - 1);
                expectValue(`sin(${a}x)/x^${p}`, '0', '∞', fresnel);
                const laplace = (Math.PI / 2) * Math.exp(-a * b);
                expectValue(`x·sin(${a}x)/(x²+${b * b})`, '0', '∞', laplace);
            }),
            { numRuns: 25 },
        );
    });

    it('verlangt, dass auch der Teil ohne Schwingung konvergiert', () => {
        for (const source of ['sin(x)²/x', '(x·sin(x)+x)/(x²+1)', '(1+sin(x))/√x']) {
            expect(integrate(source, '1', '∞'), source).toMatchObject({
                type: 'divergent',
                sign: 1,
            });
        }
        expect(valueOf('(x·sin(x)+1)/(x²+1)', '0', '∞').value).toBeCloseTo(
            Math.PI / 2 + Math.PI / (2 * Math.E),
            7,
        );
    });

    it.each([
        ['sin(e^x)', 0.6247132564277136],
        ['sin(2e^x)', -0.034616650007798226],
        ['x·sin(e^x)', null],
    ])('rechnet ∫ %s von 0 bis ∞ mit begrenztem Aufwand nach', (source, expected) => {
        const start = spentSteps();
        const result = integrate(source, '0', '∞');
        expect(spentSteps() - start).toBeLessThan(2_000_000);
        if (expected === null) expect(result.type).toBe('imprecise');
        else expect(result.type === 'value' ? result.value : NaN).toBeCloseTo(expected, 14);
    });

    it('zählt die Phase mit: ∫ x·cos(x³) dx konvergiert, ∫ x²·cos(x³) dx nicht', () => {
        expect(integrate('x·cos(x³)', '1', '∞').type).not.toBe('undecided');
        expect(integrate('sin(1/x)/x', '0', '1').type).not.toBe('undecided');
        for (const source of ['x²·cos(x³)', 'x·sin(x)', 'sin(x)·cos(x)', 'sin(ln(x))/x']) {
            expect(integrate(source, '1', '∞').type, source).toBe('undecided');
        }
        // Hier schwingt auch der Nenner; dafür gibt es keinen Beweis.
        expect(integrate('sin(x)/(x+sin(x))', '1', '∞').type).toBe('undecided');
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
        ['√x', '-2', '-2', 'undefined'],
        ['ln(x)', '-1', '-1', 'undefined'],
        ['1/x', '0', '0', 'undefined'],
        ['1/x²', '0', '0', 'undefined'],
        ['tan(x)', 'π/2', 'π/2', 'undefined'],
        ['√(x-5)', '1', '1', 'undefined'],
    ])('∫ %s von %s bis %s: %s', (source, from, to, type) => {
        expect(integrate(source, from, to).type).toBe(type);
    });
});

describe('gleiche Grenzen', () => {
    it.each([
        ['x²', '2'],
        ['sin(x)/x', '0'],
        ['1/√x', '0'],
        ['ln(x)', '0'],
        ['√x', '0'],
    ])('∫ %s von %s bis dahin ist 0', (source, at) => {
        expect(valueOf(source, at, at)).toMatchObject({ value: 0, isConfirmed: true });
    });

    it('verlangt endliche Grenzen', () => {
        expect(() => integrate('x', '∞', '∞')).toThrow('gleichen unendlichen Grenzen');
    });
});

describe('Zusatzangaben', () => {
    it.each([
        ['sin(50x)', '0', '10', (319 - Math.cos(500 - 159 * Math.PI)) / 50],
        ['sin(x)', '0', '100π', 200],
        ['sin(x)', '0', '150π', 300],
        ['cos(x)', '0', '199π', 398],
        ['sin(e^x)', '0', '6', 3.9863270942],
        ['tanh(x)-x/(1+x²)', '-3', '3', 2.31607191616],
        ['x·sin(x)', '-π', '2π', 5 * Math.PI],
        ['x·|x|-1', '0', '2', 2],
    ])('Fläche unter |%s| von %s bis %s', (source, from, to, expected) => {
        const { area } = valueOf(source, from, to);
        expect(Math.abs((area?.value ?? 0) / expected - 1)).toBeLessThan(2e-11);
    });

    it('lässt eine Fläche weg, die sich nicht genau genug berechnen lässt', () => {
        expect(valueOf('sin(1000x²)', '0', '10').area).toBeNull();
    });

    it('nennt die Fläche nur bei wechselndem Vorzeichen', () => {
        expect(valueOf('sin(x)', '0', '2π').area?.value).toBeCloseTo(4, 12);
        expect(valueOf('x³', '-1', '2').area?.value).toBeCloseTo(4.25, 12);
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

describe('Zahl der Schwingungen', () => {
    it('zählt die Vorzeichenwechsel innerer Terme', () => {
        expect(countWaves(term('sin(x)'), 0, 100)).toBeGreaterThan(10);
        expect(countWaves(term('x²'), 0, 100)).toBe(0);
    });

    it('gibt auf, statt ein teures Raster ganz auszurechnen', () => {
        const start = spentSteps();
        const waves = withBudget(
            2_000,
            () => countWaves(term('Si(x)·S(x)'), 0, 1e100),
            () => null,
        );
        expect(waves).toBe(Infinity);
        expect(spentSteps() - start).toBeLessThan(2_000);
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
        ['1/x', '1E-20', '1', 20 * Math.LN10],
        ['1/x', '1E-300', '1', 300 * Math.LN10],
        ['1/√x', '1E-30', '1', 2],
        ['x^1000', '0', '1', 1 / 1001],
        ['x·e^(2x)', '10^(-9)', '3', (5 * Math.exp(6) + 1) / 4],
        // cosh(x) läuft ab 711 über, der Kehrwert bleibt trotzdem eingeschlossen.
        ['1/cosh(x)', '0', '3000', Math.PI / 2],
        ['sin(x)', '100000', '100001', Math.cos(1e5) - Math.cos(100_001)],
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
                // Nahe 0 kennt nur sie die Ziffern von arctan(e^(−9))·ln(1 + (ln(1 + x⁴))²).
                const f = toExtendedFunction(integrand);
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

    it('schließt auch auf sehr weiten Intervallen jeden Funktionswert ein', async () => {
        const edge = fc.double({ min: -2000, max: 2000, noNaN: true });
        await fc.assert(
            fc.property(smoothSource, edge, edge, (source, a, b) => {
                const integrand = term(source);
                const x = { low: Math.min(a, b), high: Math.max(a, b) };
                const range = boundsOver(integrand, x);
                if (range === null) return;
                const f = toFunction(integrand);
                for (let index = 0; index <= 40; index += 1) {
                    const value = f(Math.min(x.high, x.low + ((x.high - x.low) * index) / 40));
                    // Überlauf in Zwischenwerten meldet die schnelle Funktion als NaN.
                    if (Number.isNaN(value)) continue;
                    const margin = 1e-12 * Math.abs(value);
                    expect(value).toBeGreaterThanOrEqual(range.low - margin);
                    expect(value).toBeLessThanOrEqual(range.high + margin);
                }
            }),
            { numRuns: 200 },
        );
    });

    it.each([
        ['1/cosh(x)', -5000, 5000, 1],
        ['x·e^(-x)', 0, 1e200, Infinity],
        ['1/(1+e^x)', 800, 900, 1e-300],
        ['sin(e^x)', 0, 1e6, 1],
    ])('begrenzt %s auf [%d; %d] trotz Überlauf', (source, low, high, limit) => {
        const range = boundsOver(term(source), { low, high });
        expect(range?.high).toBeLessThanOrEqual(limit * (1 + 1e-12));
        expect(range?.low).toBeGreaterThanOrEqual(source === 'sin(e^x)' ? -1 : 0);
    });

    it('nutzt Hinweise auf Knicke, ohne ihnen zu vertrauen', () => {
        const f = term('|x²-2|');
        const expected = (8 * Math.SQRT2 - 4) / 3;
        for (const hints of [[], [Math.SQRT2 - 1e-9, Math.SQRT2 + 1e-9], [0.3, 1.9, 7, NaN]]) {
            const result = encloseIntegral(f, constant('0'), constant('2'), { hints });
            expect(result.type).toBe('enclosed');
            if (result.type !== 'enclosed') return;
            expect(result.range.low).toBeLessThanOrEqual(expected);
            expect(result.range.high).toBeGreaterThanOrEqual(expected);
            expect(result.range.high - result.range.low).toBeLessThan(1e-11);
        }
    });

    it('bleibt bei zu vielen Schwingungen grob, aber richtig', () => {
        const result = encloseIntegral(term('sin(1000x²)'), constant('0'), constant('10'), {
            waves: 1e5,
        });
        expect(result.type).toBe('enclosed');
        if (result.type !== 'enclosed') return;
        expect(result.range.low).toBeLessThan(0.0198);
        expect(result.range.high).toBeGreaterThan(0.0199);
    });

    it('unterschreitet null nicht, wenn der Integrand nicht negativ ist', () => {
        const [a, b] = [constant('0'), constant('10')];
        const positive = encloseIntegral(term('|sin(1000x²)|'), a, b, { waves: 1e5 });
        expect(positive).toMatchObject({ type: 'enclosed', range: { low: 0 } });
        const negative = encloseIntegral(term('-|sin(1000x²)|'), a, b, { waves: 1e5 });
        expect(negative.type === 'enclosed' ? negative.range.high : NaN).toBeCloseTo(0, 300);
    });

    it('meldet, wo sie nicht gelingt', () => {
        expect(encloseIntegral(term('1/x'), constant('-1'), constant('1')).type).toBe('failed');
        expect(encloseIntegral(term('ln(x)'), constant('-2'), constant('-1')).type).toBe(
            'undefined',
        );
        expect(encloseIntegral(term('x'), constant('1'), constant('0')).type).toBe('failed');
        expect(encloseIntegral(call('Si', X), constant('0'), constant('1')).type).toBe('failed');
        expect(encloseConstant(constant('π'))).toEqual({ low: Math.PI, high: Math.PI + 2 ** -51 });
    });

    it('schließt Werte der Integralfunktionen ein', () => {
        // erf 1 = 0,842700792949714869…
        const { low, high } = encloseConstant(call('erf', constant('1'))) ?? { low: 1, high: 0 };
        expect(low).toBeLessThanOrEqual(0.8427007929497148);
        expect(high).toBeGreaterThanOrEqual(0.8427007929497149);
        expect(high - low).toBeLessThan(1e-15);
    });
});
