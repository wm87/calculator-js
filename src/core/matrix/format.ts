import { formatNumber } from '../number-format.ts';
import type { RowOperation } from './elimination.ts';
import type { Report } from './evaluate.ts';
import { entryToNumber, isRational, type Entry, type Matrix } from './field.ts';
import type { Eigenvalue } from './spectral.ts';

export type NumberStyle = 'decimal' | 'fraction';

const DECIMAL_DIGITS = 8;
const EXPORT_DIGITS = 15;
/** Längere Brüche sind in einer Zelle nicht mehr lesbar. */
const MAX_FRACTION_LENGTH = 13;

export function formatDecimal(entry: Entry, precision = DECIMAL_DIGITS): string {
    const value = entryToNumber(entry);
    if (Number.isFinite(value)) return formatNumber(value, precision);
    // Exakte Zahlen jenseits des Gleitkommabereichs, etwa hohe Potenzen
    if (!isRational(entry)) return String(value);
    const digits = String(entry.n / entry.d);
    const sign = digits.startsWith('-') ? '-' : '';
    const magnitude = digits.slice(sign.length);
    const fraction = magnitude.slice(1, precision).replace(/0+$/, '');
    const mantissa = `${magnitude.charAt(0)}${fraction === '' ? '' : `.${fraction}`}`;
    return `${sign}${mantissa}E+${magnitude.length - 1}`;
}

/** Bruch in voller Länge, zum Beispiel `-3/2`. */
export function formatExact({ n, d }: Extract<Entry, object>): string {
    return d === 1n ? String(n) : `${n}/${d}`;
}

/** Ob der Bruch zu lang ist, um ihn anzuzeigen. */
export function isUnwieldy(entry: Entry): boolean {
    return isRational(entry) && formatExact(entry).length > MAX_FRACTION_LENGTH;
}

export function formatEntry(entry: Entry, style: NumberStyle): string {
    if (style === 'decimal' || !isRational(entry)) return formatDecimal(entry);
    return isUnwieldy(entry) ? `≈ ${formatDecimal(entry)}` : formatExact(entry);
}

/** Text für die Eingabezellen; er lässt sich ohne Verlust wieder einlesen. */
export function formatForEditing(entry: Entry): string {
    return isRational(entry) ? formatExact(entry) : String(entry).replace('e', 'E');
}

export function formatEigenvalue({ re, im, radical }: Eigenvalue, style: NumberStyle): string {
    const real = entryToNumber(re);
    const magnitude = formatDecimal(Math.abs(im));
    const imaginary = `${magnitude === '1' ? '' : magnitude}i`;
    const decimal =
        im === 0
            ? formatEntry(re, style)
            : real === 0
              ? `${im < 0 ? '-' : ''}${imaginary}`
              : `${formatDecimal(real)} ${im < 0 ? '-' : '+'} ${imaginary}`;
    if (style === 'decimal' || radical === undefined) return decimal;
    return radical.includes('√') ? `${radical} ≈ ${decimal}` : radical;
}

function subscript(value: number): string {
    return String(value).replace(/\d/g, (digit) => String.fromCodePoint(0x2080 + Number(digit)));
}

/** Zeilenumformung in üblicher Schreibweise, zum Beispiel `Z₂ − 3·Z₁`. */
export function formatOperation(operation: RowOperation, style: NumberStyle): string {
    const row = `Z${subscript(operation.row + 1)}`;
    const group = (text: string): string => (/[/ ]/.test(text) ? `(${text})` : text);
    switch (operation.type) {
        case 'swap':
            return `${row} ↔ Z${subscript(operation.other + 1)}`;
        case 'divide':
            return `${row} ÷ ${group(formatEntry(operation.by, style)).replace(/^-.*/, '($&)')}`;
        case 'subtract': {
            const text = formatEntry(operation.factor, style);
            const isNegative = text.startsWith('-');
            const magnitude = isNegative ? text.slice(1) : text;
            const factor = magnitude === '1' ? '' : `${group(magnitude)}·`;
            return `${row} ${isNegative ? '+' : '−'} ${factor}Z${subscript(operation.source + 1)}`;
        }
    }
}

