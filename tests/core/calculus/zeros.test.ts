import { describe, expect, it } from 'vitest';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { toFunction } from '../../../src/core/calculus/numeric.ts';
import {
    singularPointsIn,
    TooManyZeros,
    zerosIn,
    type Zero,
} from '../../../src/core/calculus/zeros.ts';
import { term } from './arbitrary.ts';

const write = (zeros: readonly Zero[]): string =>
    zeros
        .map(({ exact, value }) => (exact === null ? value.toFixed(6) : formatTerm(exact)))
        .join('; ');

describe('zerosIn', () => {
    it.each([
        ['2x-3', -5, 5, '3/2'],
        ['x²-2', -5, 5, '−√(2); √(2)'],
        ['x²+1', -5, 5, ''],
        ['x²-2x+1', -5, 5, '1'],
        ['x^4-10x²+1', -9, 9, '−√(2) − √(3); √(2) − √(3); √(3) − √(2); √(2) + √(3)'],
        ['x³-3x+1', -5, 5, '-1.879385; 0.347296; 1.532089'],
        ['x³-π', -5, 5, '1.464592'],
        ['sin(x)', 0, 7, '0; π; 2·π'],
        ['tan(2x)', 0, 2, '0; π/2'],
        ['1+cos(x)', 0, 10, 'π; 3·π'],
        ['2sin(x)-1', 0, 4, 'π/6; (5·π)/6'],
        ['sin(x)+cos(x)', 0, 7, '(3·π)/4; (7·π)/4'],
        ['sin(x)+cos(x)+1', 0, 4, 'π'],
        ['sin(x)+2cos(x)+1', 0, 3, '2·arctan(3)'],
        ['3+sin(x)+cos(x)', 0, 9, ''],
        ['e^(2x)-3e^x+2', -5, 5, '0; ln(2)'],
        ['2^x-8', -5, 5, '3'],
        ['e^x+1', -5, 5, ''],
        ['ln(x)-1', 0, 9, 'e'],
        ['x·ln(x)', 0, 5, '0; 1'],
        ['√x-2', 0, 9, '4'],
        ['√x+2', 0, 9, ''],
        ['x^(1/3)·(x-1)²', -1, 5, '0; 1'],
        ['|x|-3', -5, 5, '−3; 3'],
        ['|x|+3', -5, 5, ''],
        ['arctan(x)-π/4', -5, 5, '1'],
        ['arctan(x)-2', -5, 5, ''],
        ['arctan(x)', -5, 5, '0'],
        ['cos²(x)-1/4', 0, 3.2, 'π/3; (2·π)/3'],
        ['cos(x)-2', 0, 9, ''],
        ['sin(x)-2', 0, 9, ''],
        ['tan(x)-1', 0, 7, 'π/4; (5·π)/4'],
        ['cos(x)-x', -3, 3, '0.739085'],
        ['cosh(x)', -5, 5, ''],
        ['arccos(x)', -1, 1, '1'],
        ['x^x-4', 1, 5, '2.000000'],
        ['(x²-1)³', -5, 5, '−1; 1'],
        ['1/x', -5, 5, ''],
        ['7', -5, 5, ''],
    ])('%s auf [%s, %s]: %s', (source, from, to, expected) => {
        const zeros = zerosIn(term(source), { from, to });
        expect(write(zeros)).toBe(expected);
        const f = toFunction(term(source));
        for (const { value } of zeros) {
            const y = f(value);
            if (!Number.isNaN(y)) expect(Math.abs(y)).toBeLessThan(1e-5);
        }
    });

    it('verweigert unüberschaubar viele Nullstellen', () => {
        expect(() => zerosIn(term('sin(x)'), { from: 0, to: 1e4 })).toThrow(TooManyZeros);
        expect(() => zerosIn(term('sin(x)'), { from: 0, to: Infinity })).toThrow(TooManyZeros);
        expect(() => zerosIn(term('cos(x)-x'), { from: 0, to: Infinity })).toThrow(TooManyZeros);
    });
});

describe('singularPointsIn', () => {
    it.each([
        ['1/(x²-1)', '−1; 1'],
        ['ln(x)/(x-1)', '0; 1'],
        ['√(4-x²)', '−2; 2'],
        ['tan(x)', '−π/2; π/2'],
        ['arcsin(2x)', '−1/2; 1/2'],
        ['x^x', '0'],
        ['x²+sin(x)', ''],
        ['e^(1/x)', '0'],
    ])('%s: %s', (source, expected) => {
        expect(write(singularPointsIn(term(source), { from: -3, to: 3 }))).toBe(expected);
    });
});
