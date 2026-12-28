import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import { limitOf } from '../../../src/core/calculus/asymptotics.ts';
import { derivativeOf, differentiate } from '../../../src/core/calculus/differentiate.ts';
import { compareTerms, isProvablyZero } from '../../../src/core/calculus/identity.ts';
import { findAntiderivative } from '../../../src/core/calculus/integrate.ts';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import {
    coefficientsOf,
    isPolynomial,
    toRationalFunction,
} from '../../../src/core/calculus/polynomials.ts';
import { simplify } from '../../../src/core/calculus/simplify.ts';
import { expand, sum, termsOf, type Term } from '../../../src/core/calculus/term.ts';
import { zerosIn } from '../../../src/core/calculus/zeros.ts';
import { constant, term } from './arbitrary.ts';

/** Bricht nach fester Schrittzahl ab; so prüft der Test den Aufwand, ohne auf die Uhr zu sehen. */
function within<T>(steps: number, compute: () => T): T {
    return withBudget(steps, compute, () => {
        throw new Error(`Mehr als ${steps} Schritte`);
    });
}

const PRIMES = [2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31, 37, 41, 43, 47, 53];

describe('Ableitungen gebrochen rationaler Funktionen', () => {
    it.each([
        ['((x+1)/(x²+2))^20', 1, '(20·(−x^2 − 2·x + 2)·(x + 1)^19)/(x^2 + 2)^21'],
        ['(x²+1)^20/(x-1)^20', 1, '(20·(x^2 − 2·x − 1)·(x^2 + 1)^19)/(x − 1)^21'],
        ['(x+1)^20/(x²+3)^15', 1, '(10·(−x^2 − 3·x + 6)·(x + 1)^19)/(x^2 + 3)^16'],
        ['x^1000/(x-1)', 1, '(x^999·(999·x − 1000))/(x − 1)^2'],
        ['x^500/(x+1)', 1, '(x^499·(499·x + 500))/(x + 1)^2'],
        [
            '((x+1)/(x²+2))^12',
            2,
            '(12·(13·x^4 + 52·x^3 − 6·x^2 − 104·x + 40)·(x + 1)^10)/(x^2 + 2)^14',
        ],
        [
            '1/(x^9+x+1)',
            3,
            '(6·(−165·x^24 + 309·x^16 + 480·x^15 − 39·x^8 − 96·x^7 − 84·x^6 − 1))/(x^9 + x + 1)^4',
        ],
    ])('%s, Ordnung %s', (source, order, expected) => {
        const result = within(60_000, () => {
            let derivative = term(source);
            for (let count = 0; count < order; count += 1) derivative = derivativeOf(derivative);
            return derivative;
        });
        expect(formatTerm(result)).toBe(expected);
    });

    it('behält Summen mit verschiedenen hohen Nennern bei', () => {
        const source = '1/(x^30+x+1)+1/(x^29+x+1)+1/(x^28+x+1)';
        const derivative = within(200_000, () => derivativeOf(term(source)));
        expect(termsOf(derivative)).toHaveLength(3);
    });
});

