import { describe, expect, it } from 'vitest';
import { condenseLogarithms } from '../../../src/core/calculus/logarithms.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { simplify } from '../../../src/core/calculus/simplify.ts';
import { term } from './arbitrary.ts';

describe('simplify', () => {
    it.each([
        ['3sin²(x)+3cos²(x)', '3'],
        ['x·sin²(2x)+x·cos²(2x)+1', 'x + 1'],
        ['1-sin²(x)', 'cos(x)^2'],
        ['x²-x²·cos²(x)', 'x^2·sin(x)^2'],
        ['sin(x)³/cos(x)³', 'tan(x)^3'],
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
