import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { toExtendedFunction, toFunction } from '../../../src/core/calculus/numeric.ts';
import { valueAt } from '../../../src/core/calculus/precise.ts';
import { magnitudeOf, toScaledFunction } from '../../../src/core/calculus/scaled.ts';
import { constant, term } from './arbitrary.ts';

const TWO_OVER_ROOT_PI = 2 / Math.sqrt(Math.PI);
const EULER_GAMMA = 0.577_215_664_901_532_9;

const scaled = (source: string, x: number): number | null => toScaledFunction(term(source))(x);

/** Wert auf zwölf Stellen; `null` und `NaN` fallen auf. */
function expectClose(value: number | null, expected: number): void {
    expect(value).not.toBeNull();
    expect(Math.abs((value ?? NaN) / expected - 1)).toBeLessThan(1e-12);
}

describe('Funktionen winziger Argumente neben riesigen Faktoren', () => {
    // f(u)/u für u → 0 ist das erste Glied der Reihe.
    it.each([
        ['sin', 1],
        ['tan', 1],
        ['atan', 1],
        ['asin', 1],
        ['tanh', 1],
        ['sinh', 1],
        ['Si', 1],
        ['C', 1],
        ['erf', TWO_OVER_ROOT_PI],
        ['erfi', TWO_OVER_ROOT_PI],
    ])('%s(u) ist %d·u', (name, slope) => {
        for (const x of [200, 740, 746, 800, 5000]) {
            expectClose(scaled(`e^x·${name}(e^(-x))`, x), slope);
            expectClose(scaled(`x^x·${name}(-x^(-x))`, x), -slope);
        }
    });

    it.each([
        ['x^200·sin(1/x^200)', 50, 1],
        ['e^(3x)·S(e^(-x))', 400, Math.PI / 6],
        ['Ei(e^(-x))+x', 800, EULER_GAMMA],
        ['Ci(e^(-x))+x', 800, EULER_GAMMA],
        ['e^x·ln(1+e^(-x))/x', 0.5, Math.log1p(Math.exp(-0.5)) * 2 * Math.exp(0.5)],
        ['(e^x+cos(e^(-x)))/e^x', 800, 1],
        ['acos(e^(-x))', 800, Math.PI / 2],
        ['e^(sin(e^(-x))·e^x)', 800, Math.E],
    ])('%s bei %d', (source, x, expected) => {
        expectClose(scaled(source, x), expected);
    });
});

describe('Konstanten außerhalb der Gleitkommazahlen', () => {
    // Sollwerte aus den asymptotischen Reihen, mit 60 Stellen gerechnet
    it.each([
        ['x·e^1000/sinh(1000)', 2],
        ['x·e^1000/cosh(-1000)', 2],
        ['x·erfi(30)/e^900', 0.018_816_784_868_660_73],
        ['x·Ei(-1000)·e^1000', -9.990_019_940_238_806e-4],
        ['x·Ei(1200)/e^1200', 8.340_289_380_883_892e-4],
        ['x·(e^1000+1)/(e^995+1)', Math.exp(5)],
    ])('%s bei 1', (source, expected) => {
        expectClose(scaled(source, 1), expected);
        expectClose(toFunction(term(source))(1), expected);
    });

    it('haben eine Größe', () => {
        expect(magnitudeOf(constant('cosh(5000)'))).toBeCloseTo(7212.475_204_444_817, 8);
        expect(magnitudeOf(constant('erfi(100)'))).toBeCloseTo(14_419.480_876_778_9, 8);
        expect(magnitudeOf(constant('Ei(-3000)'))).toBeCloseTo(-4339.636_350_110_402, 8);
    });
});

