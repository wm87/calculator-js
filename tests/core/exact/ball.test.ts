import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
    BallArithmetic,
    Imprecise,
    ONE_BALL,
    signOf,
    toDouble,
    topOf,
    Undefined,
    Unreachable,
    ZERO_BALL,
    type Ball,
} from '../../../src/core/exact/ball.ts';
import {
    add,
    divide,
    multiply,
    ONE,
    parseRational,
    rational,
    ZERO,
    type Rational,
} from '../../../src/core/exact/rational.ts';

const TWO: Ball = { m: 2n, r: 0n, e: 0 };

function number(source: string): Rational {
    const value = parseRational(source);
    if (value === null) throw new Error(source);
    return value;
}

const isAtMost = (a: Rational, b: Rational): boolean => a.n * b.d <= b.n * a.d;

/** Der Ball als Intervall aus Brüchen */
function endsOf({ m, r, e }: Ball): readonly [Rational, Rational] {
    const scale = e >= 0 ? rational(1n << BigInt(e)) : rational(1n, 1n << BigInt(-e));
    return [multiply(rational(m - r), scale), multiply(rational(m + r), scale)];
}

/** Ob der wahre Wert, von dem nur `low` und `high` bekannt sind, im Ball liegen kann */
function encloses(ball: Ball, low: Rational, high = low): boolean {
    const [from, to] = endsOf(ball);
    return isAtMost(from, high) && isAtMost(low, to);
}

const power = (base: Rational, exponent: number): Rational =>
    Array.from({ length: exponent }, () => base).reduce(multiply, ONE);

/** Taylorreihe Σ sign(n)·xⁿ/n! mit einer Schranke für den Rest, ganz ohne Festkomma */
function taylor(x: Rational, sign: (n: number) => number): readonly [Rational, Rational] {
    let term = ONE;
    let total = ZERO;
    const count = 60;
    for (let n = 0; n < count; n += 1) {
        total = add(total, multiply(term, rational(BigInt(sign(n)))));
        term = multiply(term, divide(x, rational(BigInt(n + 1))));
    }
    const size = { n: term.n < 0n ? -term.n : term.n, d: term.d };
    const rest = multiply(size, rational(2n));
    return [add(total, { n: -rest.n, d: rest.d }), add(total, rest)];
}

const fraction = fc
    .tuple(fc.integer({ min: -4000, max: 4000 }), fc.integer({ min: 1, max: 999 }))
    .map(([n, d]) => rational(BigInt(n), BigInt(d)));
/** Zwischen −4 und 4, wo die Taylorreihe schnell genug ist */
const small = fc
    .tuple(fc.integer({ min: -4000, max: 4000 }), fc.integer({ min: 1000, max: 1999 }))
    .map(([n, d]) => rational(BigInt(n), BigInt(d)));
const precision = fc.constantFrom(64, 128, 300);

