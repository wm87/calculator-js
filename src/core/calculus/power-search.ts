import { affordable, Memo, spend, spentSteps } from '../budget.ts';
import { rational, toNumber, type Rational } from '../exact/rational.ts';
import {
    costOfDigits,
    costOfRaised,
    digitsOf,
    FRACTION_COST,
    MAX_BASE_BITS,
    MAX_BITS,
    POWER_COST,
    roundedBits,
    SHARE_BESIDE_LONG,
    TEN,
    timesPower,
    type Factored,
    type Measure,
    type Standard,
} from './number-powers.ts';

/**
 * Sucht zu einer langen Zahl die Potenzen, mit denen sie nach dem Maß aus `number-powers.ts` am
 * wenigsten Aufwand macht. Gesucht wird mit den Vielfachheiten der Primfaktoren; ausgerechnet wird
 * nur, was am Ende dasteht.
 */

/** In so viele Potenzen wird eine Zahl höchstens zerlegt: (5/6)²⁴⁷¹·(20/21)⁷²⁸¹ */
const MAX_POWERS = 3;
/** So viele Exponenten werden für jede dieser Potenzen verfolgt, nach Kosten und nach Länge. */
const MAX_EXPONENTS = 3;
/** Die Vielfachheiten so vieler Primfaktoren verraten den Exponenten. */
const MAX_HEIGHTS = 6;
/** In 27/25 und 49/50 stehen Primfaktoren bis zu dieser Potenz. */
const MAX_MULTIPLICITY = 5;
/** So weit verschiebt ein Zahlenfaktor davor den Exponenten: 1000·(4/5)²⁰ = 2⁴³/5¹⁷ */
const MAX_SHIFT = 4;
/** Eine Potenz muss die Zahl deutlich verkürzen: 2³⁸¹·3¹⁹⁰·… ist keine bessere Form von 385! */
const MAX_REMAINING = 0.7;
/** So lang darf ein Rest noch sein, damit eine Seite des Bruchs als verschwunden gilt. */
const MAX_SIDE_BITS = 16;
/** So viele Vielfachheiten zu prüfen kostet ungefähr einen Schritt, */
const HEIGHTS_PER_STEP = 40;
/** und jeder Exponent so viel wie weitere zehn. */
const HEIGHTS_PER_EXPONENT = 10;
/**
 * So viele Schritte darf die Suche in einer ganzen Rechnung kosten, weit mehr als in üblichen
 * Berichten. Danach stehen lange Zahlen ausgeschrieben da; sonst reichte es am Ende für gar kein
 * Ergebnis.
 */
const MAX_STEPS = 1_000_000;

/** Primfaktoren und ihre Längen in Bits; 2 und 5 stehen immer vorn, denn an ihnen hängen Nullen. */
interface Primes {
    readonly bases: readonly bigint[];
    readonly bits: readonly number[];
}

/** Vielfachheiten in derselben Reihenfolge, unter dem Bruchstrich negativ */
type Heights = readonly number[];

function primesOf(value: Factored): Primes {
    const bases = [...new Set([2n, 5n, ...value.keys()])];
    return { bases, bits: bases.map(roundedBits) };
}

/** Zählt die Längen über und unter dem Bruchstrich zusammen. */
class Tally {
    #upper = 0;
    #lower = 0;

    add(length: number): void {
        if (length > 0) this.#upper += length;
        else this.#lower -= length;
    }