describe('Ziffern, die nicht feststehen', () => {
    it.each([
        ['x^x/(x+1)^x', 1e13],
        ['√(1+e^(2x²))/e^(x²)', 1e9],
        ['(e^(e^x)+1)/(e^(1+e^x)+1)', 50],
        ['ln(e^(e^x)/(1+e^(e^(x-1))))', 1000],
        ['sin(e^x)', 800],
        ['sin(e^x)²·e^(e^(-x))', 800],
        ['(1-tanh(x))·e^(2x)', 400],
        ['e^x·ln(1+e^(-x))', 800],
        ['e^(x²)·(1-erf(x))', 30],
    ])('%s bei %d ist nicht erhältlich', (source, x) => {
        expect(scaled(source, x)).toBeNull();
        expect(toFunction(term(source))(x)).toBeNaN();
    });

    // Grenzwerte 1/e, 2, 1 und 1/(x·√π)·(1 − 1/(2x²) + 3/(4x⁴) − …)
    it.each([
        ['x^x/(x+1)^x', 1e13, Math.exp(-1)],
        ['(1-tanh(x))·e^(2x)', 400, 2],
        ['e^x·ln(1+e^(-x))', 800, 1],
        ['e^(x²)·(1-erf(x))', 30, 0.018_795_888_861_416_75],
    ])('mit mehr Stellen ist %s bei %d bekannt', (source, x, expected) => {
        expectClose(toExtendedFunction(term(source))(x), expected);
    });

    it('zählt eine unbekannte Schwingung nur, wo sie zählt', () => {
        expect(scaled('1+sin(e^x)/e^x', 800)).toBe(1);
        expect(scaled('sin(e^x)/e^(2x)', 800)).toBe(0);
        expect(scaled('e^x+sin(e^x)·e^x', 800)).toBeNull();
        expect(scaled('ln(2+sin(e^x))', 800)).toBeNull();
    });

    it('hält ein unsicheres Vorzeichen nicht für eine Definitionslücke', () => {
        // Das ist √(e^(u−20)), aber beide Schreibweisen von u sind auf mehr als e^(−20) unsicher.
        const [sum, factors] = ['10^8·√(x²+x)', '10^8·√x·√(x+1)'];
        const root = toScaledFunction(term(`√(e^(${sum})+e^(${sum}-20)-e^(${factors}))`));
        for (const x of [2, 3, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]) expect(root(x)).toBeNull();
    });

    it('liefert beim zweiten Aufruf an derselben Stelle dasselbe', () => {
        for (const source of ['sin(e^x)', 'ln(2+sin(e^x))']) {
            const wave = toScaledFunction(term(source));
            expect([wave(800), wave(800)]).toEqual([null, null]);
        }
        // Der wiederholte Teil hat hier selbst einen Zähler und einen Nenner jenseits von 10³⁰⁸.
        const part = 'x^200·(x+2)^200/(x+1)^400';
        for (const compile of [toScaledFunction, toFunction]) {
            const repeated = compile(term(`${part}+sin(${part})`));
            expectClose(repeated(10), 0.379_224_595_070_156_5);
            expectClose(repeated(10), 0.379_224_595_070_156_5);
        }
    });
});

describe('gerundete Nullen und starke Auslöschung', () => {
    it.each([
        ['(1-tanh(x))^(1/10)', 20],
        ['√(1-tanh(x))', 25],
        ['(1-erf(x))^(1/3)', 8],
        ['ln(1+e^(-x))^(1/10)', 60],
        ['(1-tanh(x))^x', 20],
        ['acos(tanh(x))·500000', 20],
        ['e^(-25)·(1-tanh(x))^(1/10)', 20],
        ['10^(-60)·(1-tanh(x))', 20],
        ['1-tanh(x)', 20],
        ['1/(1-tanh(x))', 20],
        ['cos(10^17·(1-tanh(x)))', 20],
        ['e^(800x)·sin(π·x)', 1],
        ['e^(100x)·tan(π·x)', 7],
        ['e^(800x)·cos(π·x/2)', 1],
        ['(1-x/√(x²+1))·x²', 1e7],
    ])('%s bei %d ist nicht erhältlich', (source, x) => {
        expect(scaled(source, x)).toBeNull();
    });

    it('zählen neben anderen Summanden', () => {
        // ln(1 + u)/u ist 1; der Summand fehlte sonst ohne Hinweis.
        expect(scaled('(e^(-2x)+ln(1+e^(-2x)))·e^(2x)', 400)).toBeNull();
        expect(scaled('1+(1-tanh(x))', 20)).toBe(1);
        expect(scaled('e^(1-tanh(x))', 30)).toBe(1);
        expect(scaled('1+sin(π·x)', 1)).toBe(1);
    });

    it('sind genau, wo sich ein Betrag ganz aufhebt', () => {
        expect(scaled('√(|sin(x)|-sin(x))', 1)).toBe(0);
        expect(scaled('√(|x·√2+1|-x·√2-1)', 3)).toBe(0);
        expectClose(scaled('√(|sin(x)|-sin(x))', 4), Math.sqrt(-2 * Math.sin(4)));
    });

    it('sind auch in zufälligen Termen nie falsch', async () => {
        const tiny = fc.oneof(
            fc.integer({ min: 1, max: 9 }).map((k) => `e^(-${k}x)`),
            fc.integer({ min: 2, max: 40 }).map((n) => `x^(-${n})`),
        );
        const cancelled = fc.oneof(
            tiny.map((u) => `(1-tanh(1/(${u})))`),
            tiny.map((u) => `(1-cos(${u}))`),
            tiny.map((u) => `(√(1+${u})-1)`),
            tiny.map((u) => `ln(1+${u})`),
            tiny.map((u) => `acos(1/(1+${u}))`),
            fc.constantFrom('(1-tanh(x))', '(1-erf(x))', '(√(x²+1)-x)', '(1-x/(x+1))'),
        );
        const height = fc.constantFrom('', '^2', '^(1/2)', '^(1/3)', '^(1/10)', '^(-1)');
        const factor = fc.constantFrom('1', 'e^x', 'e^(-25)', 'x^20', '10^(-40)', 'e^(2x)');
        const source = fc
            .tuple(cancelled, height, factor)
            .map(([part, power, other]) => `${part}${power}·${other}`);
        await fc.assert(
            fc.property(source, fc.constantFrom(1.5, 4.7, 12, 19.3, 41.3), (written, x) => {
                const parsed = term(written);
                const [value, expected] = [toScaledFunction(parsed)(x), valueAt(parsed, x)];
                if (value === null || expected === null || !Number.isFinite(expected)) return;
                const tolerance = Math.max(1e-8 * Math.abs(expected), 1e-300);
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(tolerance);
            }),
            { numRuns: 600 },
        );
    });
});

