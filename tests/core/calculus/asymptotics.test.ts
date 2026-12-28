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
        ['1/sin(x/2)', '0+', '+∞'],
        ['tan(x/2)', 'π-', '+∞'],
        ['x/(e^(x/100)-1)', '0+', '100'],
        ['e^(-30)/x', '0-', '−∞'],
        ['x/10^12', '∞', '+∞'],
        ['(√2-7/5)·x', '∞', '+∞'],
        ['(√2·√3-√6)·x+1', '∞', '1'],
        // Der Faktor ist −7,5·10⁻¹³ neben Summanden der Größe 2,6·10¹⁷.
        ['(e^(π·√163)-262537412640768744)·x', '∞', '−∞'],
        ['(√(10^20+1)-10^10)·x', '∞', '+∞'],
        ['(√2+√3-√(5+2√6))·x+1', '∞', '1'],
        ['(sin(1)²+cos(1)²-1)·x+2', '∞', '2'],
        ['cos(10^6)·x', '∞', '+∞'],
        ['ln(1+10^(-12))·x', '∞', '+∞'],
        ['(1-2/√5)^3·x', '∞', '+∞'],
        ['arcsin(10^(-12))·x', '∞', '+∞'],
        ['cosh(3)·x', '∞', '+∞'],
        ['x^√2', '∞', '+∞'],
        ['x^(-π)', '∞', '0'],
        ['x^π·ln(x)', '0+', '0'],
        ['x^π/x³', '∞', '+∞'],
        ['x^(√2+1)/x^(1+√2)', '∞', '1'],
        ['(1+x^√2)^(1/√2)/x', '∞', '1'],
        ['ln(x)^π/x', '∞', '0'],
        ['e^(x^√2)/e^(2x)', '∞', '+∞'],
        ['e^(π·ln(x)-√2·ln(x))/x²', '∞', '0'],
        ['tanh(tan(x))/(x-1)', '1-', '−∞'],
        ['cosh(x)', '1+', 'cosh(1)'],
        ['sinh(x)/x', '0+', '1'],
        ['tanh(1/x)', '0-', '−1'],
        ['√(sin(x)²)/x', '0+', '1'],
        ['arcsin(cos(x))', '0+', 'π/2'],
        ['ln(x)', '0-', 'undefined'],
        ['√(cos(x)-1)', '0+', 'undefined'],
        ['arcsin(e^x)', '0+', 'undefined'],
        ['x^π', '0-', 'undefined'],
        ['√(x·sin(1/x))', '0+', 'unknown'],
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

    // xˣ wächst schneller als jede Größenordnung e^(xᵃ) mit festem a < 1 und langsamer als e^(x²).
    it.each([
        ['x^x', '∞', '+∞'],
        ['(x-3)^x', '∞', '+∞'],
        ['x^(-x)', '∞', '0'],
        ['(-x)^x', '-∞', '0'],
        ['x^x', '-∞', 'undefined'],
        ['x^x/e^x', '∞', '+∞'],
        ['x^x/e^(x²)', '∞', '0'],
        ['-x²·x^x', '∞', '−∞'],
        ['(1-x)·(x²+1)^x', '∞', '−∞'],
        ['(1-x)²·(x²+1)^x', '∞', '+∞'],
        ['(-x)^(-x)·x³', '-∞', '−∞'],
        ['x^ln(x)', '∞', '+∞'],
        ['x^5·x^(-ln(x))', '∞', '0'],
        ['(1/x)^(1/x)', '0+', '+∞'],
        ['x^x·x^(-x)', '∞', '1'],
        ['x^x·sin(x)', '∞', 'unknown'],
        ['x^x·(2+sin(x))', '∞', 'unknown'],
        // Hier wäre nur der Koeffizient 5000^(−5000) zu klein.
        ['(1+x/5000)^5000', '∞', '+∞'],
        ['(1+x/5000)^5001', '-∞', '−∞'],
        ['(1+x/5000)^(-5000)', '∞', '0'],
        ['(1+x/5000)^(-5000)', '-5000+', '+∞'],
        ['(1+x/5000)^(-5001)', '-5000-', '−∞'],
        ['(1+x/5000)^5000', '-5000-', '0'],
        ['√(1+x/5000)·(1+x/5000)^5000', '-5000-', 'undefined'],
    ])('entscheidet %s für x → %s über den Logarithmus: %s', (source, at, expected) => {
        expect(limit(term(source), at)).toBe(expected);
    });

    // 1 − erf u ~ e^(−u²)/(u·√π) fällt nur dann schneller als jede Potenz, wenn u schnell genug wächst.
    it.each([
        ['x²·(1-erf(√(ln(x))))', '∞', '+∞'],
        ['x·√(ln(x))·(1-erf(√(ln(x))))', '∞', '1/√(π)'],
        ['x·(1-erf(√(ln(x))))', '∞', '0'],
        ['x·√(ln(x))·(1+erf(-√(ln(x))))', '∞', '1/√(π)'],
        ['x·(1-erf(ln(x)^(1/3)))', '∞', 'unknown'],
        ['x·(1-erf(ln(x)))', '∞', '0'],
        ['x·(1-erf(e^x))', '∞', '0'],
        ['e^(x²)·(1-erf(x))', '∞', '0'],
        ['x·e^(x²)·(1-erf(x))', '∞', '1/√(π)'],
        ['x·e^(x²)·(1+erf(x))', '-∞', '−1/√(π)'],
        ['e^(1/x²)·(1-erf(1/x))/x', '0+', '1/√(π)'],
        ['ln(1-erf(x))/x²', '∞', '−1'],
        ['erf(√(ln(x)))', '∞', '1'],
    ])('%s strebt für %s gegen %s', (source, at, expected) => {
        expect(limit(term(source), at)).toBe(expected);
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
        ['x^(-π)', '∞', '1/x^π'],
        ['(e^x-1)/x^(3/2)', '0+', '1/√(x)'],
        ['667/10^13/x²', '∞', '667/(10^13·x^2)'],
        ['1/√(sin(x/2))', '0+', '√(2)/√(x)'],
        ['1/(x·ln(x)^√2)', '∞', '1/(x·(ln(x))^(√(2)))'],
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
        ['tan(x/2)', 'π-', 1],
        ['1/x^(π-3)', '∞', 1],
        ['1/(x-1)+1/(2+cos(x))', '1-', -1],
        ['1/x', '∞', 1],
        ['1/(x·ln(x))', '∞', 1],
        ['-1/x', '0+', -1],
        ['1/x', '0-', -1],
        ['1/(x-1)²', '1+', 1],
        ['tan(x)', 'π/2-', 1],
        ['1/ln(x)', '1+', 1],
        ['x²', '∞', 1],
        ['1-erf(√(ln(x)))', '∞', 1],
        ['x²·(1-erf(√(ln(x))))', '∞', 1],
        ['e^(2x)·(1-erf(√x))', '∞', 1],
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
