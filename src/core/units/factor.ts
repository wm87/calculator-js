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

/** π auf 50 Nachkommastellen, weit genauer als jede Ausgabe */
const PI = rational(
    314_159_265_358_979_323_846_264_338_327_950_288_419_716_939_937_510n,
    10n ** 50n,
);

/** Liest `0.3048` oder `5/9` aus dem Einheitenverzeichnis. */
export function factor(source: string, pi = 0): Factor {
    const [n, d] = source.split('/').map((part) => parseRational(part));
    if (n === undefined || n === null || d === null) throw new Error(`Faktor: ${source}`);
    return { ratio: d === undefined ? n : divide(n, d), pi };
}

export function multiplyFactors(a: Factor, b: Factor): Factor {
    return { ratio: multiply(a.ratio, b.ratio), pi: a.pi + b.pi };
}

export function divideFactors(a: Factor, b: Factor): Factor {
    return { ratio: divide(a.ratio, b.ratio), pi: a.pi - b.pi };
}

export function powerOf({ ratio, pi }: Factor, exponent: number): Factor {
    const count = BigInt(Math.abs(exponent));
    const power = {
        ratio: rational(ratio.n ** count, ratio.d ** count),
        pi: pi * Math.abs(exponent),
    };
    return exponent < 0 ? divideFactors(UNITY, power) : power;
}

/** Wert als Bruch; nur mit π ist er gerundet, auf rund 50 Stellen. */
export function evaluateFactor({ ratio, pi }: Factor): Rational {
    const power = powerOf({ ratio: PI, pi: 0 }, pi);
    return multiply(ratio, power.ratio);
}

/** Höchstlänge ausgeschriebener Brüche; längere liest niemand. */
const MAX_FRACTION_LENGTH = 30;
const EXACT_DIGITS = 25;

const writeSize = (value: bigint): string => String(value).replace('-', '−');

/**
 * Exakte Schreibweise: endliche Dezimalzahl, sonst gekürzter Bruch, mit π als Symbol. Überlange
 * Brüche ergeben `null`.
 */
export function writeExact({ ratio, pi }: Factor): string | null {
    const { n, d } = ratio;
    const symbol = Math.abs(pi) === 1 ? 'π' : `π^${Math.abs(pi)}`;
    if (pi === 0 && isExactWith(ratio, EXACT_DIGITS)) return displayRational(ratio, EXACT_DIGITS);
    if (`${n}${d}`.length > MAX_FRACTION_LENGTH) return null;
    if (pi === 0) return `${writeSize(n)}/${d}`;
    const isUnit = absolute(n) === 1n;
    const sign = n < 0n ? '−' : '';
    const top = pi > 0 ? `${isUnit ? sign : `${writeSize(n)}·`}${symbol}` : writeSize(n);
    if (pi > 0) return d === 1n ? top : `${top}/${d}`;
    return d === 1n ? `${top}/${symbol}` : `${top}/(${d}·${symbol})`;
}
