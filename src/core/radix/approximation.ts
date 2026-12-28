import { spend } from '../budget.ts';
import { undecidable } from '../calculus/precise.ts';
import {
    BallArithmetic,
    Imprecise,
    negateBall,
    topOf,
    Unreachable,
    ZERO_BALL,
    type Ball,
} from '../exact/ball.ts';
import { absolute, multiply, rational, type Rational } from '../exact/rational.ts';
import type { Answer } from './answer.ts';
import { powerOf } from './positional.ts';
import { MAX_EXACT_BITS, tooLarge } from './tokenize.ts';

/**
 * Zahl, die von einem gerundeten ANS abhängt: ihr Wert beim gerundeten ANS und Schranken für ihre
 * Steigung, solange ANS innerhalb seiner Fehlerschranke bleibt. Nach dem Mittelwertsatz folgt daraus
 * die eigene Fehlerschranke. So hebt sich auch ANS − ANS auf, denn es ist zweimal dieselbe Zahl.
 */
export interface Approximation {
    readonly center: Ball;
    readonly slope: Ball;
}
export type Quantity = Approximation | Rational;

export const isRounded = (value: Quantity): value is Approximation => 'slope' in value;

/** Ein ANS hat höchstens 50 sichere Ziffern, also 167 Bit; der Rest fängt Rundungen auf. */
const MANTISSA_BITS = 320;
/** Aufwand eines Rechenschritts in Mikrosekunden */
const STEPS = 10;
/**
 * Um so viel muss ein Wert seine Fehlerschranke übertreffen. Damit steht in jeder Basis mindestens
 * eine Ziffer fest.
 */
const MIN_CERTAINTY = 10_000n;

const toRational = (m: bigint, e: number): Rational => multiply(rational(m), powerOf(2, e));

/** Alle Zahlen, deren Betrag den größten der Kugel nicht übersteigt */
const around = ({ m, r, e }: Ball): Ball => ({ m: 0n, r: absolute(m) + r, e });

/** Rechnet mit Zahlen, die von einem gerundeten ANS abhängen, und schließt den wahren Wert ein. */
export class RoundedArithmetic {
    readonly #balls = new BallArithmetic(MANTISSA_BITS);
    /** Abweichung des wahren ANS vom gerundeten */
    readonly #deviation: Ball;
    readonly ans: Approximation;

    constructor(value: Rational, error: Rational) {
        const { m, r, e } = this.#balls.fromRational(value);
        // Was hier beim Runden wegfällt, zählt zur Abweichung; der Mittelpunkt selbst bleibt genau.
        this.#deviation = this.#balls.add(around(this.#balls.fromRational(error)), {
            m: 0n,
            r,
            e,
        });
        this.ans = { center: { m, r: 0n, e }, slope: { m: 1n, r: 0n, e: 0 } };
    }

    add(a: Quantity, b: Quantity): Quantity {
        const [x, y] = [this.#lift(a), this.#lift(b)];
        return this.#settle(() => ({
            center: this.#balls.add(x.center, y.center),
            slope: this.#balls.add(x.slope, y.slope),
        }));
    }

    negate(a: Approximation): Approximation {
        return { center: negateBall(a.center), slope: negateBall(a.slope) };
    }

    multiply(a: Quantity, b: Quantity): Quantity {
        const [x, y] = [this.#lift(a), this.#lift(b)];
        const balls = this.#balls;
        return this.#settle(() => ({
            center: balls.multiply(x.center, y.center),
            slope: balls.add(
                balls.multiply(x.slope, this.#rangeOf(y)),
                balls.multiply(y.slope, this.#rangeOf(x)),
            ),
        }));
    }

    divide(a: Quantity, b: Quantity): Quantity {
        const [x, y] = [this.#lift(a), this.#lift(b)];
        const balls = this.#balls;
        return this.#settle(() => {
            const divisor = this.#rangeOf(y);
            const quotient = balls.divide(this.#rangeOf(x), divisor);
            const change = balls.subtract(x.slope, balls.multiply(quotient, y.slope));
            return {
                center: balls.divide(x.center, y.center),
                slope: balls.divide(change, divisor),
            };
        });
    }

    power(base: Approximation, exponent: bigint): Quantity {
        if (exponent === 0n) return rational(1n);
        const balls = this.#balls;
        return this.#settle(() => {
            const reduced = balls.integerPower(this.#rangeOf(base), exponent - 1n);
            const factor = balls.multiply(balls.fromRational(rational(exponent)), reduced);
            return {
                center: balls.integerPower(base.center, exponent),
                slope: balls.multiply(factor, base.slope),
            };
        });
    }

    /** Wert samt Fehlerschranke; ein zu grob bekannter ist keiner, auch nicht ungefähr 0. */
    toAnswer(value: Approximation): Answer {
        const { m, r, e } = this.#rangeOf(value);
        if (r * MIN_CERTAINTY > absolute(m)) throw undecidable();
        return { value: toRational(m, e), error: toRational(r, e) };
    }

    /** Alle Werte, die zu einem ANS innerhalb seiner Fehlerschranke gehören */
    #rangeOf({ center, slope }: Approximation): Ball {
        return this.#balls.add(center, this.#balls.multiply(slope, this.#deviation));
    }

    #lift(value: Quantity): Approximation {
        if (isRounded(value)) return value;
        return { center: this.#balls.fromRational(value), slope: ZERO_BALL };
    }

    /** Begrenzt die Größe wie bei genauen Zahlen. Was nicht von ANS abhängt, ist wieder genau. */
    #settle(compute: () => Approximation): Quantity {
        spend(STEPS);
        try {
            const result = compute();
            const { center, slope } = result;
            const top = topOf(this.#rangeOf(result));
            if (Number.isFinite(top) && Math.abs(top) > MAX_EXACT_BITS) throw tooLarge();
            const isExact = center.r === 0n && slope.m === 0n && slope.r === 0n;
            return isExact ? toRational(center.m, center.e) : result;
        } catch (error) {
            if (error instanceof Imprecise) throw undecidable();
            if (error instanceof Unreachable) throw tooLarge();
            throw error;
        }
    }
}
