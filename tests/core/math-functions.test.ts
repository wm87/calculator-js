import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { CalculatorError } from '../../src/core/errors.ts';
import type { AngleUnit } from '../../src/core/expression/evaluator.ts';
import { evaluate } from './float.ts';

const errorOf = (source: string): string => {
    try {
        return String(evaluate(source));
    } catch (error) {
        return error instanceof CalculatorError ? `${error.code}: ${error.message}` : '';
    }
};

describe('Winkelfunktionen in Gleitkomma', () => {
    // tan(90° − δ) = cot δ für ein δ, mit dem sich alle Winkel genau darstellen lassen
    const steep = 1 / Math.tan((2 ** -20 * Math.PI) / 180);
    it.each([
        ['tan(90−2^(-20))', 'DEG', steep],
        ['tan(270−2^(-20))', 'DEG', steep],
        ['tan(−90+2^(-20))', 'DEG', -steep],
        ['sec(90−2^(-20))', 'DEG', steep],
        ['cot(2^(-20))', 'DEG', steep],
        ['sin(360000+2^(-20))', 'DEG', 1 / steep],
        ['tan(100−2^(-20))', 'GON', steep / 0.9],
        ['sin(1E16)', 'RAD', 0.7796880066069788],
        ['sin(1E22)', 'RAD', -0.8522008497671888],
        ['tan(1E16)', 'RAD', -1.2451734357184063],
    ] as const)('%s in %s', (source, angleUnit, expected) => {
        expect(Math.abs(evaluate(source, { angleUnit }) / expected - 1)).toBeLessThan(1e-14);
    });

    it('erfüllt sin² + cos² = 1 für jedes Argument', async () => {
        const size = fc.double({ min: -1e18, max: 1e18, noNaN: true });
        const unit = fc.constantFrom<AngleUnit>('DEG', 'RAD', 'GON');
        await fc.assert(
            fc.property(size, unit, (value, angleUnit) => {
                const options = { angleUnit, ans: value };
                expect(evaluate('sin(ans)²+cos(ans)²', options)).toBeCloseTo(1, 14);
            }),
        );
    });

    it.each([
        ['sin(1800)', 0],
        ['cos(3690)', 0],
        ['sin(330)', -0.5],
        ['cos(-240)', -0.5],
        ['tan(-135)', 1],
        ['tan(315)', -1],
        ['cos(10^17·9)', 1],
    ])('trifft besondere Winkel genau: %s = %d', (source, expected) => {
        expect(evaluate(source)).toBe(expected);
    });
});

describe('Überlauf in Gleitkomma', () => {
    it.each([
        ['10^400', 'overflow: Ergebnis zu groß'],
        ['10^400/10^399', 'overflow: Zwischenergebnis zu groß'],
        ['10^400−10^400', 'overflow: Zwischenergebnis zu groß'],
        ['0×(10^400)', 'overflow: Zwischenergebnis zu groß'],
        ['171!/170!', 'overflow: Zwischenergebnis zu groß'],
        ['ln(-(10^400))', 'overflow: Zwischenergebnis zu groß'],
        ['√(-1)', 'domain: Nicht definiert'],
        ['√(-1)^0', 'domain: Nicht definiert'],
        ['acosh(0)⁰', 'domain: Nicht definiert'],
        ['atanh(1)', 'domain: Nicht definiert'],
        ['ggT(2^64; 6)', 'overflow: Zahl zu groß für ggT'],
        ['ggT(1.5; 6)', 'domain: ggT nur für ganze Zahlen'],
        ['(2^60) nCr 2', 'overflow: Zahl zu groß für nCr'],
        ['(-2) nPr 2', 'domain: nPr nur für ganze Zahlen ≥ 0'],
    ])('%s meldet „%s“', (source, expected) => {
        expect(errorOf(source)).toBe(expected);
    });
});
