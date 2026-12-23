import { describe, expect, it } from 'vitest';
import {
    analyzePlot,
    createPlotFunction,
    parsePlotExpressions,
} from '../../src/core/plot-analysis.ts';

const xs = (points: readonly { readonly x: number }[]): number[] =>
    points.map(({ x }) => Number(x.toFixed(4)) || 0).sort((a, b) => a - b);

describe('createPlotFunction', () => {
    it.each([
        ['log(x)', 100, 2],
        ['ln(x)', Math.E, 1],
        ['log(x, 2)', 8, 3],
        ['log10(x)', 1000, 3],
        ['1/2x', 4, 2],
        ['2x²', 3, 18],
        ['2π', 0, 2 * Math.PI],
        ['x(x+1)', 2, 6],
        ['(x+1)(x-1)', 3, 8],
        ['2sin(x)', 1, 2 * Math.sin(1)],
        ['sin⁻¹(x)', 1, Math.PI / 2],
        ['√(x)×2÷4−1', 16, 1],
        ['1e2x', 2, 200],
        ['5 mod x', 3, 2],
        ['f(x) = x^3', 2, 8],
        ['y=x', 7, 7],
    ])('%s bei x = %d', (source, x, expected) => {
        expect(createPlotFunction(source)(x)).toBeCloseTo(expected, 10);
    });

    it('liefert außerhalb des Definitionsbereichs null', () => {
        expect(createPlotFunction('√(x)')(-1)).toBeNull();
        expect(createPlotFunction('1/x')(0)).toBeNull();
    });

    it('meldet unlesbare und unbekannte Ausdrücke', () => {
        expect(() => createPlotFunction('sin(')).toThrow('nicht lesbar');
        expect(() => createPlotFunction('x+foo')).toThrow('„foo“');
        expect(() => createPlotFunction('bar(x)')).toThrow('„bar“');
    });
});

describe('parsePlotExpressions', () => {
    it('trennt an Semikolon und Zeilenumbruch und begrenzt die Anzahl', () => {
        expect(parsePlotExpressions(' x ;\n x^2;; ')).toEqual(['x', 'x^2']);
        expect(() => parsePlotExpressions('1;2;3;4;5;6')).toThrow('Höchstens 5');
    });
});

describe('analyzePlot', () => {
    it('findet Extrema und Nullstellen von sin(x)', () => {
        const { extrema, roots } = analyzePlot('sin(x)', -4, 4);
        expect(xs(extrema.filter(({ kind }) => kind === 'maximum'))).toEqual([1.5708]);
        expect(xs(extrema.filter(({ kind }) => kind === 'minimum'))).toEqual([-1.5708]);
        expect(xs(roots)).toEqual([-3.1416, 0, 3.1416]);
        expect(roots.every(({ kind }) => kind === 'sign-change')).toBe(true);
    });

    it.each(['x^2', '(x-0.123)^2', 'cos(x)-1'])(
        'erkennt die Berühr-Nullstelle von %s',
        (source) => {
            const { roots } = analyzePlot(source, -3, 3);
            expect(roots).toHaveLength(1);
            expect(roots[0]?.kind).toBe('touch');
        },
    );

    it('hält ein Minimum knapp über null nicht für eine Nullstelle', () => {
        expect(analyzePlot('x^2+0.001', -5, 5).roots).toHaveLength(0);
    });

    it('unterscheidet Sattelpunkt und flaches Extremum', () => {
        const cubic = analyzePlot('x^3', -4, 4);
        expect(xs(cubic.saddlePoints)).toEqual([0]);
        expect(cubic.extrema).toHaveLength(0);

        const quartic = analyzePlot('x^4', -4, 4);
        expect(quartic.saddlePoints).toHaveLength(0);
        expect(quartic.extrema).toHaveLength(1);
        expect(quartic.extrema[0]?.kind).toBe('minimum');
    });

    it('meldet Pole und Sprünge statt falscher Nullstellen', () => {
        const pole = analyzePlot('1/x', -5, 5);
        expect(xs(pole.discontinuities)).toEqual([0]);
        expect(xs(analyzePlot('1/x', -5, 5.3).discontinuities)[0]).toBeCloseTo(0, 1);
        expect(pole.roots).toHaveLength(0);

        const jump = analyzePlot('100 sign(x-0.01)', -5, 5);
        expect(jump.discontinuities.some(({ type }) => type === 'jump')).toBe(true);
        expect(jump.roots).toHaveLength(0);
    });

    it('liefert Randwerte und erkennt leere Definitionsbereiche', () => {
        const line = analyzePlot('2x', -1, 3);
        expect([line.minimum?.y, line.maximum?.y]).toEqual([-2, 6]);
        expect(analyzePlot('√(x)', -5, -1).minimum).toBeNull();
        expect(analyzePlot('0x', -1, 1).roots).toHaveLength(0);
    });

    it.each([
        [5, 5],
        [5, -5],
        [NaN, 1],
    ])('lehnt das Intervall [%d, %d] ab', (start, end) => {
        expect(() => analyzePlot('x', start, end)).toThrow('Intervall');
    });
});
