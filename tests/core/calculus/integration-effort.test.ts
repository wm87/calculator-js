import { describe, expect, it, vi } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { spendOnStage } from '../../../src/core/calculus/integration/common.ts';
import { integrateOverQuadratic } from '../../../src/core/calculus/integration/quadratic.ts';
import { byQuadraticRadical } from '../../../src/core/calculus/integration/radical.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { valueOf } from '../../../src/core/calculus/numeric.ts';
import { coefficientsOf, divideCoefficients } from '../../../src/core/calculus/polynomials.ts';
import {
    isFunction,
    ONE,
    splitCoefficient,
    termsOf,
    variable,
    X,
    ZERO,
    type Term,
} from '../../../src/core/calculus/term.ts';
import type { Rational } from '../../../src/core/exact/rational.ts';
import { term } from './arbitrary.ts';

const multiplied = vi.hoisted(() => ({ count: 0, digits: 0 }));

/** Zählt die Brüche, die beim Zusammenbauen der Terme gekürzt werden, und ihre Stellen. */
vi.mock('../../../src/core/exact/rational.ts', async (load) => {
    const original = await load<typeof import('../../../src/core/exact/rational.ts')>();
    const multiply = (a: Rational, b: Rational): Rational => {
        multiplied.count += 1;
        multiplied.digits += [a.n, a.d, b.n, b.d].reduce(
            (total, value) => total + original.bitLength(value) / Math.log2(10),
            0,
        );
        return original.multiply(a, b);
    };
    return { ...original, multiply };
});

function multiplicationsOf(compute: () => unknown): number {
    const start = multiplied.count;
    compute();
    return multiplied.count - start;
}

function digitsOf(compute: () => unknown): number {
    const start = multiplied.digits;
    compute();
    return multiplied.digits - start;
}

function stepsOf(compute: () => unknown): number {
    const start = spentSteps();
    compute();
    return spentSteps() - start;
}

const textOf = (source: string): string => {
    const result = findAntiderivative(term(source));
    return result.type === 'found' ? formatTerm(result.antiderivative.term) : result.type;
};

const context = {
    x: X,
    nextVariable: variable('u'),
    integrate: () => null,
    substitute: () => null,
    report: () => undefined,
} as const;

