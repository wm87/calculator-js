import { add, rational, type Rational } from '../../../src/core/exact/rational.ts';

/** Liest eine angezeigte Zahl zurück, unabhängig vom Code der App: `−0.1(6)` = −1/6, `2·10⁻⁷` */
export function readDecimal(text: string): Rational {
    const match = /^(−?)(\d+)(?:\.(\d*)(?:\((\d+)\))?)?(?:·10(⁻?)([⁰¹²³⁴-⁹]+))?$/.exec(text);
    if (match === null) throw new Error(`Keine Dezimalzahl: ${text}`);
    const [, sign, whole = '', fraction = '', period = '', isSmall, exponent = '⁰'] = match;
    const power = 10n ** BigInt(exponent.normalize('NFKC'));
    const scale = 10n ** BigInt(fraction.length);
    const head = rational(BigInt(whole + fraction), scale);
    const tail =
        period === ''
            ? rational(0n)
            : rational(BigInt(period), (10n ** BigInt(period.length) - 1n) * scale);
    const { n, d } = add(head, tail);
    const numerator = sign === '−' ? -n : n;
    return isSmall === '⁻' ? rational(numerator, d * power) : rational(numerator * power, d);
}
