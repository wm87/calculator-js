import {
    absolute,
    add,
    bitLength,
    divide,
    fromNumber,
    isLess,
    multiply,
    negate,
    rational,
    toNumber,
    type Rational,
} from '../exact/rational.ts';
import { certainSignNear, preciseDecimal } from './precise.ts';
import { contains, RangeProgram, type Range } from './range.ts';
import { number, type Term } from './term.ts';
import { zeroAt, type Enclosure, type Zero } from './zero.ts';

/**
 * Schranken einer Stelle: bewiesene als Brüche und Umgebungen aus Gleitkommazahlen. Mit Brüchen
 * lassen sich auch Nullstellen unterscheiden, zwischen denen keine Gleitkommazahl mehr liegt.
 */

type Sign = -1 | 0 | 1;

/** So genau, relativ gerechnet, ist jede numerische Nullstelle mindestens. */
export const ZERO_WIDTH = 2 ** -46;
/** Stellen, auf die ein exakter Wert eingeschlossen wird */
const DIGITS = 60;
const MARGIN = 10n ** 55n;
/** Halbierungen, bis eine Stelle auf rund 40 Ziffern feststeht */
const HALVINGS = 100;
/** Geltende Bits, mit denen an einer Stelle gerechnet wird; mehr verlängerten nur die Brüche. */
const SOURCE_BITS = 320;
const LARGEST = Number.MAX_VALUE;

export function around(x: number, share: number): Range {
    const reach = Math.max(Number.MIN_VALUE, Math.abs(x) * share);
    const { MAX_VALUE } = Number;
    return { low: Math.max(x - reach, -MAX_VALUE), high: Math.min(x + reach, MAX_VALUE) };
}

export const exactly = ({ low, high }: Range): Enclosure => ({
    low: fromNumber(low),
    high: fromNumber(high),
});

/** Eine Gleitkommazahl unter dem Wert; über dem Zahlenbereich ist das die größte, die es gibt. */
function floatBelow(value: Rational): number {
    const rounded = toNumber(value);
    if (rounded === Infinity) return LARGEST;
    return rounded - Math.max(Number.MIN_VALUE, Math.abs(rounded) * 2 ** -52);
}

/** Schranken nach außen auf Gleitkommazahlen gerundet, jenseits der größten bis ±∞ */
export const outward = ({ low, high }: Enclosure): Range => ({
    low: floatBelow(low),
    high: 0 - floatBelow(negate(high)),
});

/** Eine Umgebung, die nur etwas breiter ist als der Fehler beim Runden auf 60 Ziffern */
export function surround(value: Rational): Enclosure {
    const margin = rational(absolute(value.n), value.d * MARGIN);
    return { low: add(value, negate(margin)), high: add(value, margin) };
}

/** Schranken um einen exakten oder gerundeten Wert; `null`, wo er sich nicht bestimmen lässt */
export function boundsOf({ value, exact, enclosure }: Zero): Enclosure | null {
    if (enclosure !== undefined) return enclosure;
    if (exact === null) {
        return Number.isFinite(value) ? exactly(around(value, ZERO_WIDTH)) : null;
    }
    // Ein Extremum dicht vor dem Rand 6 ist nur von der 6 selbst zu unterscheiden, nicht von einer
    // Umgebung.
    if (exact.type === 'number') return { low: exact.value, high: exact.value };
    const decimal = preciseDecimal(exact, DIGITS);
    return decimal && surround(decimal);
}

/** Dieselbe Zahl, auf so viele geltende Bits nach unten gerundet */
export function shorten({ n, d }: Rational, bits: number): Rational {
    const shift = BigInt(Math.max(0, bits - bitLength(n) + bitLength(d)));
    const scaled = n << shift;
    const quotient = scaled / d;
    const isRounded = scaled % d !== 0n && n < 0n;
    return rational(isRounded ? quotient - 1n : quotient, 1n << shift);
}

/** Zweierlogarithmus des Betrags, auf ein Bit genau */
const sizeOf = ({ n, d }: Rational): number => bitLength(n) - bitLength(d);