describe('Reduktionsformeln', () => {
    const inverseQuadratic = (exponent: number): Term =>
        integrateOverQuadratic([ONE, ZERO], [ONE, ZERO], exponent, X);
    const inversePower = (exponent: number) =>
        byQuadraticRadical(term(`1/(x^${exponent}·√(x²+x+1))`), context);

    it('rechnen für den doppelten Exponenten nur doppelt so viel', () => {
        const [half, whole] = [100, 200].map((exponent) =>
            multiplicationsOf(() => inverseQuadratic(exponent)),
        );
        expect(whole).toBeLessThan(2.5 * (half ?? 0));
        const [less, more] = [8, 16].map((exponent) =>
            multiplicationsOf(() => inversePower(exponent)),
        );
        expect(more).toBeLessThan(4 * (less ?? 0));
    });

    it.each([2, 5, 40, 150])('∫ 1/(x²+1)^%s dx hat den Faktor von Wallis vor arctan(x)', (n) => {
        // Über ganz ℝ ist das Integral π·C(2n − 2, n − 1)/4^(n − 1), und nur arctan trägt bei.
        let [above, below] = [1n, 1n];
        for (let k = 1n; k < BigInt(n); k += 1n) {
            above *= 2n * k - 1n;
            below *= 2n * k;
        }
        const arctangent = termsOf(inverseQuadratic(n)).find((part) =>
            isFunction(splitCoefficient(part)[1], 'atan'),
        );
        const factor = arctangent === undefined ? null : splitCoefficient(arctangent)[0];
        expect((factor?.n ?? 0n) * below).toBe((factor?.d ?? 1n) * above);
    });

    it('zählen lange Zahlen nach ihrer Länge', () => {
        const [short, long] = [term('x+1'), term(`x·${'7'.repeat(4000)}+1`)];
        expect(
            stepsOf(() => {
                spendOnStage(short);
            }),
        ).toBeLessThan(10);
        expect(
            stepsOf(() => {
                spendOnStage(long);
            }),
        ).toBeGreaterThan(1000);
    });

    it.each([
        '1/(1+x²)^20000',
        '1/(1+x²/1000003)^3000',
        '√x/(1+x/12)^7300',
        '1/(x²+πx+7)^20000',
        '1/(x^1000·√(1+x+x²))',
        '1/(x^30000·√(1+x²))',
    ])('geben ∫ %s dx im Budget auf', (source) => {
        const steps = stepsOf(() => {
            expect(textOf(source)).toBe('unknown');
        });
        expect(steps).toBeLessThan(400_000);
    });

    it.each(['1/(x²+√2)^60', '1/(x²+√2)^100', '1/(x²+πx+7)^70', '1/(x^20·√(x²+x+π))'])(
        'ergeben für ∫ %s dx eine flache Summe',
        (source) => {
            const steps = stepsOf(() => {
                expect(textOf(source)).not.toBe('unknown');
            });
            expect(steps).toBeLessThan(100_000);
        },
    );

    it('behalten bei kleinen Exponenten ihre Schreibweise', () => {
        expect(textOf('1/(x²+π)^4')).toBe(
            '(5·((3·arctan(x/√(π)))/π^(5/2) + (3·x)/(π^2·(x^2 + π)) + (2·x)/(π·(x^2 + π)^2)))' +
                '/(48·π) + x/(6·π·(x^2 + π)^3)',
        );
        expect(textOf('1/(x^3·√(x²+x+π))')).toBe(
            '((3·((2·√(x^2 + x + π))/x − ln|(x + 2·√(π·(x^2 + x + π)) + 2·π)/x|/√(π)))/π' +
                ' + (4·ln|(x + 2·√(π·(x^2 + x + π)) + 2·π)/x|)/√(π) − (4·√(x^2 + x + π))/x^2)/(8·π)',
        );
    });
});

describe('Substitution in Polynomen hohen Grades', () => {
    it.each([
        ['x·(1+x/100)^1000', '(50·(1001·x − 100)·(x/100 + 1)^1001)/501501'],
        ['x·(1+x/365)^1000', '(365·(1001·x − 365)·(x/365 + 1)^1001)/1003002'],
        ['x²·(1+x)^999', '1/501501000·(500500·x^2 − 1000·x + 1)·(x + 1)^1000'],
        ['x³·(1+x²)^1000', '((1001·x^2 − 1)·(x^2 + 1)^1001)/2006004'],
        ['(x-1)·x^1000', 'x^1002/1002 − x^1001/1001'],
        ['(x²-1)·x^999', 'x^1002/1002 − x^1000/1000'],
        ['x·(x+2)·(x+1)^999', '(x + 1)^1002/1002 − (x + 1)^1000/1000'],
    ])('∫ %s dx = %s', (source, expected) => {
        const steps = stepsOf(() => {
            expect(textOf(source)).toBe(expected);
        });
        expect(steps).toBeLessThan(50_000);
    });

    it('unterbleibt, wenn sie zu keiner kürzeren Potenz führt', () => {
        const integrand = term('(1+x²)^9·(e·x+2)²');
        const solve = (): unknown => findAntiderivative(integrand);
        expect(multiplicationsOf(solve)).toBeLessThan(3000);
        expect(solve()).toMatchObject({ type: 'found', antiderivative: { proof: 'proven' } });
    });
});

