import { SharedMemo, spend } from '../budget.ts';
import type { Bounds } from '../exact/bounds.ts';
import { rational, toNumber, type Rational } from '../exact/rational.ts';
import { enclosureOf, type Formula } from './precise.ts';
import { magnitudeOf } from './scaled.ts';
import { isNumber, number, type SumTerm, type Term } from './term.ts';

/**
 * (1 + x/365)^365 steht im Kern als (x + 365)^365/365^365, und beide Teile liegen außerhalb der
 * Gleitkommazahlen. Wo eine Einschließung daran scheitert, rechnet sie hier noch einmal mit
 * Bereichen, die wie die Zahlen in `scaled.ts` einen eigenen Zweierexponenten haben: [low; high]
 * steht für das 2^bits-Fache davon. Die Grundrechnungen bringt sie selbst mit; sie runden nach außen.
 */

/** Taylorkoeffizienten, jeder in Schranken */
type Jet = readonly Bounds[];

interface Scaled {
    readonly jet: Jet;
    readonly bits: number;
}

/** Grundrechnungen einer Einschließung an einer Stelle, mit gewöhnlichen Gleitkommazahlen */
export interface JetArithmetic {
    readonly add: (a: Jet, b: Jet) => Jet;
    readonly constant: (value: Bounds) => Jet;
    readonly evaluate: (term: Term) => Jet;
    readonly multiply: (a: Jet, b: Jet) => Jet;
    /** uʳ für ein festes r */
    readonly raise: (u: Jet, exponent: Rational) => Jet;
}

/** Außerhalb von 2^±960 hat ein Produkt nicht mehr sicher alle Stellen einer Gleitkommazahl. */
export const ORDINARY_BITS = 960;
/** Um so viele Bits muss sich ein Term ändern können, damit sich die Frage nach dem Bereich lohnt. */
const FAR_BITS = 64;
/** So weit führt eine Potenz in einem Schritt; danach ist auch ihr Quadrat noch eine Gleitkommazahl. */
const STEP_BITS = 500;
/** Zwischen 2^−1000 und 2^1000 ändert ein Faktor 2^k keine Stelle. */
const LARGEST_SHIFT = 1000;
/** Darüber wäre der Zweierexponent selbst keine genaue ganze Zahl mehr. */
const LARGEST_EXPONENT = 2 ** 50;

const NOTHING: Bounds = { low: 0, high: 0 };
const TWO: Bounds = { low: 2, high: 2 };

/** Um so viele Bits ändert sich der Wert, wenn sich x verdoppelt; feste Zahlen zählen mit. */
function reachOf(term: Term): number {
    spend();
    if (term.isConstant) return Math.abs(magnitudeOf(term));
    switch (term.type) {
        case 'variable':
            return 1;
        case 'sum':
            return Math.max(...term.terms.map(reachOf));
        case 'product':
            return term.factors.reduce((total, factor) => total + reachOf(factor), 0);
        case 'power':
            return isNumber(term.exponent) ? reachOf(term.base) * heightOf(term.exponent.value) : 0;
        default:
            return 0;
    }
}

const heightOf = (exponent: Rational): number => Math.abs(toNumber(exponent));

const farTerms = new SharedMemo<boolean>(4000);

/** Ob der Term schon bei gewöhnlichem x den Zahlenbereich verlassen kann und sich hier berechnen lässt */
export const isFar = (term: Term): boolean =>
    !term.isConstant &&
    (term.type === 'sum' || term.type === 'product' || term.type === 'power') &&
    farTerms.recall(term.key, () => !(reachOf(term) <= FAR_BITS));

/** Zweierlogarithmen der Beträge beider Enden, der kleinere zuerst; die genaue 0 stört nicht. */
function sizesOf([{ low, high } = NOTHING]: Jet): readonly [number, number] {
    const [a, b] = [Math.log2(Math.abs(low || high || 1)), Math.log2(Math.abs(high || low || 1))];
    return a < b ? [a, b] : [b, a];
}

/** Um so viele Bits ist der Wert höchstens von 1 entfernt. */
function distanceOf(jet: Jet): number {
    const [least, greatest] = sizesOf(jet);
    return Math.max(-least, greatest);
}

/** Ob alle Koeffizienten bekannt sind und der Wert selbst alle seine Stellen hat */
export const isInRange = (jet: Jet): boolean =>
    distanceOf(jet) <= ORDINARY_BITS && jet.every(({ low, high }) => Number.isFinite(high - low));

/** Ob beim Malnehmen mit einer Zweierpotenz nichts über- oder untergelaufen ist */
const isExact = (value: number, product: number): boolean =>
    value === 0 ||
    (Math.abs(product) >= 2 ** -LARGEST_SHIFT && Math.abs(product) <= 2 ** LARGEST_SHIFT);

