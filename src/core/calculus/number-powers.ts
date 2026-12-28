import { extract, factorizeLong } from '../exact/factorization.ts';
import {
    absolute,
    add,
    bitLength,
    bitsOf,
    floorOf,
    multiply,
    rational,
    toNumber,
    ZERO,
    type Rational,
} from '../exact/rational.ts';

/**
 * Lange Zahlen als Produkte von Potenzen: 1000·1,08²⁰ ist im Kern ein Bruch mit 54 Ziffern. Unter
 * allen Formen gewinnt die mit den kürzesten Zahlen. Gemessen wird in Bits, und zwar so, wie die
 * Zahlen dastehen: eine Potenz mit ihrer Basis und einem Aufschlag für den Exponenten.
 */

/** Eine Potenz ist umständlicher als eine etwas längere Zahl. */
export const POWER_COST = 16;
/** Zehnerpotenzen sind die gewohnte Schreibweise für große und kleine Zahlen. */
const TEN_COST = 8;
/** Ein ganzer Zahlenfaktor steht lieber da: 1000·(4/5)²⁰ statt (8/5)¹⁵/100 */
export const FRACTION_COST = 5;
/** Bis zu dieser Länge, rund 19 Ziffern, stört eine Zahl neben einer Potenz nicht. */
export const MAX_BITS = 64;
/** Bis zu dieser Länge, rund 14 Ziffern, steht in einer Formel immer die Zahl. */
const MAX_PLAIN_BITS = 48;
/** Ziffern unter einem Exponenten zählen mehr: 700000·(7/10)²⁰ statt 7·(2401/1000)⁵ */
const RAISED = 1.5;
/** Längere Basen sind selbst unlesbar. */
export const MAX_BASE_BITS = 128;
/** Neben einem langen Rest lohnen sich Potenzen nur, wenn die Zahl auf diesen Anteil schrumpft. */
export const SHARE_BESIDE_LONG = 0.25;

/** Wie Zahlen dastehen sollen */
export interface Standard {
    readonly name: string;
    /** Ob lange Zahlen als Dezimalzahlen dastehen, weil sie aus einem gerundeten Wert stammen */
    readonly isRounded: boolean;
    /** Bis zu dieser Länge bleibt eine Zahl, wie sie ist; längere werden zu Potenzen. */
    readonly limit: number;
    readonly lowestExponent: number;
    /** Auf diesen Anteil muss sie schrumpfen, wenn neben den Potenzen nur wenig übrig bleibt. */
    readonly share: number;
    /** Dasselbe, wenn wenigstens der Zähler oder der Nenner ganz in den Potenzen aufgeht */
    readonly shareOfSide: number;
    /** Dasselbe für eine einzelne Rate neben einem langen Rest: 1,05²⁰/(1,05²⁰ − 1) */
    readonly shareOfRate: number;
}

export const IN_FORMULA: Standard = {
    name: 'Formel',
    isRounded: false,
    limit: MAX_PLAIN_BITS,
    lowestExponent: 3,
    share: 0.6,
    shareOfSide: 0.7,
    shareOfRate: 0.45,
};
/** Zahlen für sich sind Ergebnisse und bis rund 75 Ziffern aufschlussreicher als eine Potenz. */
export const ALONE: Standard = {
    name: 'allein',
    isRounded: false,
    limit: 250,
    lowestExponent: 10,
    share: SHARE_BESIDE_LONG,
    shareOfSide: SHARE_BESIDE_LONG,
    shareOfRate: SHARE_BESIDE_LONG,
};

/** Neben einem gerundeten Wert sagt eine Potenz nicht mehr als eine Dezimalzahl. */
export const ROUNDED: Standard = {
    ...IN_FORMULA,
    name: 'gerundet',
    isRounded: true,
    limit: Infinity,
};

/** Länge in Bits, für den Vergleich mit den Grenzen */
export const sizeOf = ({ n, d }: Rational): number => bitLength(n) + bitLength(d);