describe('Koeffizienten mit π und Wurzeln', () => {
    const longestOf = (coefficients: readonly Term[]): number =>
        Math.max(...coefficients.map(({ key }) => key.length));

    it('bleiben beim Ausmultiplizieren kurz und stimmen mit dem Multinomialsatz überein', () => {
        const n = 10;
        const coefficients = coefficientsOf(term(`(x²+πx+e)^${n}`)) ?? [];
        expect(coefficients).toHaveLength(2 * n + 1);
        expect(longestOf(coefficients)).toBeLessThan(1000);
        const factorial = (k: number): number => (k < 2 ? 1 : k * factorial(k - 1));
        for (const [degree, coefficient] of coefficients.entries()) {
            // i-mal x², (degree − 2i)-mal πx und sonst e
            let expected = 0;
            for (let i = Math.max(0, degree - n); 2 * i <= degree; i += 1) {
                const [j, k] = [degree - 2 * i, n - degree + i];
                const ways = factorial(n) / (factorial(i) * factorial(j) * factorial(k));
                expected += ways * Math.PI ** j * Math.E ** k;
            }
            expect(valueOf(coefficient) / expected).toBeCloseTo(1, 11);
        }
    });

    it('wachsen bei wiederholter Division nicht ins Uferlose', () => {
        const [dividend, divisor] = [term('(x²+1)^7'), term('e·x+2')].map(coefficientsOf);
        let rest = dividend ?? [];
        let longest = 0;
        while (rest.length > 1) {
            rest = divideCoefficients(rest, divisor ?? [ONE]).whole;
            longest = Math.max(longest, longestOf(rest));
        }
        expect(longest).toBeLessThan(5000);
    });

    it('entstehen für dieselbe Potenz nur einmal je Rechnung', () => {
        const power = term('(x²+πx+e)^8');
        const none = (): number => Infinity;
        const [once, twice] = [1, 2].map((count) =>
            withBudget(
                1_000_000,
                () => stepsOf(() => Array.from({ length: count }, () => coefficientsOf(power))),
                none,
            ),
        );
        expect(twice).toBeLessThan(1.1 * (once ?? 0));
    });

    it.each([
        '(x²+πx+e)^18·x³',
        '(x²+2x+π)^(21/2)',
        'x^40/√(x²+πx+e)',
        'x^20·e^(x²+πx+e)',
        'x^20·e^(πx)·sin(√(2)·x)',
    ])('lassen ∫ %s dx gelingen', (source) => {
        const steps = stepsOf(() => {
            expect(findAntiderivative(term(source))).toMatchObject({
                type: 'found',
                antiderivative: { proof: 'proven' },
            });
        });
        expect(steps).toBeLessThan(200_000);
    });
});

describe('Lange Brüche', () => {
    it.each([
        'ln(x)^600',
        'x^500·e^(x/365)·sin(x/12)',
        'x^900·e^(x/365)·sin(x/12)',
        'x^999/(7x²+x/365+3)',
        'x^500/(x²/365+x/7+1/3)^20',
    ])('beenden ∫ %s dx rechtzeitig', (source) => {
        expect(digitsOf(() => textOf(source))).toBeLessThan(10_000_000);
    });

    it('kosten bei der Zerlegung des Zählers von ∫ x^15/(1+x²/365)^40 dx keine Division je Vorschlag', () => {
        const digits = digitsOf(() => {
            expect(textOf('x^15/(1+x²/365)^40')).not.toBe('unknown');
        });
        expect(digits).toBeLessThan(3_000_000);
    });
});

describe('Wiederholte partielle Integration', () => {
    it('nennt in jedem Schritt den Grad des Polynoms', () => {
        const result = findAntiderivative(term('(x²+x)²·e^x'));
        const rules = result.type === 'found' ? result.antiderivative.steps : [];
        expect(rules.map(({ rule }) => rule).filter((rule) => rule.includes('Grad'))).toEqual(
            [4, 3, 2, 1].map(
                (degree) => `Partielle Integration mit u = Polynom vom Grad ${degree}`,
            ),
        );
    });
});
