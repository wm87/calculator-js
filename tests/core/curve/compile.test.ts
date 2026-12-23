import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { compileFunction } from '../../../src/core/curve/compile.ts';
import { createPlotFunction, splitExpressions } from '../../../src/core/curve/plot-function.ts';

const messageOf = (action: () => unknown): string => {
    try {
        action();
        return '';
    } catch (error) {
        return error instanceof Error ? error.message : '';
    }
};

describe('compileFunction', () => {
    it.each([
        ['floor(x)', -1.5, -2],
        ['ceil(x)', 1.2, 2],
        ['round(x)', 2.5, 3],
        ['sign(x)', -3, -1],
        ['sgn x', 4, 1],
        ['cbrt(x)', -8, -2],
        ['x mod 3', -1, 2],
        ['7 % x', 4, 3],
        ['max(x; 1; 2)', 0, 2],
        ['min(x, 1)', 5, 1],
        ['log(x)', 1000, 3],
        ['lg(x)', 100, 2],
        ['log(x; 2)', 8, 3],
        ['log10(x)', 1000, 3],
        ['log2(x)+floor(0)', 8, 3],
        ['1/2x', 4, 2],
        ['2x²', 3, 18],
        ['x³', 2, 8],
        ['2π', 0, 2 * Math.PI],
        ['pi·e', 0, Math.PI * Math.E],
        ['x(x+1)', 2, 6],
        ['(x+1)(x-1)', 3, 8],
        ['2sin(x)', 1, 2 * Math.sin(1)],
        ['sin x + 1', 1, Math.sin(1) + 1],
        ['sin⁻¹(x)', 1, Math.PI / 2],
        ['arctan(x)', 1, Math.PI / 4],
        ['√(x)×2÷4−1', 16, 1],
        ['√x', 9, 3],
        ['|x-3|', 1, 2],
        ['-x^2', 3, -9],
        ['2^-x', 2, 0.25],
        ['2^x^2', 2, 16],
        ['+x', 5, 5],
        ['cot(x)·tan(x)', 1, 1],
        ['sec(x)·cos(x)', 1, 1],
        ['csc(x)·sin(x)', 1, 1],
        ['1E2x', 2, 200],
        ['.5x', 4, 2],
    ])('%s bei x = %d', (source, x, expected) => {
        expect(compileFunction(source)(x)).toBeCloseTo(expected, 10);
    });

    it('rechnet mit ANS', () => {
        expect(compileFunction('ans·x', 4)(3)).toBe(12);
        expect(messageOf(() => compileFunction('ans'))).toBe('ANS ist noch nicht verfügbar');
    });

    it.each([
        ['', 'Ausdruck unvollständig'],
        ['x+', 'Ausdruck unvollständig'],
        ['(x', 'Ausdruck unvollständig'],
        ['x)', 'Nicht lesbar ab „)“'],
        ['foo(x)', 'Unbekannter Name „foo“. Die Variable heißt x.'],
        ['x+y', 'Unbekannter Name „y“. Die Variable heißt x.'],
        ['max(x)', 'max braucht mindestens 2 Argumente'],
        ['floor(x; 2)', 'floor braucht ein Argument'],
        ['floor⁻¹(x)', 'Unbekannter Name „afloor“'],
        ['('.repeat(150), 'Ausdruck zu tief verschachtelt'],
    ])('„%s“ → %s', (source, expected) => {
        expect(messageOf(() => compileFunction(source))).toBe(expected);
    });

    it('liest gemeinsame Schreibweisen wie der exakte Kern', async () => {
        const sources = ['2x²−3x+1', 'sin(2x)/x', 'e^(-x²)', '|x|·√(x²+1)', 'ln(x²+1)', '3^x'];
        await fc.assert(
            fc.property(
                fc.constantFrom(...sources),
                fc.double({ min: -5, max: 5, noNaN: true }),
                (source, x) => {
                    fc.pre(Math.abs(x) > 1e-3);
                    const [a, b] = [
                        compileFunction(source)(x),
                        createPlotFunction(source).value(x),
                    ];
                    expect(Math.abs(a - b)).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(a)));
                },
            ),
        );
    });
});

describe('splitExpressions', () => {
    it('trennt an Semikolon und Zeilenende, aber nicht in Klammern', () => {
        expect(splitExpressions(' x ;\n x^2;; ')).toEqual(['x', 'x^2']);
        expect(splitExpressions('max(x; 1); log(x; 2)')).toEqual(['max(x; 1)', 'log(x; 2)']);
        expect(splitExpressions('(x\nx²')).toEqual(['(x', 'x²']);
        expect(() => splitExpressions('1;2;3;4;5;6')).toThrow('Höchstens 5');
    });
});

describe('createPlotFunction', () => {
    it('entfernt die Benennung und liefert exakte Ableitungen', () => {
        const plot = createPlotFunction('f(x) = x³');
        expect(plot.source).toBe('x³');
        expect([plot.value(2), plot.slope(2), plot.curvature(2)]).toEqual([8, 12, 12]);
        expect(createPlotFunction('y=x').value(7)).toBe(7);
        expect(createPlotFunction('ans·x', 3).value(2)).toBe(6);
    });

    it('beachtet Definitionslücken, die sich wegkürzen', () => {
        const plot = createPlotFunction('(x²-1)/(x-1)');
        expect(plot.value(1)).toBeNaN();
        expect(plot.slope(1)).toBeNaN();
        expect(plot.isAllowed(1)).toBe(false);
        expect(plot.value(2)).toBe(3);
        expect(createPlotFunction('√(x)').value(-1)).toBeNaN();
        expect(createPlotFunction('asin(x)').value(2)).toBeNaN();
    });

    it('kennt Logarithmen zu jeder Basis exakt', () => {
        const plot = createPlotFunction('log(x; 2) + log(log(100; 10); 3)');
        expect(plot.exact).not.toBeNull();
        expect(plot.value(8)).toBeCloseTo(3 + Math.log(2) / Math.log(3), 12);
        expect(createPlotFunction('log(0,1·x)').value(100)).toBeCloseTo(1, 12);
        expect(createPlotFunction('log(x)').value(1000)).toBeCloseTo(3, 12);
        // Als log(10·x) gelesen, wäre das Ergebnis falsch und niemand würde es bemerken.
        expect(createPlotFunction('log10(x)').value(1000)).toBeCloseTo(3, 12);
        expect(createPlotFunction('2log2(x)').value(8)).toBeCloseTo(6, 12);
        expect(createPlotFunction('x·lg(log(x,2))').value(1024)).toBeCloseTo(1024, 9);
        expect(createPlotFunction('log 10x').value(10)).toBeCloseTo(10, 12);
        expect(() => createPlotFunction('log(x')).toThrow('unvollständig');
    });

    it('nähert Ableitungen an, wo es keinen exakten Term gibt', () => {
        const plot = createPlotFunction('max(x²; 1)');
        expect(plot.exact).toBeNull();
        expect(plot.slope(3)).toBeCloseTo(6, 6);
        expect(plot.curvature(3)).toBeCloseTo(2, 4);
        expect(plot.isAllowed(0)).toBe(true);
        expect(createPlotFunction('floor(ln(x))').isAllowed(-1)).toBe(false);
    });
});
