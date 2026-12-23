import { toSuperscript as superscript } from '../exact/decimal.ts';
import { absolute, rational, type Rational } from '../exact/rational.ts';
import { digitOf, expand, format, groupDigits } from './positional.ts';
import { toPattern } from './word.ts';

/** Zeile einer Rechnung, die Spalten sind Text */
export interface DerivationTable {
    readonly title: string;
    readonly rows: readonly string[];
    readonly result: string;
}

/** Mehr Zeilen liest niemand; der Rest wird durch Auslassungspunkte ersetzt. */
const MAX_ROWS = 40;

function shorten(rows: readonly string[]): string[] {
    if (rows.length <= MAX_ROWS) return [...rows];
    const half = MAX_ROWS / 2;
    return [
        ...rows.slice(0, half),
        `… ${rows.length - MAX_ROWS} weitere Schritte …`,
        ...rows.slice(-half),
    ];
}

const subscript = (value: number): string =>
    String(value).replace(/\d/g, (digit) => String.fromCodePoint(0x2080 + Number(digit)));

/** Ziffern mal Stellenwerte: B6₁₆ = 11·16¹ + 6·16⁰ */
export function explainPlaceValues(value: Rational, radix: number): DerivationTable {
    const { whole, fraction, isNegative } = expand(value, radix);
    const digits = Array.from(whole + fraction);
    const rows = digits.flatMap((digit, index) => {
        const exponent = whole.length - 1 - index;
        const amount = Number.parseInt(digit, radix);
        if (amount === 0) return [];
        const power =
            exponent >= 0
                ? rational(BigInt(radix) ** BigInt(exponent))
                : rational(1n, BigInt(radix) ** BigInt(-exponent));
        const share = rational(BigInt(amount) * power.n, power.d);
        return [`${digit} → ${amount} · ${radix}${superscript(exponent)} = ${format(share, 10)}`];
    });
    return {
        title: `Stellenwerte zur Basis ${radix}`,
        rows: shorten(rows),
        result: `Summe: ${isNegative ? '−' : ''}${format({ n: absolute(value.n), d: value.d }, 10)}`,
    };
}

/** Wiederholte Division mit Rest; die Reste ergeben von unten nach oben die Ziffern. */
export function explainDivision(value: bigint, radix: number): DerivationTable {
    const base = BigInt(radix);
    const rows: string[] = [];
    let rest = absolute(value);
    do {
        const digit = rest % base;
        rows.push(`${rest} : ${radix} = ${rest / base}  Rest ${digitOf(digit, radix)}`);
        rest /= base;
    } while (rest > 0n);
    return {
        title: `Ganzzahliger Teil: durch ${radix} teilen`,
        rows: shorten(rows),
        result: `Reste von unten nach oben: ${digitOf(absolute(value), radix)}${subscript(radix)}`,
    };
}

/** Wiederholte Multiplikation; die ganzen Teile ergeben die Nachkommastellen. */
export function explainMultiplication(value: Rational, radix: number): DerivationTable {
    const base = BigInt(radix);
    const { fraction, period } = expand(value, radix);
    const count = Math.min(fraction.length + period.length, MAX_ROWS);
    const rows: string[] = [];
    let rest = absolute(value.n) % value.d;
    const write = (n: bigint): string => {
        const { n: numerator, d } = rational(n, value.d);
        return d === 1n ? String(numerator) : `${numerator}/${d}`;
    };
    for (let index = 0; index < count; index += 1) {
        const next = rest * base;
        rows.push(
            `${write(rest)} · ${radix} = ${write(next)}  → ${digitOf(next / value.d, radix)}`,
        );
        rest = next % value.d;
    }
    const part = rational(absolute(value.n) % value.d, value.d);
    return {
        title: `Nachkommastellen: mit ${radix} malnehmen`,
        rows,
        result: `Ganze Teile von oben nach unten: ${format(part, radix)}`,
    };
}

/** Betrag, Einerkomplement und plus eins */
export function explainTwosComplement(value: bigint, width: number): DerivationTable {
    const write = (pattern: bigint): string =>
        groupDigits(pattern.toString(2).padStart(width, '0'), 4);
    const magnitude = absolute(value);
    return {
        title: `Zweierkomplement in ${width} Bit`,
        rows: [
            `Betrag ${magnitude}: ${write(toPattern(magnitude, width))}`,
            `Alle Bits umkehren: ${write(toPattern(~magnitude, width))}`,
            `Eins addieren: ${write(toPattern(value, width))}`,
        ],
        result: `${String(value).replace('-', '−')} = ${toPattern(value, width)} − 2${superscript(width)}`,
    };
}
