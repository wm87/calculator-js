import { describe, expect, it } from 'vitest';
import { differentiate } from '../../../src/core/calculus/differentiate.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { toExtendedFunction, toFunction } from '../../../src/core/calculus/numeric.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
} from '../../../src/core/calculus/reports.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { term } from './arbitrary.ts';

const result = (report: CalculusReport): string => toText(report.result).split(' dx')[1] ?? '';

describe('Überlauf ist keine Definitionslücke', () => {
    it.each([
        ['e^x', 1000, Infinity],
        ['-e^(x²)', 30, -Infinity],
        ['e^x/(1+e^x)', 1000, 1],
        ['ln(1+e^x)', 1000, 1000],
        ['√(x²+1)', 1e200, 1e200],
        ['x^200−x^199', 100, Infinity],
        ['1/x', 0, NaN],
        ['1/x²', 0, NaN],
        ['1/√x', 0, NaN],
        ['ln(x)', 0, NaN],
        ['ln(x)', -1, NaN],
        ['√x', -1, NaN],
        ['x^x', -1, NaN],
        ['x²', 3, 9],
    ])('%s bei x = %d ergibt %d', (source, x, expected) => {
        expect(toExtendedFunction(term(source))(x)).toBe(expected);
        const isPlain = Number.isFinite(toFunction(term(source))(x));
        if (isPlain) expect(toFunction(term(source))(x)).toBe(expected);
    });

    it('liefert schnell ausgewertet wie bisher NaN für beides', () => {
        expect(toFunction(term('e^x'))(1000)).toBeNaN();
        expect(toFunction(term('1/x'))(0)).toBeNaN();
        expect(toFunction(term('atan(1/x)'))(0)).toBeNaN();
    });
});

/** Code und Text der Meldung; leer, wenn die Rechnung gelingt */
function messageOf(action: () => unknown): string {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof CalculatorError ? `${error.code}: ${error.message}` : '';
    }
}

describe('Integrale mit großen Werten', () => {
    it.each([
        ['e^x', '0', '1000', ' = e^1000 − 1 ≈ 1.97007111402·10^434'],
        ['e^(1000x)', '0', '1', ' = e^1000/1000 − 1/1000 ≈ 1.97007111402·10^431'],
        ['e^(2x)', '0', '400', ' = e^800/2 − 1/2 ≈ 1.36318728606·10^347'],
        ['cosh(x)', '-800', '800', ' = 2·sinh(800) ≈ 2.72637457211·10^347'],
        ['e^(x²)', '0', '30', ' = (√(π)·erfi(30))/2 ≈ 1.2221487651·10^389'],
        ['x^200', '0', '100', ' = 10^402/201 ≈ 4.97512437811·10^399'],
        ['10^x', '0', '400', ' ≈ 4.34294481903·10^399'],
        ['x^1000', '0', '3', ' = 3^1001/1001 ≈ 3.96225020823·10^474'],
        ['x^10', '0', '10^40', ' = 10^440/11 ≈ 9.09090909091·10^438'],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const report = reportIntegral(source, from, to, null);
        expect(result(report)).toBe(expected);
        // ANS trägt den exakten Wert, auch wenn keine Gleitkommazahl zu ihm passt.
        expect(report.value).toEqual({ value: Infinity, exact: expect.anything() as unknown });
    });

    it.each([
        ['e^x/(1+e^x)', '1000', 999.3068528194401],
        ['e^x/(1+e^x)', '750', 749.3068528194401],
        ['e^x/(1+e^x)²', '1000', 0.5],
    ])('∫ %s von 0 bis %s bleibt harmlos', (source, to, expected) => {
        expect(reportIntegral(source, '0', to, null).value?.value).toBeCloseTo(expected, 10);
    });

    it('hält Auslöschung in riesigen Werten nicht für eine Definitionslücke', () => {
        const difference = 'cosh(x)²-sinh(x)²';
        expect(toExtendedFunction(term(difference))(830)).toBe(1);
        // Für Kurven wäre das zu teuer; dort bleibt die Stelle offen.
        expect(toExtendedFunction(term(difference), 'quick')(830)).toBeNaN();
        const integrate = (): unknown => reportIntegral(difference, '0', '1000', null);
        expect(messageOf(integrate)).not.toContain('definiert');
    });

    it('nennt den Grund, wenn auch die Stammfunktion fehlt', () => {
        expect(messageOf(() => reportIntegral('e^(x³)', '0', '20', null))).toBe(
            'overflow: Funktionswerte zu groß für die Integration',
        );
        expect(messageOf(() => reportIntegral('x', '0', '10^400', null))).toBe(
            'overflow: Integrationsgrenze zu groß',
        );
        // Echte Lücken bleiben welche.
        expect(messageOf(() => reportIntegral('√x', '-1', '1', null))).toContain('definiert');
        expect(messageOf(() => reportIntegral('ln(x)', '-2', '-1', null))).toContain('definiert');
    });
});