/**
 * Nach außen gerundete Schranken; die einer Polynomnullstelle können Tausende von Ziffern haben. Bei
 * großen Zahlen zählen die Bits erst ab dem Komma, sonst bliebe von arsinh(e) − 10³⁰⁸ nur die Potenz.
 */
const shortenBounds = ({ low, high }: Enclosure): Enclosure => {
    const bits = SOURCE_BITS + Math.max(0, sizeOf(low), sizeOf(high));
    return { low: shorten(low, bits), high: negate(shorten(negate(high), bits)) };
};

/** Schranken, die auch neben einem riesigen Summanden noch rund 60 Stellen nach dem Komma nennen */
export function closeBoundsOf(zero: Zero): Enclosure | null {
    const bounds = boundsOf(zero);
    if (bounds === null || zero.exact === null) return bounds;
    const digits = Math.ceil(Math.max(0, sizeOf(bounds.low)) * Math.log10(2));
    const decimal = digits === 0 ? null : preciseDecimal(zero.exact, DIGITS + digits);
    if (decimal === null) return bounds;
    const margin = { n: 1n, d: MARGIN };
    return { low: add(decimal, negate(margin)), high: add(decimal, margin) };
}

export const middleOfBounds = ({ low, high }: Enclosure): Rational =>
    multiply(add(low, high), { n: 1n, d: 2n });

/** Teilungsstelle: bei Rändern verschiedener Größenordnung deren geometrisches Mittel */
export function middleOf(low: number, high: number): number {
    if (low === high) return low;
    if (low < 0 && high > 0) return 0;
    if (high <= 0) return 0 - middleOf(0 - high, 0 - low);
    const top = Math.min(high, LARGEST);
    // Zur Null hin schrumpft das Intervall immer schneller, in einem Dutzend Schritten bis zur
    // kleinsten Gleitkommazahl; erst darunter bleibt nur die Null.
    if (low === 0) {
        if (top > 0.25) return top > 1 ? 1 : 0.125;
        return Math.max(top * top, top > Number.MIN_VALUE ? Number.MIN_VALUE : 0);
    }
    if (top > 16 * low) return Math.sqrt(low) * Math.sqrt(top);
    return low + (top - low) / 2;
}

/** Bruch zwischen zwei anderen, auch wenn dazwischen keine Gleitkommazahl mehr liegt */
function between(low: Rational, high: Rational): Rational {
    const [from, to] = [toNumber(low), toNumber(high)];
    const middle = middleOf(from, to);
    return from < middle && middle < to ? fromNumber(middle) : middleOfBounds({ low, high });
}

/**
 * Abstände vom Rand als Zweierexponenten, gemessen an der Breite, wenn der Term am Rand selbst keinen
 * Wert hat. Die Lösung 10⁻³⁷⁵ von 200!·x + ∛x = 1 liegt noch viel dichter an der Null als jede
 * Gleitkommazahl.
 */
const INSETS = [64n, 256n, 1024n, 4096n] as const;

type SignedPlace = readonly [place: Rational, sign: Sign];

/** Ein Rand mit seinem Vorzeichen oder Stellen dicht daneben im Inneren */
function signedEnds(term: Term, end: Rational, other: Rational): readonly SignedPlace[] {
    const sign = certainSignNear(term, number(end));
    if (sign !== null) return [[end, sign]];
    const width = add(other, negate(end));
    return INSETS.flatMap((bits): SignedPlace[] => {
        const inside = add(end, multiply(width, { n: 1n, d: 1n << bits }));
        const own = certainSignNear(term, number(inside));
        return own === null ? [] : [[inside, own]];
    });
}

/** Zwei Stellen mit verschiedenen Vorzeichen, je eine an jedem Rand */
function changeBetween(
    term: Term,
    { low, high }: Enclosure,
): readonly [SignedPlace, SignedPlace] | null {
    const ends = signedEnds(term, high, low);
    for (const start of signedEnds(term, low, high)) {
        const end = ends.find(([, sign]) => sign !== 0 && sign === -start[1]);
        if (end !== undefined) return [start, end];
    }
    return null;
}

