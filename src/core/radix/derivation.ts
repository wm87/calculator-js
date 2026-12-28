import { toSuperscript as superscript } from '../exact/decimal.ts';
import { absolute, greatestCommonDivisor, rational, type Rational } from '../exact/rational.ts';
import { INPUT_BASES, type InputBase } from './bases.ts';
import type { BitPattern } from './inspect.ts';
import {
    abbreviate,
    digitOf,
    equate,
    expand,
    format,
    groupDigits,
    parseDigits,
    powerOf,
    writeDecimal,
} from './positional.ts';
import { toPattern, type WordFormat } from './word.ts';

/** Zeile einer Rechnung, die Spalten sind Text */
export interface DerivationTable {
    readonly title: string;
    readonly rows: readonly string[];
    readonly result: string;
}

/** Mehr Zeilen liest niemand; für den Rest steht eine Zeile mit Auslassungspunkten. */
const MAX_ROWS = 40;
/** Für einen einzigen Schritt spart diese Zeile nichts, dann steht er selbst da. */
const isTooLong = (count: number): boolean => count > MAX_ROWS + 1;

/**
 * Schreibt nur die ersten und letzten Zeilen einer langen Rechnung. Eine Zahl mit 6000 Ziffern hat
 * 20 000 Divisionsschritte; sie alle zu bauen, hielte die Seite sekundenlang an.
 */
function writeEdges(
    count: number,
    write: (first: number, length: number) => readonly string[],
): readonly string[] {
    if (!isTooLong(count)) return write(0, count);
    const half = MAX_ROWS / 2;
    return [
        ...write(0, half),
        `… ${count - MAX_ROWS} weitere Schritte …`,
        ...write(count - half, half),
    ];
}

const subscript = (value: number): string =>
    String(value).replace(/\d/g, (digit) => String.fromCodePoint(0x2080 + Number(digit)));

/** Beitrag der Periode als Summe der geometrischen Reihe P·bᵏ + P·bᵏ⁻ᵖ + … */
function writePeriod(period: string, radix: number, exponent: number): string {
    const { n } = parseDigits(period, radix);
    const { length } = period;
    const power = powerOf(radix, exponent);
    const share = rational(n * power.n, (BigInt(radix) ** BigInt(length) - 1n) * power.d);
    const shift = exponent === 0 ? '' : ` · ${radix}${superscript(exponent)}`;
    const series = `${abbreviate(String(n))} : (${radix}${superscript(length)} − 1)${shift}`;
    return `Periode ${abbreviate(period)} → ${series} ${equate(writeDecimal(share))}`;
}

/** Schließt von der Summe der Stellenwerte auf den Wert. */
function writeSum(value: Rational, sum: Rational, width: number | null): string {
    const text = `Summe: ${writeDecimal(sum)}`;
    if (value.n >= 0n) return text;
    return width === null
        ? `${text}, mit Vorzeichen ${writeDecimal(value)}`
        : `${text} − 2${superscript(width)} = ${writeDecimal(value)}`;
}

/**
 * Ziffern mal Stellenwerte: B6₁₆ = 11·16¹ + 6·16⁰. In fester Wortbreite sind es die Ziffern des
 * Bitmusters, sonst die des Betrags.
 */
export function explainPlaceValues(
    value: Rational,
    radix: number,
    width: number | null = null,
): DerivationTable {
    const sum = rational(width === null ? absolute(value.n) : toPattern(value.n, width), value.d);
    const { whole, fraction, period, isTruncated } = expand(sum, radix);
    const places = Array.from(whole + fraction, (digit, index) => ({
        digit,
        amount: Number.parseInt(digit, radix),
        exponent: whole.length - 1 - index,
    })).filter(({ amount }) => amount !== 0);
    const rows = writeEdges(places.length, (first, length) =>
        places.slice(first, first + length).map(({ digit, amount, exponent }) => {
            const power = powerOf(radix, exponent);
            const share = rational(BigInt(amount) * power.n, power.d);
            const product = `${amount} · ${radix}${superscript(exponent)}`;
            return `${digit} → ${product} ${equate(writeDecimal(share))}`;
        }),
    );
    return {
        title: `Stellenwerte zur Basis ${radix}`,
        rows: [
            ...rows,
            ...(period === '' ? [] : [writePeriod(period, radix, -fraction.length)]),
            ...(isTruncated ? ['… weitere Stellen …'] : []),
        ],
        result: writeSum(value, sum, width),
    };
}