describe('genaue Exponenten', () => {
    it.each([
        ['(x^1000000000+1)^(1/3)/x^333333333', 2, Math.cbrt(2)],
        ['(e^x+1)/(e^(x-5)+1)', 700_000, Math.exp(5)],
        ['√(1+e^(2x²))/e^(x²)', 12_345.678, 1],
        ['sinh(x³)/cosh(x³)', -9876.543, -1],
        ['e^(x²/3)·e^(-x²/3)·x', 12_345.678, 12_345.678],
        ['erfi(x)/e^(x²)·x', 1e6, 1 / Math.sqrt(Math.PI)],
    ])('%s bei %d', (source, x, expected) => {
        expectClose(scaled(source, x), expected);
    });

    // Die Potenz im Nenner läuft unter, das Ergebnis nicht.
    it.each([
        ['(x/0.5)^2000', 0.5],
        ['(4x)^2000', 0.25],
        ['(8x)^800', 0.125],
    ])('hält eine untergelaufene Potenz nicht für null: %s bei %d', (source, x) => {
        expect(scaled(source, x)).toBe(1);
        expect(toFunction(term(source))(x)).toBe(1);
    });

    it('nimmt für kleine Argumente von erfi die Reihe', () => {
        // Sollwerte aus der Potenzreihe, mit 60 Stellen gerechnet
        expectClose(scaled('erfi(x)·e^1000/e^1000', 0.5), 0.614_952_094_696_511);
        expectClose(scaled('erfi(x)·e^1000/e^1000', -3), -1629.994_622_601_565_7);
        expectClose(scaled('erfi(x)·e^1000/e^1000', 14), 5.347_250_519_427_775e83);
    });
});

describe('Werte mit eigenem Exponenten', () => {
    const count = fc.integer({ min: 2, max: 900 });
    const tiny = fc.oneof(
        fc.integer({ min: 1, max: 40 }).map((k) => `e^(-${k}x)`),
        count.map((n) => `x^(-${n})`),
        fc.tuple(count, count).map(([d, n]) => `(1+x/${d})^(-${n})`),
        fc.constantFrom('e^(-x²)', 'x^(-x)', 'e^(-1000)', '10^(-400)'),
    );
    const name = fc.constantFrom(
        ...['sin', 'tan', 'atan', 'tanh', 'sinh', 'asin', 'erf', 'erfi', 'Si', 'C', 'S', 'cos'],
        ...['cosh', 'Ei', 'Ci', 'ln'],
    );
    const factor = fc.oneof(
        fc.tuple(name, tiny).map(([f, u]) => `${f}(${u})`),
        fc.tuple(name, tiny).map(([f, u]) => `${f}(x·${u})`),
        fc.tuple(tiny, tiny).map(([u, v]) => `√(${u}+${v})`),
        tiny.map((u) => `(1/(${u}))`),
        tiny.map((u) => `(3+1/(${u}))`),
        tiny,
    );
    const source = fc
        .array(factor, { minLength: 2, maxLength: 4 })
        .map((factors) => factors.join('·'));

    it('sind richtig oder nicht erhältlich', async () => {
        await fc.assert(
            fc.property(source, fc.constantFrom(1.5, 12, 41.3, 750.5, 3000), (written, x) => {
                const parsed = term(written);
                const [value, expected] = [toScaledFunction(parsed)(x), valueAt(parsed, x)];
                const isOpen = value === null || expected === null || Number.isNaN(expected);
                if (isOpen || value === expected) return;
                // Die genaue Rechnung nennt 0, was unter 2⁻⁶⁴ liegt und keine sicheren Ziffern hat.
                const tolerance = expected === 0 ? 2 ** -64 : 1e-9 * Math.abs(expected);
                // Die allerkleinsten Zahlen haben auch gerundet nicht alle Ziffern.
                expect(Math.abs(value - expected)).toBeLessThanOrEqual(Math.max(tolerance, 1e-300));
            }),
            { numRuns: 500 },
        );
    });
});
