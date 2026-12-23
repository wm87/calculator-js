import { describe, expect, it } from 'vitest';
import { convergenceAt, limitOf, type Location } from '../../../src/core/calculus/asymptotics.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { call, product, quotient, X, type Term } from '../../../src/core/calculus/term.ts';
import { constant, term } from './arbitrary.ts';

/** `∞`, `-∞` oder eine Stelle mit Seite wie `π/2-` */
function locate(source: string): Location {
    if (source.endsWith('∞')) return { type: 'infinity', sign: source === '∞' ? 1 : -1 };
    return {
        type: 'point',
        point: constant(source.slice(0, -1)),
        side: source.endsWith('+') ? 'above' : 'below',
    };
}

function limit(value: Term, at: string): string {
    const result = limitOf(value, locate(at));
    if (result.type === 'finite') return formatTerm(result.value);
    if (result.type === 'infinite') return result.sign > 0 ? '+∞' : '−∞';
    return result.type;
}

describe('limitOf', () => {
    it.each([
        ['sin(x)/x', '0+', '1'],
        ['x·ln(x)', '0+', '0'],
        ['(1-cos(x))/x²', '0+', '1/2'],
        ['(x-sin(x))/x³', '0-', '1/6'],
        ['(e^x-1-x)/x²', '0-', '1/2'],
        ['(√(1+x)-1)/x', '0+', '1/2'],
        ['(ln(1+x)-x)/x²', '0+', '−1/2'],
        ['(tan(x)-x)/x³', '0+', '1/3'],
        ['x^x', '0+', '1'],
        ['(1+1/x)^x', '∞', 'e'],
        ['√(x²+x)-x', '∞', '1/2'],
        ['x²·e^(-x)', '∞', '0'],
        ['ln(x)/x', '∞', '0'],
        ['e^x/x^5', '∞', '+∞'],
        ['x·sin(1/x)', '∞', '1'],
        ['sin(x)/x', '∞', '0'],
        ['arctan(x)', '-∞', '−π/2'],
        ['x·(π/2-arctan(x))', '∞', '1'],
        ['tanh(x)', '-∞', '−1'],
        ['ln|(x-1)/(x+1)|', '∞', '0'],
        ['(x²-1)/(x-1)', '1+', '2'],
        ['1/(x-1)', '1-', '−∞'],
        ['1/(x-1)', '1+', '+∞'],
        ['x/|x|', '0-', '−1'],
        ['e^(1/x)', '0-', '0'],
        ['e^(1/x)', '0+', '+∞'],
        ['tan(x)', 'π/2-', '+∞'],
        ['arcsin(x)', '1-', 'π/2'],
        ['arccos(x)', '-1+', 'π'],
        ['2^(-x)', '∞', '0'],
        ['x^(1/x)', '∞', '1'],
        ['sin(x)', '2+', 'sin(2)'],
        ['ln(x)', '0-', 'undefined'],
        ['√x', '0-', 'undefined'],
        ['arcsin(x)', '1+', 'undefined'],
        ['arcsin(x)', '3+', 'undefined'],
        ['sin(x)', '∞', 'unknown'],
        ['sin(1/x)', '0+', 'unknown'],
        ['x·(2+sin(x))', '∞', 'unknown'],
        ['e^(sin(x))', '∞', 'unknown'],
        ['ln(ln(x))', '∞', 'unknown'],
        ['tan(x)', '∞', 'unknown'],
    ])('%s für x → %s ist %s', (source, at, expected) => {
        expect(limit(term(source), at)).toBe(expected);
    });

    it.each([
        ['erf', '∞', '1'],
        ['erf', '-∞', '−1'],
        ['erfi', '∞', '+∞'],
        ['Si', '-∞', '−π/2'],
        ['Si', '0+', '0'],
        ['Ci', '∞', '0'],
        ['Ci', '0+', '−∞'],
        ['Ci', '-∞', 'undefined'],
        ['Ei', '-∞', '0'],
        ['Ei', '∞', '+∞'],
        ['Ei', '0-', '−∞'],
        ['S', '∞', '1/2'],
        ['C', '-∞', '−1/2'],
        ['C', '0+', '0'],
        ['erf', '1+', 'erf(1)'],
    ] as const)('kennt das Verhalten von %s für x → %s', (name, at, expected) => {
        expect(limit(call(name, X), at)).toBe(expected);
    });

    it('verrechnet Reihen von Integralfunktionen', () => {
        expect(limit(quotient(call('Si', X), X), '0+')).toBe('1');
        const difference = term('ln(x)');
        expect(limit(product(call('Ci', X), quotient(X, difference)), '0+')).toBe('0');
    });
});

describe('convergenceAt', () => {
    it.each([
        ['1/x²', '∞', '1/x^2'],
        ['1/x^1.01', '∞', '1/x^(101/100)'],
        ['1/(x·ln²(x))', '∞', '1/(x·ln(x)^2)'],
        ['e^(-x²)', '-∞', 'e^(−x^2)'],
        ['e^(-√x)', '∞', 'e^(−√(x))'],
        ['1/(1+x^4)', '-∞', '1/x^4'],
        ['1/√x', '0+', '1/√(x)'],
        ['ln(x)', '0+', 'ln(x)'],
        ['1/√(1-x²)', '1-', '1/√(2 − 2·x)'],
    ])('∫ %s konvergiert für x → %s', (source, at, leading) => {
        const result = convergenceAt(term(source), locate(at));
        expect(result.type).toBe('converges');
        expect('leading' in result && result.leading ? formatTerm(result.leading) : '').toBe(
            leading,
        );
    });

    it('erkennt absolut konvergente Schwingungen', () => {
        expect(convergenceAt(term('sin(x)/x²'), locate('∞'))).toEqual({
            type: 'converges',
            leading: null,
        });
    });

    it.each([
        ['1/x', '∞', 1],
        ['1/(x·ln(x))', '∞', 1],
        ['-1/x', '0+', -1],
        ['1/x', '0-', -1],
        ['1/(x-1)²', '1+', 1],
        ['tan(x)', 'π/2-', 1],
        ['1/ln(x)', '1+', 1],
        ['x²', '∞', 1],
    ])('∫ %s divergiert für x → %s', (source, at, sign) => {
        expect(convergenceAt(term(source), locate(at))).toMatchObject({ type: 'diverges', sign });
    });

    it.each([
        ['sin(x)/x', '∞', 'unknown'],
        ['√x', '0-', 'undefined'],
    ])('∫ %s für x → %s: %s', (source, at, type) => {
        expect(convergenceAt(term(source), locate(at)).type).toBe(type);
    });
});