    measure(twos: number, fives: number): Measure {
        const zeros = Math.sign(twos) * Math.min(Math.abs(twos), Math.abs(fives));
        return {
            length: this.#upper + this.#lower,
            side: Math.max(this.#upper, this.#lower),
            zeros: twos * fives > 0 ? zeros : 0,
            bits: this.#upper - this.#lower,
        };
    }
}

function measure({ bits }: Primes, heights: Heights): Measure {
    const tally = new Tally();
    for (let index = 0; index < heights.length; index += 1) {
        tally.add((heights[index] ?? 0) * (bits[index] ?? 0));
    }
    return tally.measure(heights[0] ?? 0, heights[1] ?? 0);
}

/**
 * Maße der Zahl, deren Potenz der gegebenen am nächsten kommt, und des Rests daneben. Das geschieht
 * für jeden möglichen Exponenten, deshalb in einem Durchgang und ohne die Zahlen selbst.
 */
function split({ bits }: Primes, heights: Heights, exponent: number): readonly [Measure, Measure] {
    const [base, rest] = [new Tally(), new Tally()];
    for (let index = 0; index < heights.length; index += 1) {
        const [height, length] = [heights[index] ?? 0, bits[index] ?? 0];
        const root = Math.round(height / exponent);
        base.add(root * length);
        rest.add((height - root * exponent) * length);
    }
    const [twos = 0, fives = 0] = heights;
    const [two, five] = [Math.round(twos / exponent), Math.round(fives / exponent)];
    return [base.measure(two, five), rest.measure(twos - two * exponent, fives - five * exponent)];
}

/** Aufwand, wenn die Zahl ausgeschrieben dasteht */
const costOfPlain = (size: Measure): number =>
    costOfDigits(size) + (size.length > size.bits ? FRACTION_COST : 0);

const without = (heights: Heights, base: Heights, exponent: number): Heights =>
    heights.map((height, index) => height - (base[index] ?? 0) * exponent);

/** Aufwand, wenn neben einer einzigen Potenz mit diesem Exponenten der Rest ausgeschrieben wird */
function costWith(primes: Primes, heights: Heights, exponent: number): number {
    const [base, rest] = split(primes, heights, exponent);
    if (base.length === 0) return Infinity;
    return costOfRaised(base, exponent) + costOfPlain(rest);
}

/**
 * Exponenten, mit denen eine einzelne Potenz der Zahl nahekommt. Stehen mehrere Potenzen
 * nebeneinander, sind es eher die Vielfachheiten der Primfaktoren selbst, und zwar derer, die am
 * meisten zur Länge beitragen.
 */
function likelyExponents(primes: Primes, heights: Heights, standard: Standard): Set<number> {
    const { lowestExponent: lowest } = standard;
    const main = heights
        .map((height, index) => ({ height, length: Math.abs(height * (primes.bits[index] ?? 0)) }))
        .sort((a, b) => b.length - a.length)
        .slice(0, MAX_HEIGHTS)
        .map(({ height }) => Math.abs(height));
    const found = new Map<number, number>();
    for (const height of main) {
        for (let multiplicity = 1; multiplicity <= MAX_MULTIPLICITY; multiplicity += 1) {
            const middle = Math.round(height / multiplicity);
            for (let shift = -MAX_SHIFT; shift <= MAX_SHIFT; shift += 1) {
                const exponent = middle + shift;
                if (exponent < lowest || found.has(exponent)) continue;
                found.set(exponent, costWith(primes, heights, exponent));
            }
        }
    }
    spend(Math.ceil((found.size * (heights.length + HEIGHTS_PER_EXPONENT)) / HEIGHTS_PER_STEP));
    const nearest = [...found].sort(([, a], [, b]) => a - b).map(([exponent]) => exponent);
    const own = main.map(Math.trunc).filter((height) => height >= lowest);
    return new Set([...nearest.slice(0, MAX_EXPONENTS), ...own.slice(0, MAX_EXPONENTS)]);
}

interface Raised {
    readonly base: Heights;
    readonly exponent: number;
}

/**
 * Basen, deren Potenz der Zahl nahekommt. Neben einer großen Zehnerpotenz verrutscht das Komma:
 * 10¹²·1,03²⁰ ist zuerst 10,3²⁰/10⁸.
 */
function basesNear(primes: Primes, heights: Heights, exponent: number): readonly Heights[] {
    const [{ length, bits }, rest] = split(primes, heights, exponent);
    if (length === 0 || length > MAX_BASE_BITS) return [];
    if (rest.length > measure(primes, heights).length * MAX_REMAINING) return [];
    const base = heights.map((height) => Math.round(height / exponent));
    const tens = Math.round(bits / TEN);
    const near = base.map((height, index) => (index < 2 ? height - tens : height));
    return tens === 0 || near.every((height) => height === 0) ? [base] : [base, near];
}

/** 10 oder 1/10 */
const isTen = (primes: Primes, base: Heights): boolean =>
    Math.abs(measure(primes, base).bits) === TEN;

/** Eine Zehnerpotenz lässt daneben keine Nullen stehen: 10⁴⁰²/201 statt (100·10⁴⁰⁰)/201 */
function raise(primes: Primes, heights: Heights, base: Heights, exponent: number): Raised {
    const zeros = Math.floor(Math.abs(measure(primes, heights).zeros));
    return { base, exponent: isTen(primes, base) ? Math.max(exponent, zeros) : exponent };
}

/** Zahl als Produkt hoher Potenzen und eines Rests */
interface Form {
    readonly powers: readonly Raised[];
    readonly rest: Heights;
    /** Länge aller Zahlen, so wie sie dastehen */
    readonly length: number;
    readonly cost: number;
}

/** Form mit dem kleinsten Aufwand aus höchstens `count` Potenzen */
function search(primes: Primes, heights: Heights, standard: Standard, count: number): Form {
    const size = measure(primes, heights);
    let best: Form = {
        powers: [],
        rest: heights,
        length: digitsOf(size),
        cost: costOfPlain(size),
    };
    // Neben einer Potenz steht auch eine Zahl für sich nicht mehr allein: 10²⁰·(8/9)¹⁸⁹
    const limit = count === MAX_POWERS ? standard.limit : MAX_BITS;
    if (size.length <= limit || count === 0) return best;
    const candidates = [...likelyExponents(primes, heights, standard)].flatMap((exponent) =>
        basesNear(primes, heights, exponent).map((base) => raise(primes, heights, base, exponent)),
    );
    for (const power of candidates) {
        const { base, exponent } = power;
        const own = measure(primes, base);
        const cost = costOfRaised(own, exponent);
        if (cost >= best.cost) continue;
        const next = search(primes, without(heights, base, exponent), standard, count - 1);
        if (cost + next.cost >= best.cost) continue;
        best = {
            powers: [power, ...next.powers],
            rest: next.rest,
            length: next.length + own.length + POWER_COST,
            cost: cost + next.cost,
        };
    }
    return best;
}

/** Ob die Potenzen die Zahl so weit verkürzen, dass sie nicht besser ausgeschrieben dasteht */
function isWorthwhile(primes: Primes, heights: Heights, form: Form, standard: Standard): boolean {
    const [size, rest] = [measure(primes, heights), measure(primes, form.rest)];
    const lengthOfSide = ({ length, side }: Measure): number => length - side;
    const isSideGone =
        form.powers.every(({ base }) => lengthOfSide(measure(primes, base)) === 0) &&
        lengthOfSide(size) > MAX_BITS &&
        lengthOfSide(rest) <= MAX_SIDE_BITS;
    // In einer Fakultät finden sich immer irgendwelche Potenzen, aber nie eine allein.
    const rates = form.powers.filter(({ base }) => !isTen(primes, base));
    const beside = rates.length === 1 ? standard.shareOfRate : SHARE_BESIDE_LONG;
    const share = isSideGone ? standard.shareOfSide : beside;
    return form.length < size.length * (rest.length <= MAX_BITS ? standard.share : share);
}

export interface NumberPower {
    readonly base: Rational;
    readonly exponent: number;
}

export interface Written {
    readonly powers: readonly NumberPower[];
    readonly rest: Factored;
    readonly cost: number;
}

function multiplyOut({ bases }: Primes, heights: Heights): Rational {
    let [n, d] = [1n, 1n];
    for (const [index, base] of bases.entries()) {
        const height = heights[index] ?? 0;
        if (height > 0) n *= base ** BigInt(height);
        else d *= base ** BigInt(-height);
    }
    return rational(n, d);
}

/** Ein langer Rechenweg nennt dieselben Zahlen in jedem Schritt wieder. */
const known = new Memo<Written>(2000);
/** Schritte aller Suchen im laufenden Budget */
const spent = new Memo<number>(1);

/** 101³⁶⁵⁰/100³⁶⁵⁰ = (101/100)³⁶⁵⁰; eine kurze Zahl bleibt, wie sie ist. */
export function writeShortest(value: Factored, standard: Standard): Written {
    const counts = [...value].map(([base, { n, d }]) => `${base}^${n}/${d}`);
    const key = `${standard.name} ${counts.join()}`;
    const remembered = known.get(key);
    if (remembered !== undefined) return remembered;
    const total = spent.get('') ?? 0;
    // Ohne Budget gibt es nichts, was die Suche aufbrauchen könnte.
    const isExhausted = total > MAX_STEPS && affordable(Infinity, 1) < Infinity;
    const start = spentSteps();
    const written = findShortest(value, standard, isExhausted ? 0 : MAX_POWERS);
    spent.set('', total + spentSteps() - start);
    known.set(key, written);
    return written;
}

function findShortest(value: Factored, standard: Standard, maxPowers: number): Written {
    const primes = primesOf(value);
    const heights = primes.bases.map((base) => {
        const count = value.get(base);
        return count === undefined ? 0 : toNumber(count);
    });
    const form = search(primes, heights, standard, maxPowers);
    if (form.powers.length === 0 || !isWorthwhile(primes, heights, form, standard)) {
        return { powers: [], rest: value, cost: costOfPlain(measure(primes, heights)) };
    }
    let rest = value;
    const powers = form.powers.map(({ base, exponent }) => {
        const counts = primes.bases.map(
            (prime, index) => [prime, { n: BigInt(base[index] ?? 0), d: 1n }] as const,
        );
        const factors = new Map(counts.filter(([, count]) => count.n !== 0n));
        rest = timesPower(rest, factors, { n: BigInt(-exponent), d: 1n });
        return { base: multiplyOut(primes, base), exponent };
    });
    return { powers, rest, cost: form.cost };
}