// --- Zerlegte Zahlen -----------------------------------------------------------------------------

/**
 * Positive Zahl als Produkt von Basen mit ihren Vielfachheiten; zu √3 gehört 3 mit 1/2. Die Basen
 * sind Primzahlen oder das, was sich nicht weiter zerlegen ließ.
 */
export type Factored = ReadonlyMap<bigint, Rational>;

/** Zuerst werden die vermuteten Basen probiert, denn meistens reichen sie. */
export function factor({ n, d }: Rational, likely: Iterable<bigint> = []): Factored {
    const counts = new Map<bigint, Rational>();
    const count = (base: bigint, exponent: number): void => {
        const total = add(counts.get(base) ?? ZERO, { n: BigInt(exponent), d: 1n });
        if (total.n === 0n) counts.delete(base);
        else counts.set(base, total);
    };
    let [above, below] = [absolute(n), d];
    for (const base of likely) {
        const [restAbove, countAbove] = extract(above, base);
        const [restBelow, countBelow] = extract(below, base);
        [above, below] = [restAbove, restBelow];
        count(base, countAbove - countBelow);
    }
    for (const [base, exponent] of factorizeLong(above)) count(base, exponent);
    for (const [base, exponent] of factorizeLong(below)) count(base, -exponent);
    return counts;
}

/** a·bᵉ */
export function timesPower(a: Factored, b: Factored, exponent: Rational): Factored {
    const counts = new Map(a);
    for (const [base, own] of b) {
        const count = add(counts.get(base) ?? ZERO, multiply(own, exponent));
        if (count.n === 0n) counts.delete(base);
        else counts.set(base, count);
    }
    return counts;
}

/** Der Bruch ohne die Wurzeln, die daneben stehen */
export function wholePartOf(value: Factored): Rational {
    let [n, d] = [1n, 1n];
    for (const [base, count] of value) {
        const whole = floorOf(count);
        if (whole > 0n) n *= base ** whole;
        else d *= base ** -whole;
    }
    return rational(n, d);
}

/** Primfaktor mit seinem Zweierlogarithmus und seiner Vielfachheit */
interface Share {
    readonly base: bigint;
    readonly bits: number;
    readonly height: number;
}

/**
 * Zweierlogarithmus einer positiven ganzen Zahl. Gerundet lassen sich Summen und Vielfache davon
 * genau ausrechnen; so entscheidet nie die letzte Stelle, die nicht in jedem Browser gleich ist.
 */
export const roundedBits = (value: bigint): number => Math.round(bitsOf(value) * 2 ** 20) / 2 ** 20;

const sharesOf = (value: Factored): readonly Share[] =>
    [...value].map(([base, count]) => ({
        base,
        bits: roundedBits(base),
        height: toNumber(count),
    }));

/** Zweierlogarithmus des Betrags */
export const bitsOfRatio = ({ n, d }: Rational): number =>
    roundedBits(absolute(n)) - roundedBits(d);

/** Länge des Bruchs in Bits */
export const lengthOf = (value: Factored): number =>
    sharesOf(value).reduce((total, { bits, height }) => total + Math.abs(height) * bits, 0);

/**
 * Zahl, deren Potenz mit diesem Exponenten der gegebenen am nächsten kommt; `null`, wenn sie selbst
 * lang wäre oder danach noch mehr als `maxRest` Bits übrig blieben
 */
export function rootNear(value: Factored, exponent: number, maxRest: number): Rational | null {
    let [length, remaining] = [0, 0];
    const shares: (readonly [base: bigint, share: number])[] = [];
    for (const { base, bits, height } of sharesOf(value)) {
        const share = Math.round(height / exponent);
        remaining += Math.abs(height - share * exponent) * bits;
        if (share === 0) continue;
        length += Math.abs(share) * bits;
        shares.push([base, share]);
    }
    if (length === 0 || length > MAX_BASE_BITS || remaining > maxRest) return null;
    let [n, d] = [1n, 1n];
    for (const [base, share] of shares) {
        if (share > 0) n *= base ** BigInt(share);
        else d *= base ** BigInt(-share);
    }
    return rational(n, d);
}

