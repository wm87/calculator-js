import {
    absolute,
    add,
    bitLength,
    leastCommonMultiple,
    multiply,
    ONE,
    ZERO,
    type Rational,
} from '../exact/rational.ts';
import type { Formula } from './precise.ts';

/**
 * Wie nahe eine algebraische Zahl der Null kommen kann, ohne null zu sein. Liegt ein Wert aus
 * Brüchen, Wurzeln und Winkelfunktionen rationaler Winkel noch näher bei null, ist er null: So wird
 * cos 20° − cos 40° − cos 80° = 0 aus einer endlichen Rechnung zum Beweis.
 *
 * Nach Burnikel, Funke, Mehlhorn, Schirra und Schmitt: Jeder solche Wert ist ein Quotient U/L aus
 * ganzen algebraischen Zahlen. Sind alle Konjugierten von U höchstens 2ᵘ und die von L höchstens 2ˡ
 * groß und hat der Körper den Grad D, dann ist das Produkt der Konjugierten von U eine ganze Zahl
 * ungleich null, also |U| ≥ 2^(−(D − 1)·u) und |U/L| ≥ 2^(−(D − 1)·u − l).
 */

/** Zweierlogarithmen der Schranken für Zähler und Nenner */
interface Size {
    readonly u: number;
    readonly l: number;
}

/** Der Wert ist vielleicht nicht algebraisch, etwa bei π oder ln 2. */
class NotAlgebraic extends Error {}

/** Einheitswurzeln höherer Ordnung ergäben unbrauchbar kleine Schranken. */
const MAX_ORDER = 1_000_000n;
/** Fängt die Rundungen der Logarithmen auf. */
const MARGIN = 1.001;

const inverse = ({ u, l }: Size): Size => ({ u: l, l: u });
const times = (a: Size, b: Size): Size => ({ u: a.u + b.u, l: a.l + b.l });

function plus(a: Size, b: Size): Size {
    const [x, y] = [a.u + b.l, a.l + b.u];
    const high = Math.max(x, y);
    return { u: high + Math.log2(1 + 2 ** (Math.min(x, y) - high)), l: a.l + b.l };
}

function totient(order: number): number {
    let [rest, result] = [order, order];
    for (let prime = 2; prime * prime <= rest; prime += 1) {
        if (rest % prime !== 0) continue;
        while (rest % prime === 0) rest /= prime;
        result -= result / prime;
    }
    return rest > 1 ? result - result / rest : result;
}

/** a + b·π mit Brüchen a und b; `null` für alles andere */
type Angle = readonly [plain: Rational, turns: Rational];

function angleOf(formula: Formula): Angle | null {
    switch (formula.type) {
        case 'number':
            return [formula.value, ZERO];
        case 'constant':
            return formula.name === 'π' ? [ZERO, ONE] : null;
        case 'sum':
            return formula.terms.reduce<Angle | null>(
                (total, part) => {
                    const next = total === null ? null : angleOf(part);
                    if (total === null || next === null) return null;
                    return [add(total[0], next[0]), add(total[1], next[1])];
                },
                [ZERO, ZERO],
            );
        case 'product':
            return formula.factors.reduce<Angle | null>(
                (result, part) => {
                    const next = result === null ? null : angleOf(part);
                    if (result === null || next === null) return null;
                    const [[a, b], [c, d]] = [result, next];
                    if (b.n !== 0n && d.n !== 0n) return null;
                    return [multiply(a, c), add(multiply(a, d), multiply(b, c))];
                },
                [ONE, ZERO],
            );
        default:
            return null;
    }
}

class Bound {
    /** Produkt der Grade aller verschiedenen Wurzeln */
    #degree = 1;
    /** Alle Winkelfunktionen liegen im Körper der Einheitswurzeln dieser Ordnung. */
    #order = 1n;
    readonly #known = new Map<Formula | string, Size>();

    /** Höchster Exponent e, für den aus |Wert| < 2ᵉ folgt, dass der Wert null ist */
    exponentOf(formula: Formula): number {
        const { u, l } = this.#sizeOf(formula);
        // Kosinus und Sinus sind reell, das halbiert den Grad des Kreisteilungskörpers.
        const degree = this.#degree * Math.max(1, totient(Number(this.#order)) / 2);
        return -Math.ceil(((degree - 1) * Math.max(0, u) + Math.max(0, l)) * MARGIN) - 1;
    }

    #sizeOf(formula: Formula): Size {
        const identity = formula.key ?? formula;
        const known = this.#known.get(identity);
        if (known !== undefined) return known;
        const size = this.#compute(formula);
        this.#known.set(identity, size);
        return size;
    }

    #compute(formula: Formula): Size {
        switch (formula.type) {
            case 'number':
                return { u: bitLength(formula.value.n), l: bitLength(formula.value.d - 1n) };
            case 'sum':
                return formula.terms.map((part) => this.#sizeOf(part)).reduce(plus);
            case 'product':
                return formula.factors.map((part) => this.#sizeOf(part)).reduce(times);
            case 'power': {
                const { base, exponent } = formula;
                if (exponent.type !== 'number') throw new NotAlgebraic();
                return this.#power(this.#sizeOf(base), exponent.value);
            }
            case 'function':
                if (formula.name === 'abs') return this.#sizeOf(formula.argument);
                return this.#wave(formula.name, formula.argument);
            default:
                throw new NotAlgebraic();
        }
    }

    #power(base: Size, { n, d }: Rational): Size {
        const [count, index] = [Number(absolute(n)), Number(d)];
        const whole = { u: base.u * count, l: base.l * count };
        const { u, l } = n < 0n ? inverse(whole) : whole;
        if (index === 1) return { u, l };
        this.#degree *= index;
        // ᵏ√(U/L) ist sowohl ᵏ√(U·Lᵏ⁻¹)/L als auch U/ᵏ√(Uᵏ⁻¹·L); besser ist der kleinere Zähler.
        return u >= l
            ? { u: (u + (index - 1) * l) / index, l }
            : { u, l: ((index - 1) * u + l) / index };
    }

    /** 2·cos(2πp/N) ist die Summe zweier Einheitswurzeln der Ordnung N. */
    #wave(name: string, argument: Formula): Size {
        const angle = angleOf(argument);
        if (!['cos', 'sin', 'tan'].includes(name) || angle?.[0].n !== 0n) throw new NotAlgebraic();
        const order = leastCommonMultiple(this.#order, 2n * angle[1].d);
        // Der Sinus ist der Kosinus des Ergänzungswinkels zu 90°.
        this.#order = name === 'cos' ? order : leastCommonMultiple(order, 4n);
        if (this.#order > MAX_ORDER) throw new NotAlgebraic();
        return { u: 1, l: 1 };
    }
}

/**
 * Exponent e mit der Eigenschaft: Ist der Wert der Formel dem Betrag nach kleiner als 2ᵉ, dann ist er
 * null. −Infinity, wo sich darüber nichts sagen lässt.
 */
export function separationOf(formula: Formula): number {
    try {
        return new Bound().exponentOf(formula);
    } catch (error) {
        if (error instanceof NotAlgebraic) return -Infinity;
        throw error;
    }
}
