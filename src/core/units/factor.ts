import { displayRational, isExactWith } from '../exact/decimal.ts';
import {
    absolute,
    divide,
    multiply,
    ONE,
    parseRational,
    rational,
    type Rational,
} from '../exact/rational.ts';

/** Exakter Faktor `ratio · π^pi`; Winkel und das Parsec enthalten die Kreiszahl. */
export interface Factor {
    readonly ratio: Rational;
    readonly pi: number;
}

export const UNITY: Factor = { ratio: ONE, pi: 0 };

/**
 * Höchster Exponent von π in Ein- und Ausgabe. Weil beide dieselbe Grenze haben, bleibt jede exakt
 * geschriebene Ausgabe wieder lesbar.
 */
export const MAX_PI_EXPONENT = 12;

/** π auf 50 Nachkommastellen, weit genauer als jede Ausgabe */
const PI = 314_159_265_358_979_323_846_264_338_327_950_288_419_716_939_937_510n;
const PI_SCALE = 10n ** 50n;

/** Liest `0.3048` oder `5/9` aus dem Einheitenverzeichnis. */
export function factor(source: string, pi = 0): Factor {
    const [n, d] = source.split('/').map((part) => parseRational(part));
    if (n === undefined || n === null || d === null) throw new Error(`Faktor: ${source}`);
    return { ratio: d === undefined ? n : divide(n, d), pi };
}

/** 0 · π ist genau 0 und nicht irrational. */
const createFactor = (ratio: Rational, pi: number): Factor => ({
    ratio,
    pi: ratio.n === 0n ? 0 : pi,
});

export function multiplyFactors(a: Factor, b: Factor): Factor {
    return createFactor(multiply(a.ratio, b.ratio), a.pi + b.pi);
}

export function divideFactors(a: Factor, b: Factor): Factor {
    return createFactor(divide(a.ratio, b.ratio), a.pi - b.pi);
}

export function powerOf({ ratio, pi }: Factor, exponent: number): Factor {
    const count = BigInt(Math.abs(exponent));
    const power = {
        ratio: rational(ratio.n ** count, ratio.d ** count),
        pi: pi * Math.abs(exponent),
    };
    return exponent < 0 ? divideFactors(UNITY, power) : power;
}

/** Rundet nach jedem Schritt, sonst wüchsen Zähler und Nenner mit jeder Potenz um 50 Stellen. */
function powerOfPi(exponent: number): Rational {
    let power = PI_SCALE;
    for (let count = Math.abs(exponent); count > 0; count -= 1) power = (power * PI) / PI_SCALE;
    return exponent < 0 ? rational(PI_SCALE, power) : rational(power, PI_SCALE);
}

/** Wert als Bruch; nur mit π ist er gerundet, auf rund 50 Stellen. */
export function evaluateFactor({ ratio, pi }: Factor): Rational {
    return pi === 0 ? ratio : multiply(ratio, powerOfPi(pi));
}

/** Höchstlänge ausgeschriebener Brüche; längere liest niemand. */
const MAX_FRACTION_LENGTH = 30;
const EXACT_DIGITS = 25;

const writeSize = (value: bigint): string => String(value).replace('-', '−');

/**
 * Exakte Schreibweise: endliche Dezimalzahl, sonst gekürzter Bruch, mit π als Symbol. Überlange
 * Brüche und sehr hohe Potenzen von π ergeben `null`.
 */
export function writeExact({ ratio, pi }: Factor): string | null {
    const { n, d } = ratio;
    const symbol = Math.abs(pi) === 1 ? 'π' : `π^${Math.abs(pi)}`;
    if (pi === 0 && isExactWith(ratio, EXACT_DIGITS)) return displayRational(ratio, EXACT_DIGITS);
    if (`${n}${d}`.length > MAX_FRACTION_LENGTH || Math.abs(pi) > MAX_PI_EXPONENT) return null;
    if (pi === 0) return d === 1n ? writeSize(n) : `${writeSize(n)}/${d}`;
    const isUnit = absolute(n) === 1n;
    const sign = n < 0n ? '−' : '';
    const top = pi > 0 ? `${isUnit ? sign : `${writeSize(n)}·`}${symbol}` : writeSize(n);
    if (pi > 0) return d === 1n ? top : `${top}/${d}`;
    return d === 1n ? `${top}/${symbol}` : `${top}/(${d}·${symbol})`;
}
