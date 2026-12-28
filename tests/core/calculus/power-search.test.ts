import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { spentSteps, withBudget } from '../../../src/core/budget.ts';
import {
    ALONE,
    factor,
    IN_FORMULA,
    wholePartOf,
    type Standard,
} from '../../../src/core/calculus/number-powers.ts';
import { writeShortest } from '../../../src/core/calculus/power-search.ts';
import { multiply, rational, type Rational } from '../../../src/core/exact/rational.ts';

const raise = ({ n, d }: Rational, exponent: number): Rational =>
    rational(n ** BigInt(exponent), d ** BigInt(exponent));

/** `1000·(27/25)^20` */
function show(value: Rational, standard: Standard = IN_FORMULA): string {
    const { powers, rest } = writeShortest(factor(value), standard);
    const format = ({ n, d }: Rational): string =>
        d === 1n ? String(n) : `${String(n)}/${String(d)}`;
    const whole = wholePartOf(rest);
    const written = powers.map(({ base, exponent }) => `(${format(base)})^${String(exponent)}`);
    return [...(whole.n === whole.d ? [] : [format(whole)]), ...written].join('·');
}

const factorial = (count: number): bigint =>
    Array.from({ length: count }, (_, index) => BigInt(index + 1)).reduce((a, b) => a * b);

describe('Lange Zahlen als Potenzen', () => {
    it.each([
        [raise(rational(27n, 25n), 20), 1000n, '1000·(27/25)^20'],
        [raise(rational(4n, 5n), 20), 1000n, '1000·(4/5)^20'],
        [raise(rational(9n, 10n), 30), 1000n, '1000·(9/10)^30'],
        [raise(rational(49n, 50n), 180), 2500n, '2500·(49/50)^180'],
        [raise(rational(10n), 400), 100n, '(10)^402'],
        [raise(rational(1n, 10n), 23), 414n, '414·(1/10)^23'],
        [raise(rational(7n), 300), 1n, '(7)^300'],
        // Kurz genug, um dazustehen
        [raise(rational(3n), 20), 1n, '3486784401'],
    ])('%#: zeigt die eingegebene Potenz', (power, share, expected) => {
        expect(show(multiply(power, rational(share)))).toBe(expected);
    });

    it('lässt Zahlen für sich länger ausgeschrieben als in einer Formel', () => {
        const value = raise(rational(7n), 60);
        expect(show(value)).toBe('(7)^60');
        expect(show(value, ALONE)).toBe(String(7n ** 60n));
        expect(show(raise(rational(7n), 300), ALONE)).toBe('(7)^300');
        const beside = multiply(raise(rational(8n, 9n), 189), rational(10n ** 20n));
        expect(show(beside, ALONE)).toBe('(8/9)^189·(10)^20');
    });

    it('findet hinter Fakultäten keine Potenzen', () => {
        for (const value of [factorial(58), factorial(100), factorial(87) * factorial(79)]) {
            expect(show(rational(value))).toBe(String(value));
        }
    });

    it('ändert den Wert nie', async () => {
        const number = fc
            .tuple(fc.bigInt({ min: 1n, max: 999n }), fc.bigInt({ min: 1n, max: 999n }))
            .map(([n, d]) => rational(n, d));
        const part = fc.tuple(number, fc.integer({ min: 1, max: 90 }));
        await fc.assert(
            fc.property(fc.array(part, { minLength: 1, maxLength: 3 }), number, (parts, share) => {
                const value = parts
                    .map(([base, exponent]) => raise(base, exponent))
                    .reduce(multiply, share);
                for (const standard of [IN_FORMULA, ALONE]) {
                    const { powers, rest } = writeShortest(factor(value), standard);
                    const total = powers
                        .map(({ base, exponent }) => raise(base, exponent))
                        .reduce(multiply, wholePartOf(rest));
                    expect(total).toEqual(value);
                }
            }),
            { numRuns: 200 },
        );
    });

    it('zählt die Suche, je mehr Primfaktoren, desto mehr', () => {
        const stepsFor = (value: Rational): number => {
            const factors = factor(value);
            const start = spentSteps();
            writeShortest(factors, IN_FORMULA);
            return spentSteps() - start;
        };
        const short = stepsFor(raise(rational(29n, 25n), 20));
        expect(short).toBeGreaterThan(0);
        const long = stepsFor(rational(factorial(300)));
        expect(long).toBeGreaterThan(5 * short);
        expect(long).toBeLessThan(5000);
        // Ein Rechenweg nennt dieselbe Zahl in jedem Schritt wieder.
        expect(stepsFor(rational(factorial(300)))).toBe(0);
    });

    it('lässt in einer langen Rechnung genug für alles andere übrig', () => {
        const rate = multiply(raise(rational(31n, 25n), 20), rational(1000n));
        const shown = withBudget(
            2_500_000,
            () => {
                // Solche Zahlen stehen zu Hunderten in der Stammfunktion von x²⁵⁰·e^(−x/7).
                for (let count = 100; count < 900; count += 1) {
                    writeShortest(factor(rational(factorial(250) * 7n ** BigInt(count))), ALONE);
                }
                return show(rate);
            },
            () => 'Vorrat aufgebraucht',
        );
        expect(shown).toBe(`${String(rate.n)}/${String(rate.d)}`);
        expect(show(rate)).toBe('1000·(31/25)^20');
    });
});