const constants = new SharedMemo<{ readonly value: Bounds; readonly bits: number } | null>(1000);

/** Schranken einer Konstanten; `null`, wenn ihr Wert nicht zu bestimmen ist */
const boundsOfConstant = (term: Term): { readonly value: Bounds; readonly bits: number } | null =>
    constants.recall(term.key, () => {
        const size = Math.round(magnitudeOf(term));
        const bits = Math.abs(size) < LARGEST_EXPONENT ? size : 0;
        const share: Formula = {
            type: 'power',
            base: number(rational(2n)),
            exponent: number(rational(BigInt(-bits))),
        };
        const value = enclosureOf({ type: 'product', factors: [share, term] });
        return value === null ? null : { value, bits };
    });

/** Auch der Zweierexponent ist zu groß geworden. */
class BeyondExponents extends Error {}

/** Welches Ende des Werts zwischen 1 und 2 liegt; das andere darf über- oder unterlaufen. */
type Anchor = 'greatest' | 'least';

/** Berechnet an einer Stelle die Teile eines Terms, die den Zahlenbereich verlassen. */
export class ScaledJets {
    readonly #arithmetic: JetArithmetic;
    readonly #anchor: Anchor;
    readonly #known = new Map<string, Scaled>();
    /** Zwischen den Enden eines Werts lagen so viele Größenordnungen, dass eines unterlaufen kann. */
    #isWide = false;
    #least: ScaledJets | null = null;

    constructor(arithmetic: JetArithmetic, anchor: Anchor = 'greatest') {
        this.#arithmetic = arithmetic;
        this.#anchor = anchor;
    }

    /**
     * Ob in der gewöhnlichen Rechnung sicher nichts über- oder unterläuft, auch nicht unterwegs. Eine
     * Summe ist erst an ihrem Ergebnis zu beurteilen: Neben 1 kommt es auf 10^(−400) nicht an.
     */
    isSafe(term: Term): boolean {
        const { evaluate } = this.#arithmetic;
        if (term.type === 'power' && isNumber(term.exponent)) {
            const distance = distanceOf(evaluate(term.base));
            return distance * Math.max(1, heightOf(term.exponent.value)) <= ORDINARY_BITS;
        }
        if (term.type !== 'product') return true;
        let [least, greatest] = [0, 0];
        return term.factors.every((factor) => {
            const [low, high] = sizesOf(evaluate(factor));
            least += low;
            greatest += high;
            return Math.max(-low, high, -least, greatest) <= ORDINARY_BITS;
        });
    }

    /** Koeffizienten des Terms; `null`, wenn auch die Zweierexponenten zu groß werden */
    evaluate(term: Term): Jet | null {
        try {
            const { jet, bits } = this.#remember(term, this.#compute(term));
            return this.#shift(jet, bits);
        } catch (error) {
            if (error instanceof BeyondExponents) return null;
            throw error;
        }
    }

    /**
     * Schranken desselben Terms, an denen das kleinere Ende stimmt. Beide Enden teilen sich einen
     * Zweierexponenten: Reicht (1 + x/365)^729 auf einem breiten Abschnitt von 10^300 bis 10^900,
     * bleibt neben dem größeren vom kleineren nur 0. `null`, wenn nichts davon verloren ging.
     */
    evaluateLeast(term: Term): Jet | null {
        if (!this.#isWide) return null;
        this.#least ??= new ScaledJets(this.#arithmetic, 'least');
        return this.#least.evaluate(term);
    }

    #valueOf(term: Term): Scaled {
        // Verlässt der Teil den Bereich, ist er danach schon mit seinem Zweierexponenten bekannt.
        const jet = term.isConstant ? null : this.#arithmetic.evaluate(term);
        const known = this.#known.get(term.key);
        if (known !== undefined) return known;
        const isOrdinary = jet !== null && isInRange(jet);
        return this.#remember(term, isOrdinary ? this.#settle(jet, 0) : this.#compute(term));
    }

