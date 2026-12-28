import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { formatTerm } from '../../../src/core/calculus/notation.ts';
import { splitCommonFactor } from '../../../src/core/calculus/rewrite.ts';
import { joinHighPowers, withoutHugeFactor } from '../../../src/core/calculus/search-form.ts';
import { number, power, product, type Term } from '../../../src/core/calculus/term.ts';
import { insert } from '../../../src/core/calculus/value.ts';
import {
    add,
    divide,
    multiply,
    ONE,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import { term } from './arbitrary.ts';

const joined = (source: string): string => formatTerm(joinHighPowers(term(source)));

/** Exakter Wert an einer rationalen Stelle */
function valueOf(of: Term, x: Rational): Rational {
    const value = insert(of, number(x));
    if (value?.type !== 'number') throw new Error(formatTerm(of));
    return value.value;
}

/** Potenz mit ganzem Exponenten, unabhängig von den Termen des Kerns berechnet */
const powerOf = (base: Rational, exponent: number): Rational => {
    const size = BigInt(Math.abs(exponent));
    const raised = rational(base.n ** size, base.d ** size);
    return exponent < 0 ? divide(ONE, raised) : raised;
};

describe('joinHighPowers', () => {
    it.each([
        ['x^480-2x^479+2', 'x^479·(x − 2) + 2'],
        ['x^(-120)-100x^(-125)-2', '(x^5 − 100)/x^125 − 2'],
        // Hier gibt es nichts zu verbinden.
        ['x^480+(x+1)^479', 'x^480 + (x + 1)^479'],
        ['x^15-2x^14+2', 'x^15 − 2·x^14 + 2'],
        ['x^300·sin(x)', 'x^300·sin(x)'],
    ])('schreibt %s als %s', (source, expected) => {
        expect(joined(source)).toBe(expected);
    });

    it('ändert an keiner Stelle den Wert', async () => {
        const coefficient = fc.integer({ min: -9, max: 9 }).filter((value) => value !== 0);
        const exponent = fc.oneof(
            fc.integer({ min: 1, max: 60 }),
            fc.integer({ min: -60, max: -1 }),
        );
        const summand = fc.record({ coefficient, isFirst: fc.boolean(), exponent });
        const place = fc.record({
            n: fc.integer({ min: 1, max: 40 }),
            d: fc.integer({ min: 1, max: 9 }),
        });
        await fc.assert(
            fc.property(
                fc.array(summand, { minLength: 2, maxLength: 5 }),
                fc.integer({ min: 2, max: 30 }),
                place,
                (summands, k, { n, d }) => {
                    const source = summands
                        .map(
                            (s) =>
                                `(${s.coefficient})·(${s.isFirst ? `1+x/${k}` : 'x+3'})^(${s.exponent})`,
                        )
                        .join('+');
                    const x = rational(BigInt(n), BigInt(d));
                    const bases = [
                        add(ONE, divide(x, rational(BigInt(k)))),
                        add(x, rational(3n)),
                    ] as const;
                    const expected = summands
                        .map((s) =>
                            multiply(
                                rational(BigInt(s.coefficient)),
                                powerOf(bases[s.isFirst ? 0 : 1], s.exponent),
                            ),
                        )
                        .reduce(add);
                    expect(valueOf(joinHighPowers(term(source)), x)).toEqual(expected);
                },
            ),
        );
    });
});

describe('withoutHugeFactor', () => {
    it('teilt nur, wenn kein Summand in der Nähe gewöhnlicher Zahlen liegt', () => {
        const huge = term('10^200·x-10^180');
        const smaller = withoutHugeFactor(huge);
        expect(smaller.key).not.toBe(huge.key);
        const [one, two] = [rational(1n), rational(2n)].map((x) => valueOf(smaller, x));
        const [first, second] = [rational(1n), rational(2n)].map((x) => valueOf(huge, x));
        if (!one || !two || !first || !second) throw new Error('Werte fehlen');
        expect(divide(one, first)).toEqual(divide(two, second));
    });

    // Bei x = 6/5 ist die Potenz klein; durch 2^5170 geteilt, bliebe von den anderen nichts übrig.
    it.each(['(5x-6)^2000-1', '10^200·x+10^(-200)', 'x²-2', '10^200·x'])(
        'lässt %s stehen',
        (source) => {
            expect(withoutHugeFactor(term(source)).key).toBe(term(source).key);
        },
    );
});

describe('splitCommonFactor', () => {
    it.each([
        ['x·3^x-(x³-x²)·e^x', 2],
        ['(x³-x²)·e^x-(x^4+x²)·3^x', 3],
        ['x^5-x²', -2],
        ['(x³-x²)·(x+1)-x^4', 5],
    ])('zerlegt %s, ohne dass sich der Wert ändert', (source, x) => {
        const whole = term(source);
        if (whole.type !== 'sum') throw new Error(source);
        const split = splitCommonFactor(whole);
        if (split === null) throw new Error(source);
        const { factor, count, rest } = split;
        const at = (of: Term): string => {
            const value = insert(of, number(rational(BigInt(x))));
            return value === null ? '' : value.key;
        };
        expect(at(product(power(factor, count), rest))).toBe(at(whole));
    });
});