describe('Lange Produkte', () => {
    const stepsOf = (compute: () => unknown): number => {
        const start = spentSteps();
        compute();
        return spentSteps() - start;
    };
    const factors = (count: number, write: (k: number) => string): Term =>
        term(Array.from({ length: count }, (_, index) => write(index + 1)).join('·'));

    it('zählt beim Ableiten und Ausmultiplizieren jeden Faktor', () => {
        const long = factors(40, (k) => `(x+${k})`);
        // Die Produktregel ergibt zweimal angewandt 40·39 Produkte aus je 38 Faktoren.
        const first = differentiate(long);
        expect(stepsOf(() => differentiate(first))).toBeGreaterThan((40 * 39 * 38) / 4);
        expect(stepsOf(() => coefficientsOf(long))).toBeGreaterThan((40 * 40) / 4);
        expect(stepsOf(() => sum(...termsOf(first)))).toBeGreaterThanOrEqual(20);
    });

    it.each<[string, Term]>([
        ['(x + 1)·…·(x + 80)', factors(80, (k) => `(x+${k})`)],
        ['(x + 1)·(x + 2)²·…·(x + 25)²⁵', factors(25, (k) => `(x+${k})^${k}`)],
        ['((((x + 1)⁵ + x)⁵ + x)⁵ + x)⁵', term('((((x+1)^5+x)^5+x)^5+x)^5')],
        ['ln(x + 1)·…·ln(x + 25)', factors(25, (k) => `ln(x+${k})`)],
    ])('leitet %s ab, ohne auszumultiplizieren', (_, source) => {
        expect(derivativeOf(source).isConstant).toBe(false);
        expect(stepsOf(() => derivativeOf(source))).toBeLessThan(120_000);
    });

    it('bricht wiederholtes Ableiten im Budget ab', () => {
        const long = factors(80, (k) => `(x+${k})`);
        const twice = (): Term => derivativeOf(derivativeOf(long));
        const spent = stepsOf(() => withBudget(200_000, twice, () => long));
        expect(spent).toBeGreaterThan(200_000);
        // Kein einzelner Posten überzieht das Budget weit.
        expect(spent).toBeLessThan(220_000);
    });

    it('erkennt Polynome, ohne ihre Koeffizienten zu bestimmen', () => {
        const long = factors(150, (k) => `(x+${k})`);
        expect(stepsOf(() => isPolynomial(long))).toBe(0);
        expect(isPolynomial(long)).toBe(true);
        expect(isPolynomial(term('x^2+√2·x'))).toBe(true);
        expect(isPolynomial(term('(x+1)^1000'))).toBe(false);
        expect(isPolynomial(term('x+1/x'))).toBe(false);
        expect(isPolynomial(term('sin(x)'))).toBe(false);
    });
});

describe('Hohe Potenzen von x', () => {
    it.each([
        ['x^50', '50·x^49'],
        ['x^1000000', '1000000·x^999999'],
        ['x^1000000000', '1000000000·x^999999999'],
        ['x^5000000000', '5000000000·x^4999999999'],
        ['x^(9^9)', '387420489·x^387420488'],
    ])('(%s)′ = %s', (source, expected) => {
        expect(formatTerm(within(1000, () => derivativeOf(term(source))))).toBe(expected);
    });

    it.each([
        ['x^10000000-2', ['−2^(1/10000000)', '2^(1/10000000)']],
        ['3·x^5001-6', ['2^(1/5001)']],
        ['x^2000-1', ['−1', '1']],
        ['x^2000+1', []],
    ])('löst %s = 0 durch Wurzelziehen', (source, expected) => {
        const zeros = within(3000, () => zerosIn(term(source), { from: -10, to: 10 }));
        expect(zeros.map(({ exact }) => (exact === null ? '?' : formatTerm(exact)))).toEqual(
            expected,
        );
    });

    it('integriert sie nach der Potenzregel', () => {
        const result = findAntiderivative(term('x^5000000000'));
        expect(result).toMatchObject({ type: 'found', antiderivative: { proof: 'proven' } });
    });

    it('führt Koeffizienten nur bis zu einem vertretbaren Grad auf', () => {
        expect(coefficientsOf(term('x^1000'))).toHaveLength(1001);
        expect(coefficientsOf(term('x^1001'))).toBeNull();
        expect(coefficientsOf(term('x^600·(x^401+1)'))).toBeNull();
        expect(coefficientsOf(term('(x^500+1)³'))).toBeNull();
        expect(toRationalFunction(term('1/(x^600+1)+1/(x^601+1)'))).toBeNull();
        expect(toRationalFunction(term('(x+1/x^300)^4'))).toBeNull();
    });
});