describe('Zwischenwerte außerhalb der Gleitkommazahlen', () => {
    // Sollwerte mit 300 und 560 Bit nachgerechnet
    it.each([
        ['1/((1+x/365)^120/2+1)', 5, 0.280995074771],
        ['1/(2(1+x/50)^(-400)+(1+x/100)^(-120))', 1, 3.29249735644],
        ['1/(x·(1+x/100)^(-400)+(1+x/10)^(-240))', 1, 53.524116875],
        ['(1+x/50)^300·(1-x/50)^(-400)', 1, 1229196.32],
        ['(1+x/365)^365·(1+x²/365)^300', 1, 6.1683203945],
        ['(x-20)^250/(x+20)^250', -1, 73523038221.7674],
        ['(x+7)^400/(x+8)^399/(x+9)', 1, 3.113390031e-21],
        ['1/ln(1+e^x)', 1000, 0.001],
        ['x·√(1+e^(2x))/e^x', 800, 800],
        ['e^x·e^x·e^(-x)·e^(-x)·x', 500, 500],
    ])('%s bei %d', (source, x, expected) => {
        for (const compile of [toFunction, toExtendedFunction]) {
            const value = compile(term(source))(x);
            expect(Math.abs(value / expected - 1)).toBeLessThan(1e-8);
            // Beim zweiten Mal kommt der Wert gemeinsamer Teile aus dem Speicher.
            expect(compile(term(source))(x)).toBe(value);
        }
    });

    it('integriert sie mit den richtigen Ziffern', () => {
        const integrals: readonly (readonly [string, string, string, string])[] = [
            ['1/((1+x/365)^120/2+1)', '0', '5', ' ≈ 2.35195210955'],
            ['1/(2·(1+x/10)^300+1)', '0', '2', ' ≈ 0.0135655030423'],
            ['1/(2(1+x/50)^(-400)+(1+x/100)^(-120))', '0', '1', ' ≈ 1.72038504676'],
            ['(1-x/365)^1000·(1+x/5000)^300', '-1', '1', ' ≈ 5.40501108615'],
        ];
        for (const [source, from, to, expected] of integrals) {
            expect(result(reportIntegral(source, from, to, null))).toBe(expected);
        }
    });
});

describe('Potenzen beiderseits der Grenze für ausgeschriebene Zahlen', () => {
    // Ab dem jeweils dritten Exponenten bleibt kⁿ als Potenz stehen.
    const cases = [
        [100, 4816],
        [256, 4000],
        [365, 3759],
        [5000, 2604],
    ].flatMap(([k = 0, first = 0]) =>
        Array.from({ length: 6 }, (_, index) => [k, first - 2 + index] as const),
    );

    it.each(cases)('x·(1+x/%d)^%d', (k, n) => {
        const source = `x·(1+x/${k})^${n}`;
        const slope = (x: number): number => (1 + x / k) ** (n - 1) * (1 + ((n + 1) * x) / k);
        const derivative = toText(reportDerivative(source, 1, null).result);
        expect(derivative).toMatch(/^f′\(x\) = /);
        expect(derivative.length).toBeLessThan(80);
        expect(result(reportAntiderivative(source, null))).not.toContain('keine Stammfunktion');
        const tangent = toText(reportTangent(source, '1', null).result);
        expect(tangent.length).toBeLessThan(120);
        const compiled = toFunction(differentiate(term(source)));
        expect(compiled(1) / slope(1)).toBeCloseTo(1, 9);
    });
});

describe('Tangenten mit großen Werten', () => {
    it.each([
        ['e^x', '1000', 'f(1000) ≈ 1.97007111402·10⁴³⁴'],
        ['x^1000', '10', 'f(10) ≈ 1·10¹⁰⁰⁰'],
        ['cosh(x)', '800', 'f(800) ≈ 1.36318728606·10³⁴⁷'],
        ['0.99^x', '200000', 'f(200000) ≈ 1.09375363653·10⁻⁸⁷³'],
        ['x^x', '5000', 'f(5000) ≈ 7.07981126105·10¹⁸⁴⁹⁴'],
        ['x²', '10^200', 'f(1·10²⁰⁰) ≈ 1·10⁴⁰⁰'],
    ])('%s bei x = %s nennt den Wert statt einer Lücke', (source, position, expected) => {
        expect(() => reportTangent(source, position, null)).toThrow(
            `Zahlen zu groß für eine exakte Tangente: ${expected}`,
        );
    });

    it('rechnet Steigungen trotz Auslöschung auf alle gezeigten Stellen', () => {
        // Reihe: f′(x) = −x/12 + x³/180 − …
        const steepness = reportTangent('(1-cos(x))/x²', '0,0001', null).value?.value ?? NaN;
        expect(steepness).toBeCloseTo(-1e-4 / 12 + 1e-12 / 180, 20);
    });
});