// --- Kosten --------------------------------------------------------------------------------------

export const TEN = roundedBits(10n);
/** Eine Null am Ende liest sich leichter als eine andere Ziffer: eher 1000·0,9³⁰ als 729·0,9²⁷ */
const ZERO_COST = 1.5;

/** Was an einer Zahl zählt, ob ausgeschrieben oder zerlegt */
export interface Measure {
    readonly length: number;
    /** Länge der längeren Seite des Bruchs */
    readonly side: number;
    /** Nullen am Ende; unter dem Bruchstrich negativ */
    readonly zeros: number;
    /** Zweierlogarithmus des Betrags */
    readonly bits: number;
}

function measureNumber(value: Rational): Measure {
    const [above, below] = [absolute(value.n), value.d];
    const [upper, lower] = [roundedBits(above), roundedBits(below)];
    return {
        length: upper + lower,
        side: Math.max(upper, lower),
        zeros: extract(above, 10n)[1] - extract(below, 10n)[1],
        bits: upper - lower,
    };
}

/** Länge ohne die Nullen am Ende */
const significantOf = ({ length, zeros }: Measure): number => length - TEN * Math.abs(zeros);

/** Länge, in der die Nullen am Ende weniger zählen */
export const digitsOf = (measure: Measure): number =>
    significantOf(measure) + ZERO_COST * Math.abs(measure.zeros);

/**
 * Wie weit Zahlen von 1 entfernt sind, zählt weniger als ihre Ziffern. 10000000000001³⁶⁵/10⁴⁷⁴⁵ ist
 * kürzer als (1 + 10⁻¹³)³⁶⁵, aber seine Teile sind riesig.
 */
export const spreadCost = (bits: number): number => Math.abs(bits) / 4;

const costOfTens = (exponent: number): number => ZERO_COST + TEN_COST + spreadCost(TEN * exponent);

/** Vielen Ziffern sieht man die Größe der Zahl auch dann nicht an, wenn sie nahe an 1 liegt. */
export function costOfDigits(measure: Measure): number {
    const { zeros, bits } = measure;
    const significant = significantOf(measure);
    const spreadOf = (own: number): number => (significant > MAX_BITS ? 0 : spreadCost(own));
    const written = digitsOf(measure) + spreadOf(bits);
    // Viele Nullen liest man fast so leicht wie eine Zehnerpotenz.
    const split = significant + spreadOf(bits - TEN * zeros) + costOfTens(zeros) + ZERO_COST;
    return Math.min(written, split);
}

export const costOfRaised = (base: Measure, exponent: number): number =>
    Math.abs(base.bits) === TEN
        ? costOfTens(exponent)
        : RAISED * digitsOf(base) + POWER_COST + spreadCost(exponent * base.bits);

/** Zähler und Nenner; x/365 braucht keinen Zähler. */
function costOfFraction({ n, d }: Rational): number {
    if (absolute(n) === 1n || d === 1n) return 0;
    const [others] = extract(extract(d, 2n)[0], 5n);
    return others === 1n ? FRACTION_COST / 2 : FRACTION_COST + FRACTION_COST / 2;
}

/** Aufwand für eine Zahl, die dasteht; ±1 fällt nicht auf. */
export const costOfNumber = (value: Rational): number =>
    absolute(value.n) === value.d ? 0 : costOfDigits(measureNumber(value)) + costOfFraction(value);

/** Aufwand für die Potenz einer Zahl, die dasteht */
export const costOfPower = (base: Rational, exponent: number): number =>
    costOfRaised(measureNumber(base), exponent);