describe('Ausmultiplizieren', () => {
    const product = (count: number): string =>
        PRIMES.slice(0, count)
            .map((prime) => `(1+√${prime})`)
            .join('·');

    it('lässt Produkte stehen, aus denen zu viele Summanden würden', () => {
        expect(termsOf(expand(constant(product(4))))).toHaveLength(16);
        const large = within(5000, () => simplify(constant(product(16))));
        expect(large.type).toBe('product');
        expect(expand(term('(x+√x+x^(1/3)+x^(1/5))^10')).type).toBe('power');
    });

    it('zählt nur, was nach dem Zusammenfassen übrig bleibt', () => {
        const source = Array.from({ length: 10 }, (_, index) => `(x-${index + 1})`).join('·');
        expect(termsOf(expand(term(source)))).toHaveLength(11);
    });

    it('bildet über viele Wurzelnenner keinen gemeinsamen Nenner', () => {
        const source = PRIMES.map((prime) => `1/(1+√${prime})`).join('+');
        const sum = within(20_000, () => simplify(constant(source)));
        expect(termsOf(sum)).toHaveLength(PRIMES.length);
    });
});

describe('Beweise und Grenzwerte', () => {
    it.each(['1/(x^11-1)', '(x^10+1)/(x^7-1)', '(x³+x+1)/(x^9+2)', '(x²+1)/(x^11+1)'])(
        'bestätigt ∫ %s dx numerisch, wenn der Beweis zu weit führt',
        (source) => {
            const result = within(300_000, () => findAntiderivative(term(source)));
            expect(result).toMatchObject({ type: 'found', antiderivative: { proof: 'numeric' } });
        },
    );

    it.each(['1/(x^8-1)', '1/(x^10+1)', '1/(x^12+1)', 'x³/(x^12+1)', '1/(x²+x+1)^6'])(
        'beweist ∫ %s dx weiterhin',
        (source) => {
            const result = findAntiderivative(term(source));
            expect(result).toMatchObject({ type: 'found', antiderivative: { proof: 'proven' } });
        },
    );

    it('liefert innerhalb und außerhalb eines Budgets dasselbe', () => {
        const [a, b] = [term('(1+e^x+√x)^8'), term('(1+e^x+√x)^5·(1+e^x+√x)^3')];
        expect(compareTerms(a, b)).toBe('proven');
        expect(within(500_000, () => compareTerms(a, b))).toBe('proven');
        const difference = term('(1+e^x+sin(x)+√x+ln(x))^40-1');
        expect(isProvablyZero(difference)).toBe(false);
        expect(
            withBudget(
                10,
                () => String(isProvablyZero(difference)),
                () => 'außen',
            ),
        ).toBe('außen');
    });

    it.each<[string, string, string]>([
        ['arctan(sin(x)/(cos(x)+2))', '1', 'arctan(sin(1)/(cos(1) + 2))'],
        ['(tanh(cosh(x))-tanh(cosh(1)))/(x-1)', '1', 'sinh(1)/cosh(cosh(1))^2'],
        ['(sin(sin(sin(x)))-sin(sin(sin(1))))/(x-1)', '1', 'cos(sin(sin(1)))·cos(sin(1))·cos(1)'],
        ['tanh(x)·(x²+1)', '1', '2·tanh(1)'],
        ['(tan(sin(x))-sin(tan(x)))/x^7', '0', '1/30'],
    ])('%s für x → %s ist %s', (source, point, expected) => {
        const limit = within(20_000, () =>
            limitOf(term(source), { type: 'point', point: constant(point), side: 'above' }),
        );
        const value: Term | null = limit.type === 'finite' ? limit.value : null;
        expect(value === null ? limit.type : formatTerm(value)).toBe(expected);
    });

    it('gibt bei zu großen Reihen auf, statt weiterzurechnen', () => {
        const layers = 'sin(x+cos(x+tan(x+sin(x+cos(x+tan(x+ln(x)))))))';
        const source = `(${layers}-${layers.replaceAll('x', '1')}-(x-1)·e^x·π)/(x-1)^9`;
        const limit = within(150_000, () =>
            limitOf(term(source), { type: 'point', point: constant('1'), side: 'above' }),
        );
        expect(['infinite', 'unknown']).toContain(limit.type);
    });
});
