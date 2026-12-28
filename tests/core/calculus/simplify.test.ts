import { describe, expect, it } from 'vitest';
import { condenseLogarithms } from '../../../src/core/calculus/logarithms.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { leastOf, simplify } from '../../../src/core/calculus/simplify.ts';
import { add, rational, ZERO } from '../../../src/core/exact/rational.ts';
import { term } from './arbitrary.ts';

describe('simplify', () => {
    it.each([
        ['3sin²(x)+3cos²(x)', '3'],
        ['x·sin²(2x)+x·cos²(2x)+1', 'x + 1'],
        ['1-sin²(x)', 'cos(x)^2'],
        ['x²-x²·cos²(x)', 'x^2·sin(x)^2'],
        ['sin(x)³/cos(x)³', 'tan(x)^3'],
        ['cos(x)/sin(x)', 'cos(x)/sin(x)'],
        ['cos(x)²/sin(x)²', 'cos(x)^2/sin(x)^2'],
        ['1/tan(x)', '1/tan(x)'],
        ['(x²-1)/(x-1)', 'x + 1'],
        ['1/(x+1)+x/(x+1)²', '(2·x + 1)/(x + 1)^2'],
        ['(x+1)²-x²', '2·x + 1'],
        ['x²·e^x+2x·e^x', 'x·(x + 2)·e^x'],
        ['x³+x', 'x^3 + x'],
        ['7', '7'],
    ])('%s = %s', (source, expected) => {
        expect(formatTerm(simplify(term(source)))).toBe(expected);
    });
});

describe('leastOf', () => {
    it('unterscheidet auch Brüche, die als Gleitkommazahlen gleich wären', () => {
        const tiny = rational(1n, 10n ** 400n);
        const [half, more] = [rational(1n, 2n), add(rational(1n, 2n), tiny)];
        expect(leastOf([tiny, ZERO])).toEqual(ZERO);
        expect(leastOf([ZERO, tiny])).toEqual(ZERO);
        expect(leastOf([more, half])).toEqual(half);
        expect(leastOf([])).toEqual(ZERO);
    });
});

describe('condenseLogarithms', () => {
    it.each([
        ['ln(3)-ln(2)', 'ln(3/2)'],
        ['ln|x-1|/2-ln|x+1|/2', 'ln|(x − 1)/(x + 1)|/2'],
        ['x+ln(x²+1)-ln(x²+2)', 'x + ln((x^2 + 1)/(x^2 + 2))'],
        ['ln(x)+2ln(x+1)', 'ln(x) + 2·ln(x + 1)'],
        ['-ln(x)', '−ln(x)'],
    ])('%s = %s', (source, expected) => {
        expect(formatTerm(condenseLogarithms(term(source)))).toBe(expected);
    });
});