    #remember(term: Term, value: Scaled): Scaled {
        this.#known.set(term.key, value);
        return value;
    }

    #compute(term: Term): Scaled {
        if (term.isConstant) {
            const fixed = boundsOfConstant(term);
            return fixed === null
                ? this.#settle(this.#arithmetic.evaluate(term), 0)
                : { jet: this.#arithmetic.constant(fixed.value), bits: fixed.bits };
        }
        if (term.type === 'sum') return this.#sum(term);
        if (term.type === 'product') {
            return term.factors
                .map((factor) => this.#valueOf(factor))
                .reduce((a, b) => this.#multiply(a, b));
        }
        if (term.type === 'power' && isNumber(term.exponent)) {
            return this.#power(this.#valueOf(term.base), term.exponent.value);
        }
        return this.#settle(this.#arithmetic.evaluate(term), 0);
    }

    #sum({ terms }: SumTerm): Scaled {
        const parts = terms.map((part) => this.#valueOf(part));
        const top = Math.max(...parts.map(({ bits }) => bits));
        const jets = parts.map(({ jet, bits }) => this.#shift(jet, bits - top));
        const total = jets.reduce((a, b) => this.#arithmetic.add(a, b));
        return this.#settle(total, top);
    }

    #multiply(a: Scaled, b: Scaled): Scaled {
        return this.#settle(this.#arithmetic.multiply(a.jet, b.jet), a.bits + b.bits);
    }

    #square(value: Scaled): Scaled {
        const { jet, bits } = this.#multiply(value, value);
        // Quadrate sind nicht negativ; das nutzt die Intervallrechnung sonst nicht aus.
        const [{ low, high } = NOTHING, ...others] = jet;
        return { jet: [{ low: Math.max(0, low), high }, ...others], bits };
    }

    /** (u·2^bits)^(n/d); ist n zu groß, entsteht die Potenz durch Quadrieren aus seinen ersten Stellen. */
    #power(u: Scaled, exponent: Rational): Scaled {
        const { constant, raise } = this.#arithmetic;
        const { n, d } = exponent;
        const [least] = sizesOf(u.jet);
        const distance = this.#anchor === 'least' ? Math.abs(least) : distanceOf(u.jet);
        const reach = heightOf(exponent) * Math.max(1, distance);
        const doublings = reach < Infinity ? Math.ceil(Math.log2(reach / STEP_BITS)) : 0;
        // Bei negativem n aus Potenzen von 1/u: Neben u wüchse der Bereich um seine eigene Breite.
        const [count, unit] = n < 0n ? [-n, -1n] : [n, 1n];
        const first = doublings > 0 ? rational((count >> BigInt(doublings)) * unit, d) : exponent;
        let result = this.#settle(raise(u.jet, first), 0);
        const root = doublings > 0 ? this.#settle(raise(u.jet, rational(unit, d)), 0) : u;
        for (let k = doublings - 1; k >= 0; k -= 1) {
            result = this.#square(result);
            if ((count >> BigInt(k)) % 2n !== 0n) result = this.#multiply(result, root);
        }
        // Von bits·n/d geht der ganze Teil in den Zweierexponenten, der Rest ist eine Potenz von 2.
        const total = BigInt(u.bits) * n;
        const rest = total % d;
        const shifted = this.#settle(result.jet, result.bits + Number((total - rest) / d));
        if (rest === 0n) return shifted;
        const share = raise(constant(TWO), rational(rest, d));
        return this.#multiply(shifted, { jet: share, bits: 0 });
    }

    /** Ein Ende des Werts kommt zwischen 1 und 2, was fehlt, in den Zweierexponenten. */
    #settle(jet: Jet, bits: number): Scaled {
        spend();
        if (!(Math.abs(bits) < LARGEST_EXPONENT)) throw new BeyondExponents();
        const [least, greatest] = sizesOf(jet);
        this.#isWide ||= greatest - least > STEP_BITS;
        const size = Math.floor(this.#anchor === 'least' ? least : greatest);
        if (!Number.isFinite(size)) return { jet, bits };
        return { jet: this.#shift(jet, -size), bits: bits + size };
    }

    /** Das 2^bits-Fache; nach drei Schritten ist jede Gleitkommazahl über- oder untergelaufen. */
    #shift(jet: Jet, bits: number): Jet {
        let result = jet;
        for (let step = 0, rest = bits; rest !== 0 && step < 3; step += 1) {
            const own = Math.max(-LARGEST_SHIFT, Math.min(LARGEST_SHIFT, rest));
            const factor = 2 ** own;
            result = result.map((range) => this.#timesPowerOfTwo(range, factor));
            rest -= own;
        }
        return result;
    }

    #timesPowerOfTwo(range: Bounds, factor: number): Bounds {
        // Dasselbe Objekt, denn für die Grundrechnungen kann es „überall null“ bedeuten.
        if (range.low === 0 && range.high === 0) return range;
        const [low, high] = [range.low * factor, range.high * factor];
        if (isExact(range.low, low) && isExact(range.high, high)) return { low, high };
        return this.#arithmetic.multiply([range], [{ low: factor, high: factor }])[0] ?? range;
    }
}