/**
 * Engt die Stelle ein, an der einer der Terme das Vorzeichen wechselt. Zwischen den Schranken müssen
 * alle stetig sein. `null`, wenn keiner nachweislich wechselt.
 */
export function locateChange(parts: readonly Term[], bounds: Enclosure): Zero | null {
    const shortened = shortenBounds(bounds);
    for (const part of parts) {
        const signAt = (x: Rational): Sign | null => certainSignNear(part, number(x));
        const change = changeBetween(part, shortened);
        if (change === null) continue;
        const [[start], [end, last]] = change;
        let [below, above] = [start, end];
        for (let step = 0; step < HALVINGS && toNumber(below) !== toNumber(above); step += 1) {
            const middle = between(below, above);
            const sign = signAt(middle);
            if (sign === null) break;
            if (sign === 0) return zeroAt(number(middle));
            if (sign === last) above = middle;
            else below = middle;
        }
        const enclosure = { low: below, high: above };
        // Dicht an der Null bleibt das Vorzeichen oft offen, etwa bei x + ln(cosh 1 + sinh 1) = 1.
        const isAroundZero = below.n < 0n && above.n > 0n;
        const value = isAroundZero ? 0 : toNumber(middleOfBounds(enclosure));
        return { value, exact: null, enclosure, source: part };
    }
    return null;
}

/** Ziffern der Werte, aus denen die Sehne die Nullstelle vorhersagt */
const SECANT_DIGITS = 60;
/** Teile der Breite, auf die sich die Schranken nacheinander verengen */
const SECANT_BITS = [12n, 24n, 48n, 96n] as const;

/**
 * Verengt die Schranken auf rund 60 Ziffern. So weit reicht es, um in (eˣ − 3x)² = 10⁻⁴⁰ die beiden
 * Lösungen neben jeder Nullstelle von eˣ − 3x zu unterscheiden.
 */
export function narrow(zero: Zero): Zero {
    const { enclosure, source } = zero;
    if (enclosure === undefined || source === undefined) return zero;
    let { low, high } = enclosure;
    for (const bits of SECANT_BITS) {
        const [a, b] = [low, high].map((x) => preciseDecimal(source, SECANT_DIGITS, number(x)));
        if (a == null || b == null || a.n > 0n === b.n > 0n) break;
        const width = add(high, negate(low));
        const guess = add(low, multiply(width, divide(a, add(a, negate(b)))));
        const reach = multiply(width, { n: 1n, d: 1n << bits });
        const [below, above] = [add(guess, negate(reach)), add(guess, reach)].map((x) =>
            shorten(x, SOURCE_BITS),
        );
        if (below === undefined || above === undefined) break;
        const [first, last] = [below, above].map((x) => certainSignNear(source, number(x)));
        const isHit = first === (a.n > 0n ? 1 : -1) && last === (b.n > 0n ? 1 : -1);
        if (!isHit || !isLess(low, below) || !isLess(above, high)) break;
        [low, high] = [below, above];
    }
    return { ...zero, enclosure: { low, high } };
}

/** Ob f zwischen den Schranken steigt oder fällt und an beiden dasselbe Vorzeichen hat */
export function keepsSign(term: Term, bounds: Enclosure): boolean {
    const { low, high } = shortenBounds(bounds);
    const range = outward(bounds);
    const program = new RangeProgram(term);
    const slope = program.evaluate(range, 1)?.[1];
    if (!program.isTotal || slope === undefined || contains(slope, 0)) return false;
    const [first, last] = [low, high].map((x) => certainSignNear(term, number(x)));
    return first != null && first !== 0 && first === last;
}

/** Schranken, zwischen denen beide liegen */
export const hullOfBounds = (a: Enclosure, b: Enclosure): Enclosure => ({
    low: isLess(a.low, b.low) ? a.low : b.low,
    high: isLess(a.high, b.high) ? b.high : a.high,
});