describe('Zahlen mit Fehlerschranke', () => {
    it('schließen Summe, Produkt und Quotient von Brüchen ein', async () => {
        await fc.assert(
            fc.property(fraction, fraction, precision, (x, y, bits) => {
                const arithmetic = new BallArithmetic(bits);
                const [a, b] = [arithmetic.fromRational(x), arithmetic.fromRational(y)];
                expect(encloses(arithmetic.add(a, b), add(x, y))).toBe(true);
                expect(encloses(arithmetic.multiply(a, b), multiply(x, y))).toBe(true);
                fc.pre(y.n !== 0n);
                expect(encloses(arithmetic.divide(a, b), divide(x, y))).toBe(true);
                expect(encloses(arithmetic.integerPower(b, -5n), divide(ONE, power(y, 5)))).toBe(
                    true,
                );
            }),
        );
    });

    it('schließen eˣ, sin x und cos x ein, wie die Taylorreihe in Brüchen zeigt', async () => {
        await fc.assert(
            fc.property(small, precision, (x, bits) => {
                const arithmetic = new BallArithmetic(bits);
                const ball = arithmetic.fromRational(x);
                const { sine, cosine } = arithmetic.wave(ball);
                expect(encloses(arithmetic.exp(ball), ...taylor(x, () => 1))).toBe(true);
                expect(encloses(sine, ...taylor(x, (n) => [0, 1, 0, -1][n % 4] ?? 0))).toBe(true);
                expect(encloses(cosine, ...taylor(x, (n) => [1, 0, -1, 0][n % 4] ?? 0))).toBe(true);
            }),
        );
    });

    it('kehren ihre Umkehrfunktionen um', async () => {
        await fc.assert(
            fc.property(small, precision, (x, bits) => {
                const arithmetic = new BallArithmetic(bits);
                const ball = arithmetic.fromRational(x);
                expect(encloses(arithmetic.ln(arithmetic.exp(ball)), x)).toBe(true);
                const { sine, cosine } = arithmetic.wave(arithmetic.atan(ball));
                expect(encloses(arithmetic.divide(sine, cosine), x)).toBe(true);
                const root = arithmetic.squareRoot(arithmetic.multiply(ball, ball));
                expect(encloses(root, x.n < 0n ? { n: -x.n, d: x.d } : x)).toBe(true);
                const inside = multiply(x, rational(1n, 5n));
                const angle = arithmetic.asin(arithmetic.fromRational(inside));
                expect(encloses(arithmetic.wave(angle).sine, inside)).toBe(true);
                const sum = arithmetic.add(angle, arithmetic.acos(arithmetic.fromRational(inside)));
                const difference = arithmetic.subtract(sum, arithmetic.divide(arithmetic.pi, TWO));
                expect(encloses(difference, ZERO)).toBe(true);
            }),
        );
    });

    it('kehren sinh, cosh und tanh um', async () => {
        await fc.assert(
            fc.property(small, precision, (x, bits) => {
                const arithmetic = new BallArithmetic(bits);
                const ball = arithmetic.fromRational(x);
                expect(encloses(arithmetic.asinh(arithmetic.hyperbolic(ball, -1)), x)).toBe(true);
                expect(encloses(arithmetic.atanh(arithmetic.tanh(ball)), x)).toBe(true);
                const steep = add(x.n < 0n ? { n: -x.n, d: x.d } : x, ONE);
                const cosh = arithmetic.hyperbolic(arithmetic.fromRational(steep), 1);
                expect(encloses(arithmetic.acosh(cosh), steep)).toBe(true);
            }),
        );
    });

    it('erfüllen cosh² − sinh² = 1 und tanh = sinh/cosh', async () => {
        await fc.assert(
            fc.property(small, precision, (x, bits) => {
                const arithmetic = new BallArithmetic(bits);
                const ball = arithmetic.fromRational(x);
                const [sinh, cosh] = [
                    arithmetic.hyperbolic(ball, -1),
                    arithmetic.hyperbolic(ball, 1),
                ];
                const squares = arithmetic.subtract(
                    arithmetic.multiply(cosh, cosh),
                    arithmetic.multiply(sinh, sinh),
                );
                expect(encloses(squares, ONE)).toBe(true);
                const difference = arithmetic.subtract(
                    arithmetic.tanh(ball),
                    arithmetic.divide(sinh, cosh),
                );
                expect(encloses(difference, ZERO)).toBe(true);
            }),
        );
    });

    it.each([
        ['π', (a: BallArithmetic) => a.pi, '3.14159265358979323846264338327950288419716939937510'],
        [
            'γ',
            (a: BallArithmetic) => a.gamma,
            '0.57721566490153286060651209008240243104215933593992',
        ],
        [
            'e',
            (a: BallArithmetic) => a.exp(ONE_BALL),
            '2.71828182845904523536028747135266249775724709369995',
        ],
        [
            'ln 2',
            (a: BallArithmetic) => a.ln(TWO),
            '0.69314718055994530941723212145817656807550013436025',
        ],
    ])('kennen %s auf 50 Stellen', (_, compute, digits) => {
        const known = number(digits);
        const unit = number('1E-50');
        for (const bits of [64, 200, 1000]) {
            const ball = compute(new BallArithmetic(bits));
            expect(encloses(ball, add(known, { n: -unit.n, d: unit.d }), add(known, unit))).toBe(
                true,
            );
            expect(topOf({ m: ball.r, r: 0n, e: ball.e })).toBeLessThan(8 - bits);
        }
    });

    it('unterscheiden „nicht definiert“, „zu ungenau“ und „unerreichbar“', () => {
        const arithmetic = new BallArithmetic(64);
        const minusOne: Ball = { m: -1n, r: 0n, e: 0 };
        const aroundZero: Ball = { m: 1n, r: 5n, e: -60 };
        expect(() => arithmetic.divide(ONE_BALL, ZERO_BALL)).toThrow(Undefined);
        expect(() => arithmetic.divide(ONE_BALL, aroundZero)).toThrow(Imprecise);
        expect(() => arithmetic.ln(ZERO_BALL)).toThrow(Undefined);
        expect(() => arithmetic.ln(aroundZero)).toThrow(Imprecise);
        expect(() => arithmetic.squareRoot(minusOne)).toThrow(Undefined);
        expect(() => arithmetic.squareRoot(aroundZero)).toThrow(Imprecise);
        expect(() => arithmetic.asin(TWO)).toThrow(Undefined);
        expect(() => arithmetic.atanh(ONE_BALL)).toThrow(Undefined);
        expect(() => arithmetic.atanh(minusOne)).toThrow(Undefined);
        expect(() => arithmetic.atanh(TWO)).toThrow(Undefined);
        expect(() => arithmetic.acosh(minusOne)).toThrow(Undefined);
        expect(() => arithmetic.acosh(ZERO_BALL)).toThrow(Undefined);
        expect(() => arithmetic.exp({ m: 1n, r: 0n, e: 60 })).toThrow(Unreachable);
        expect(() => arithmetic.wave({ m: 1n, r: 0n, e: 40_000 })).toThrow(Unreachable);
        expect(() => arithmetic.Ei(ZERO_BALL)).toThrow(Undefined);
    });

    it('nennen e hoch einer riesigen negativen Zahl nur dann null, wenn alle möglichen es sind', () => {
        const arithmetic = new BallArithmetic(128);
        const { m, r, e } = arithmetic.exp({ m: -1n, r: 0n, e: 60 });
        expect(topOf({ m, r, e })).toBeLessThan(-(2 ** 49));
        // Dieser Ball reicht von −2⁵² bis −2²¹; e hoch −2²¹ ist viel größer als 2^(−2⁵⁰).
        const wide: Ball = { m: -(2n ** 30n), r: 2n ** 30n - 1n, e: 21 };
        expect(() => arithmetic.exp(wide)).toThrow(Imprecise);
    });

    it('bleiben exakt, solange nichts gerundet wird', () => {
        const arithmetic = new BallArithmetic(64);
        const quarter = arithmetic.divide(ONE_BALL, { m: 4n, r: 0n, e: 0 });
        expect(signOf(arithmetic.subtract(arithmetic.squareRoot(quarter), quarter))).toBe(1);
        const half = arithmetic.squareRoot(quarter);
        expect(signOf(arithmetic.subtract(arithmetic.multiply(half, half), quarter))).toBe(0);
        expect(signOf(arithmetic.hyperbolic(ZERO_BALL, -1))).toBe(0);
        expect(arithmetic.ln(ONE_BALL)).toEqual(ZERO_BALL);
        expect(signOf({ m: 1n, r: 5n, e: 0 })).toBeNull();
    });

    it.each([
        [1n, 0, 1],
        [3n, -1, 1.5],
        [1n, -1074, Number.MIN_VALUE],
        [1n << 1200n, -1200, 1],
        [(1n << 1100n) + 1n, -2174, Number.MIN_VALUE],
        [-1n, 1024, -Infinity],
        [1n, -5000, 0],
        [0n, 5000, 0],
        [9007199254740993n, 0, 9007199254740992],
    ])('werden richtig zur Gleitkommazahl: %d·2^%d', (m, e, expected) => {
        expect(toDouble(m, e)).toBe(expected);
    });
});
