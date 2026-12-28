import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    boundsOf,
    keepsSign,
    locateChange,
    middleOf,
    narrow,
    outward,
    shorten,
} from '../../../src/core/calculus/bounds.ts';
import { mergeZeros, zeroAt, type Enclosure, type Zero } from '../../../src/core/calculus/zero.ts';
import {
    absolute,
    add,
    fromNumber,
    isLess,
    multiply,
    negate,
    rational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import { term } from './arbitrary.ts';

const interval = (low: number, high: number): Enclosure => ({
    low: fromNumber(low),
    high: fromNumber(high),
});
const square = (x: Rational): Rational => multiply(x, x);
const subtract = (a: Rational, b: Rational): Rational => add(a, negate(b));
const TWO = rational(2n);
/** Ob √2 zwischen den Schranken liegt; beim Quadrieren wird nicht gerundet. */
const containsRootOfTwo = ({ low, high }: Enclosure): boolean =>
    isLess(square(low), TWO) && isLess(TWO, square(high));
const tenTo = (exponent: number): Rational => rational(1n, 10n ** BigInt(exponent));

describe('Schranken einer Nullstelle', () => {
    it('engt einen Vorzeichenwechsel ein, bis die Gleitkommazahl feststeht', () => {
        const zero = locateChange([term('x²-2')], interval(1, 2));
        expect(zero?.value).toBe(Math.SQRT2);
        expect(zero?.enclosure !== undefined && containsRootOfTwo(zero.enclosure)).toBe(true);
    });

    it('findet keinen Wechsel, wo f die Achse nur berührt, und nimmt dann den Faktor', () => {
        expect(locateChange([term('(x²-2)²')], interval(1, 2))).toBeNull();
        expect(locateChange([term('(x²-2)²'), term('x²-2')], interval(1, 2))?.value).toBe(
            Math.SQRT2,
        );
    });

    it('trifft eine Null genau und nennt sonst keine Ziffern, die offen sind', () => {
        expect(locateChange([term('x³-x/4')], interval(-0.25, 0.375))).toEqual(zeroAt(term('0')));
        // Ob ln(cosh 1 + sinh 1) − 1 null ist, bleibt offen, also auch, auf welcher Seite x liegt.
        const hidden = locateChange([term('x+ln(cosh(1)+sinh(1))-1')], interval(-1, 0.5));
        expect(hidden).toMatchObject({ value: 0, exact: null });
    });

    it('findet auch einen Wechsel viel dichter am Rand als die nächste Gleitkommazahl', () => {
        // Bei 0 selbst hat ln keinen Wert, und die Nullstelle ist e^(−2000) ≈ 2,6·10⁻⁸⁶⁹.
        const zero = locateChange([term('ln(x)+2000')], interval(0, 1)) ?? zeroAt(term('1'));
        expect(zero.value).toBe(0);
        const { enclosure } = zero;
        expect(enclosure && isLess(rational(0n), enclosure.low)).toBe(true);
        expect(enclosure && isLess(enclosure.low, tenTo(869))).toBe(true);
        expect(enclosure && isLess(tenTo(868), enclosure.high)).toBe(true);
    });

    it('rundet Schranken auch jenseits der Gleitkommazahlen nach außen', () => {
        const [low, high] = [rational(10n ** 400n), rational(10n ** 401n)];
        const beyond = { low: Number.MAX_VALUE, high: Infinity };
        expect(outward({ low, high })).toEqual(beyond);
        expect(outward({ low: negate(high), high: negate(low) })).toEqual({
            low: -beyond.high,
            high: -beyond.low,
        });
        const near = outward({ low: rational(1n, 3n), high: rational(1n, 3n) });
        expect(isLess(fromNumber(near.low), rational(1n, 3n))).toBe(true);
        expect(isLess(rational(1n, 3n), fromNumber(near.high))).toBe(true);
    });

    it('verengt auf mehr Ziffern, als eine Gleitkommazahl hat', () => {
        const rough = locateChange([term('x²-2')], interval(1, 2));
        const { enclosure } = narrow(rough ?? zeroAt(term('0')));
        expect(enclosure !== undefined && containsRootOfTwo(enclosure)).toBe(true);
        const width = enclosure && subtract(enclosure.high, enclosure.low);
        expect(width !== undefined && isLess(width, tenTo(50))).toBe(true);
    });

    it('widerlegt eine Stelle nur, wo f monoton ist und sein Vorzeichen behält', () => {
        expect(keepsSign(term('x²-2'), interval(1.5, 1.75))).toBe(true);
        expect(keepsSign(term('x²-2'), interval(1.25, 1.5))).toBe(false);
        // An beiden Rändern positiv, dazwischen aber zweimal null
        expect(keepsSign(term('x²-2'), interval(-1.5, 1.5))).toBe(false);
        // Zwei Nachbarn von 1, die sich als Gleitkommazahlen nicht unterscheiden
        const beside = { low: add(rational(1n), tenTo(21)), high: add(rational(1n), tenTo(20)) };
        expect(keepsSign(term('x-1'), beside)).toBe(true);
    });

    it('schließt exakte Werte auf 55 Ziffern genau ein, Brüche ganz genau', () => {
        const third = rational(1n, 3n);
        expect(boundsOf(zeroAt(term('1/3')))).toEqual({ low: third, high: third });
        const bounds = boundsOf(zeroAt(term('√2')));
        expect(bounds !== null && containsRootOfTwo(bounds)).toBe(true);
        expect(bounds && isLess(subtract(bounds.high, bounds.low), tenTo(54))).toBe(true);
    });

    it('rundet Brüche nach unten auf so viele Bits wie verlangt', async () => {
        await fc.assert(
            fc.property(
                fc.bigInt({ min: -(10n ** 60n), max: 10n ** 60n }).filter((n) => n !== 0n),
                fc.bigInt({ min: 1n, max: 10n ** 60n }),
                fc.integer({ min: 10, max: 90 }),
                (n, d, bits) => {
                    const value = rational(n, d);
                    const error = subtract(value, shorten(value, bits));
                    expect(error.n >= 0n).toBe(true);
                    // Mindestens bits − 1 geltende Stellen bleiben richtig.
                    const size = { n: absolute(value.n), d: value.d * 2n ** BigInt(bits - 2) };
                    expect(isLess(error, size)).toBe(true);
                },
            ),
        );
    });

    it('teilt auch über alle Größenordnungen hinweg in wenigen Schritten', () => {
        for (const target of [1e-300, 3e-20, 0.7, 5e200]) {
            let [low, high, steps] = [0, Number.MAX_VALUE, 0];
            for (; high - low > 1e-3 * target; steps += 1) {
                const middle = middleOf(low, high);
                if (middle < target) low = middle;
                else high = middle;
            }
            expect(steps).toBeLessThan(40);
        }
    });
});

describe('gleiche und fast gleiche Stellen', () => {
    const between = (low: Rational, high: Rational, source: string): Zero => ({
        value: 1,
        exact: null,
        enclosure: { low, high },
        source: term(source),
    });
    const one = rational(1n);

    it('trennt Stellen, deren Schranken sich höchstens berühren', () => {
        const left = between(subtract(one, tenTo(20)), one, 'x-1');
        const right = between(one, add(one, tenTo(20)), 'x-1');
        expect(mergeZeros([right, left])).toEqual({ zeros: [left, right], merged: [] });
        expect(mergeZeros([right, zeroAt(term('1'))]).zeros).toHaveLength(2);
    });

    it('nennt, was es nur mangels Beweis zusammenlegt', () => {
        const wide = between(subtract(one, tenTo(20)), add(one, tenTo(20)), 'x-1');
        const { zeros, merged } = mergeZeros([wide, zeroAt(term('1'))]);
        expect(zeros).toEqual([zeroAt(term('1'))]);
        expect(merged).toHaveLength(1);
    });
});