function toLatexEntry(entry: Entry, style: NumberStyle): string {
    if (style === 'fraction' && isRational(entry) && entry.d !== 1n) {
        const sign = entry.n < 0n ? '-' : '';
        return `${sign}\\frac{${entry.n < 0n ? -entry.n : entry.n}}{${entry.d}}`;
    }
    const text = style === 'fraction' && isRational(entry) ? String(entry.n) : formatDecimal(entry);
    return text.replace(/E\+?(-?\d+)$/, ' \\cdot 10^{$1}');
}

export function toLatex(matrix: Matrix, style: NumberStyle): string {
    const rows = matrix.map((row) => row.map((entry) => toLatexEntry(entry, style)).join(' & '));
    return `\\begin{pmatrix} ${rows.join(' \\\\ ')} \\end{pmatrix}`;
}

/**
 * Ergebnis als Zellen für Tabellenkalkulationen: Dezimalzahlen mit voller Genauigkeit, denn Brüche
 * wie 3/2 würden dort als Datum gelesen. Eine Leerzeile trennt mehrere Bestandteile.
 */
export function reportToCells({ parts }: Report): string[][] {
    const write = (rows: Matrix): string[][] =>
        rows.map((row) => row.map((entry) => formatDecimal(entry, EXPORT_DIGITS)));
    const blocks = parts.flatMap((part): string[][][] => {
        switch (part.type) {
            case 'matrix':
                return [write(part.rows)];
            case 'scalar':
                return [write([[part.value]])];
            case 'text':
                return [];
            case 'eigenvalue': {
                const { vectors } = part.eigenvalue;
                const value = [[formatEigenvalue(part.eigenvalue, 'decimal')]];
                return vectors === null ? [value] : [value, write(vectors)];
            }
        }
    });
    return blocks.flatMap((block, index) => (index === 0 ? block : [[''], ...block]));
}

export function reportToLatex({ parts }: Report, style: NumberStyle): string {
    const named = (name: string | undefined, text: string): string =>
        name === undefined ? text : `${name} = ${text}`;
    return parts
        .flatMap((part) => {
            switch (part.type) {
                case 'matrix':
                    return [named(part.name, toLatex(part.rows, style))];
                case 'scalar':
                    return [named(part.name, toLatexEntry(part.value, style))];
                case 'text':
                    return [];
                case 'eigenvalue': {
                    const { eigenvalue } = part;
                    const value = formatEigenvalue(eigenvalue, style)
                        .replace(/√(\d+)/g, '\\sqrt{$1}')
                        .replace('≈', '\\approx');
                    return eigenvalue.vectors === null
                        ? [`\\lambda = ${value}`]
                        : [`\\lambda = ${value}`, toLatex(eigenvalue.vectors, style)];
                }
            }
        })
        .join('\n');
}

/**
 * Liest eine eingefügte Tabelle. Zeilen trennt ein Umbruch, Spalten ein Tabulator, Semikolon,
 * Leerraum oder Komma. Auch die Schreibweise `[1 2; 3 4]` wird verstanden.
 */
export function parseTable(source: string): string[][] {
    const text = source.trim().replace(/^\[+|\]+$/g, '');
    const hasLineBreaks = text.includes('\n');
    const isBracketNotation = !hasLineBreaks && text !== source.trim() && text.includes(';');
    const lines = text.split(isBracketNotation ? ';' : /\r?\n/);
    const separator = text.includes('\t')
        ? /\t/
        : !isBracketNotation && text.includes(';')
          ? /;/
          : /,\s/.test(text)
            ? /,/
            : /\s/.test(lines.map((line) => line.trim()).join(''))
              ? /\s+/
              : /,/;
    return lines
        .map((line) => line.trim().replace(/^\[+|[\],]+$/g, ''))
        .filter((line) => line !== '')
        .map((line) => line.split(separator).map((cell) => cell.trim()));
}
