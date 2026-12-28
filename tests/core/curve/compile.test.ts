import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { fresnelC, fresnelS } from '../../../src/core/calculus/special-functions.ts';
import { integer } from '../../../src/core/calculus/term.ts';
import { discuss } from '../../../src/core/curve/discussion.ts';
import { CalculatorError } from '../../../src/core/errors.ts';
import { createPlotFunction, splitExpressions } from '../../../src/core/curve/plot-function.ts';
import { reportDiscussion, rowToText } from '../../../src/core/curve/report.ts';
import { compileFunction, evaluate } from '../float.ts';
import { messageOf } from '../messages.ts';

const valueOrNaN = (compute: () => number): number => {
    try {
        return compute();
    } catch (error) {
        if (error instanceof CalculatorError) return NaN;
        throw error;
    }
};

describe('compileFunction', () => {
    it.each([
        ['floor(x)', -1.5, -2],
        ['ceil(x)', 1.2, 2],
        ['round(x)', 2.5, 3],
        ['round(x)', -2.5, -3],
        ['round(x)', -0.5, -1],
        ['sign(x)', -3, -1],
        ['sgn x', 4, 1],
        ['cbrt(x)', -8, -2],
        ['x mod 3', -1, 2],
        ['7 % x', 4, 0.28],
        ['20%(x+1)', 6, 1.4],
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

    // Teile ohne x rechnet der exakte Kern; erst mit x zeigt sich die eigene Rechnung.
    it.each([
        ...['C', 'Ci', 'Ei', 'S', 'Si', 'abs', 'acos', 'acosh', 'asin', 'asinh', 'atan', 'atanh'],
        ...['cbrt', 'ceil', 'cos', 'cosh', 'cot', 'csc', 'erf', 'erfi', 'exp', 'floor', 'lg', 'ln'],
        ...['log2', 'round', 'sec', 'sign', 'sin', 'sinh', 'sqrt', 'tan', 'tanh'],
    ])('%s(x) hat dieselben Werte wie in STD', (name) => {
        const f = compileFunction(`${name}(x)`);
        let count = 0;
        for (const x of [-2.5, -0.75, 0.25, 0.75, 1.5, 6]) {
            // S( und C( heißen nur in Funktionstermen so.
            const call = name === 'S' ? fresnelS(x) : name === 'C' ? fresnelC(x) : null;
            const expected =
                call ?? valueOrNaN(() => evaluate(`${name}(${x})`, { angleUnit: 'RAD' }));
            if (Number.isNaN(expected)) {
                expect(f(x), String(x)).toBeNaN();
            } else {
                expect(f(x), String(x)).toBeCloseTo(expected, 12);
                count += 1;
            }
        }
        expect(count).toBeGreaterThan(1);
    });

    it.each([
        ['x!', 5, 120],
        ['x nCr 2', 5, 10],
        ['x nPr 2', 5, 20],
        ['ggT(x; 18)', 12, 6],
        ['kgV(4; x)', 6, 12],
        ['x°', 180, Math.PI],
        ['x%', 5, 0.05],
        ['1/(9^9^9)+x', 3, 3],
        ['Ans/10^399·x', 2, 20],
    ])('%s bei x = %d ist %d', (source, x, expected) => {
        const ans = { value: Infinity, exact: integer(10n ** 400n) };
        expect(compileFunction(source, ans)(x)).toBeCloseTo(expected, 12);
    });

    it('rechnet mit ANS', () => {
        expect(compileFunction('ans·x', { value: 4, exact: null })(3)).toBe(12);
        const tooLarge = { value: Infinity, exact: integer(10n ** 400n) };
        expect(messageOf(() => compileFunction('ans', tooLarge))).toBe(
            'ANS ist noch nicht verfügbar',
        );
        expect(messageOf(() => compileFunction('ans'))).toBe('ANS ist noch nicht verfügbar');
    });

    it.each([
        ['', 'Ausdruck unvollständig'],
        ['x+', 'Ausdruck unvollständig'],
        ['(x', 'Ausdruck unvollständig'],
        ['x)', 'Schließende Klammer ohne Gegenstück'],
        ['foo(x)', 'Unbekannter Name „foo“. Die Variable heißt x.'],
        ['x+y', 'Unbekannter Name „y“. Die Variable heißt x.'],
        ['max(x)', 'max braucht mindestens 2 Argumente'],
        ['floor(x; 2)', 'floor nimmt nur ein Argument'],
        ['floor⁻¹(x)', 'floor⁻¹ wird nicht unterstützt'],
        ['1E999', 'Zahl zu groß'],
        // Als 0 gerechnet wäre das überall 0.
        ['1E-400·floor(x)', 'Zahl zu klein'],
        ['floor(x)+0,001E-306', 'Zahl zu klein'],
        ['('.repeat(250), 'Ausdruck zu lang'],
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

describe('Stellen ohne Wert', () => {
    // An einem Pol liefert JavaScript ±∞, und die äußere Rechnung machte daraus wieder eine Zahl.
    it.each([
        'max(1/(1+1/x); -9)',
        'max(arctan(1/x); -2)',
        'max(tanh(1/x); -2)',
        'max(tanh(cot(x)); -2)',
        'max(1/csc(x); -2)',
        'max(e^(ln(x)); -1)',
        'max(1/ln(x); -9)',
        'max(1/lg(x); -9)',
        'max(1/log(x; 3); -9)',
        'max(1/log(2; x); -9)',
        'max(ln(x); -3)',
        'min(1/x²; 5)',
        'min(x^(-2); 5)',
        'max(x^0; 0)',
        'max((1/x)^0; 0)',
        'max(1/atanh(x+1); -9)',
        'max(1/Ei(x); -9)',
        'max(1/Ci(x); -9)',
        'max(5 mod x; -9)',
        'max(ggT(12; floor(x)+1/2); -9)',
        'max((floor(x)+1/2)!; -9)',
    ])('%s hat bei 0 keinen Wert', (source) => {
        expect(createPlotFunction(source).value(0)).toBeNaN();
        expect(createPlotFunction(source).isAllowed(0)).toBe(false);
    });

    it.each([
        // Hier ist nur die Gleitkommazahl null, nicht der Nenner.
        ['max(1/(1+1/e^(-x²)); -1)', 30, 0],
        ['max(1/(1+1/10^(-x²)); -1)', 30, 0],
        ['max(1/(1+1/((-10)^(-401))); x)', 0, 0],
        ['max(e^(-x²); -1)', 40, 0],
        ['max(arctan(e^x); 0)', 1000, Math.PI / 2],
        ['max(floor(x)!; 0)', 5.5, 120],
        ['max(5 nCr floor(x); 0)', 2.5, 10],
    ])('%s bei x = %d ist %d', (source, x, expected) => {
        expect(createPlotFunction(source).value(x)).toBeCloseTo(expected, 12);
    });

    it('behauptet in der Kurvendiskussion nichts über solche Stellen', () => {
        for (const source of ['max(1/(1+1/x); -9)', 'max(arctan(1/x); -2)', 'max(ln(x); -3)']) {
            const discussion = discuss(createPlotFunction(source), { from: -3, to: 3 });
            const rows = reportDiscussion(discussion).flatMap((section) => section.rows);
            const text = rows.map(rowToText).join('\n');
            expect(text, source).not.toBe('');
            expect(text, source).not.toMatch(/f\(0\) =|N\(0 \|/);
        }
        // Prozente sind Zahlen, und die Gerade hat genau eine Nullstelle.
        expect(createPlotFunction('20%(x+1)').exact).not.toBeNull();
        expect(discuss(createPlotFunction('20%(x+1)'), { from: -10, to: 10 }).zeros).toHaveLength(
            1,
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
        expect(createPlotFunction('ans·x', { value: 3, exact: null }).value(2)).toBe(6);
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

    it.each([
        ['(-2)^x', 264],
        ['(-1)^x', 9],
        ['0^x', 8],
        ['x!', 40_328],
        ['x nCr 2', 36],
        ['ggT(x; 6)', 10],
        ['∛(x)', 10],
        ['Ans', 15],
    ])('liest %s und floor(x) in jeder Reihenfolge', (summand, expected) => {
        const ans = { value: 7, exact: integer(7) };
        for (const source of [`${summand}+floor(x)`, `floor(x)+${summand}`]) {
            expect(createPlotFunction(source, ans).value(8), source).toBeCloseTo(expected, 10);
        }
    });

    // Mit Gleitkommazahlen kämen 434, 0,1, 0 und kein Wert heraus.
    it.each([
        ['floor(4,35·100)', 435],
        ['0,3 mod 0,1', 0],
        ['10^20 mod 3', 1],
        ['200!/199!', 200],
    ])('rechnet %s auch neben floor(x) exakt', (fixed, expected) => {
        expect(createPlotFunction(`${fixed}+floor(x)`).value(8)).toBe(expected + 8);
        expect(createPlotFunction(`max(${fixed}; floor(x)−9)`).value(8)).toBe(expected);
    });

    it.each([
        ['1/0', 'Division durch null'],
        ['ln(0)', 'Logarithmus nur für Werte > 0'],
        ['ggT(1,5; 2)', 'ggT nur für ganze Zahlen'],
    ])('meldet %s auch neben floor(x)', (summand, message) => {
        expect(() => createPlotFunction(`${summand}+floor(x)`)).toThrow(message);
        expect(() => createPlotFunction(`floor(x)+${summand}`)).toThrow(message);
        expect(() => createPlotFunction(`x+${summand}`)).toThrow(message);
    });

    it('zeichnet tief geschachtelte Terme ohne ihre ausufernden Ableitungen', () => {
        const plot = createPlotFunction(`${'sin('.repeat(49)}x${')'.repeat(49)}`);
        expect(plot.exact).toBeNull();
        let [value, slope] = [1.5, 1];
        for (let depth = 0; depth < 49; depth += 1) {
            slope *= Math.cos(value);
            value = Math.sin(value);
        }
        expect(plot.value(1.5)).toBeCloseTo(value, 12);
        expect(plot.slope(1.5)).toBeCloseTo(slope, 9);
        // Die Bedingungen des Terms gelten weiter.
        const roots = createPlotFunction(`${'√(1+'.repeat(49)}x${')'.repeat(49)}`);
        expect(roots.isAllowed(-1)).toBe(true);
        expect(roots.isAllowed(-1.5)).toBe(false);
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