/** Wiederholte Division mit Rest; die Reste ergeben von unten nach oben die Ziffern. */
export function explainDivision(value: bigint, radix: number): DerivationTable {
    const base = BigInt(radix);
    const magnitude = absolute(value);
    const digits = digitOf(magnitude, radix);
    const rows = writeEdges(digits.length, (first, length) => {
        let rest = magnitude / base ** BigInt(first);
        return Array.from({ length }, () => {
            const [quotient, digit] = [rest / base, digitOf(rest % base, radix)];
            const row = `${abbreviate(String(rest))} : ${radix} = ${abbreviate(String(quotient))}`;
            rest = quotient;
            return `${row}  Rest ${digit}`;
        });
    });
    return {
        title: `Ganzzahliger Teil: durch ${radix} teilen`,
        rows,
        result: `Reste von unten nach oben: ${abbreviate(digits)}${subscript(radix)}`,
    };
}

/** Wiederholte Multiplikation; die ganzen Teile ergeben die Nachkommastellen. */
export function explainMultiplication({ n, d }: Rational, radix: number): DerivationTable {
    const base = BigInt(radix);
    const part: Rational = { n: absolute(n) % d, d };
    const { fraction, period, isTruncated } = expand(part, radix);
    const count = fraction.length + period.length;
    const rows: string[] = [];
    let rest = part.n;
    // Der Bruch ist gekürzt. Neue gemeinsame Teiler bringen nur die Faktoren der Basis mit.
    const write = (numerator: bigint, steps: number): string => {
        const divisor = greatestCommonDivisor(d, base ** BigInt(steps));
        const text = abbreviate(String(numerator / divisor));
        return divisor === d ? text : `${text}/${abbreviate(String(d / divisor))}`;
    };
    const isCut = isTruncated || isTooLong(count);
    for (let index = 0; index < (isCut ? Math.min(count, MAX_ROWS) : count); index += 1) {
        const next = rest * base;
        const product = `${write(rest, index)} · ${radix} = ${write(next, index + 1)}`;
        rows.push(`${product}  → ${digitOf(next / d, radix)}`);
        rest = next % d;
    }
    // Eine abgebrochene Entwicklung geht weiter, als sich zählen lässt.
    if (isTruncated) rows.push('… weitere Schritte …');
    else if (isCut) rows.push(`… ${count - MAX_ROWS} weitere Schritte …`);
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

/** Trägt am Ende das Vorzeichen nach, denn umgerechnet wird der Betrag. */
function explainSign(value: Rational, radixes: readonly number[]): DerivationTable {
    const write = (number: Rational, radix: number): string => {
        const digits = abbreviate(format(number, radix)).replace('-', '−');
        return radix === 10 ? digits : `${digits}${subscript(radix)}`;
    };
    const [source = 10] = radixes;
    const magnitude: Rational = { n: absolute(value.n), d: value.d };
    return {
        title: 'Vorzeichen',
        rows: [`Umgerechnet ist bis hier der Betrag ${write(magnitude, source)}.`],
        result: radixes.map((radix) => write(value, radix)).join(' = '),
    };
}

/**
 * Der ganze Rechenweg von der Basis der Eingabe in die anderen. In fester Breite rechnet er mit dem
 * Bitmuster, das auch die Ausgabe zeigt: Aus −42 wird dort 1101 0110 und nicht 10 1010.
 */
export function explainConversion(
    value: Rational,
    base: InputBase,
    { width }: WordFormat,
    pattern: BitPattern | null,
): DerivationTable[] {
    const { radix: source } = INPUT_BASES[base];
    const targets = base === 'DEC' ? [2, 16] : [base === 'BIN' ? 16 : 2];
    const isNegative = value.n < 0n;
    const whole = width === null ? value.n / value.d : toPattern(value.n, width);
    return [
        ...(isNegative && pattern !== null ? [explainTwosComplement(value.n, pattern.width)] : []),
        ...(base === 'DEC' ? [] : [explainPlaceValues(value, source, width)]),
        ...targets.flatMap((radix) => [
            ...(whole !== 0n || value.d === 1n ? [explainDivision(whole, radix)] : []),
            ...(value.d === 1n ? [] : [explainMultiplication(value, radix)]),
        ]),
        ...(isNegative && width === null ? [explainSign(value, [source, ...targets])] : []),
    ];
}

/** Sagt vorweg, mit welcher Zahl der Rechenweg eines nur gerundet bekannten Werts beginnt. */
export const explainRounding = (rounded: Rational): DerivationTable => ({
    title: 'Gerundeter Wert',
    rows: ['ANS ist gerundet; vom Ergebnis stehen nur die ersten Ziffern fest.'],
    result: `Umgerechnet wird ${format(rounded, 10).replace('-', '−')}.`,
});
