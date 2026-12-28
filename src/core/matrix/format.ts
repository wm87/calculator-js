import { CalculatorError } from '../errors.ts';
import { formatRational, isExactWith } from '../exact/decimal.ts';
import { absolute, fromNumber, parseRational, type Rational } from '../exact/rational.ts';
import { parseExpression } from '../expression/parser.ts';
import { formatNumber } from '../number-format.ts';
import type { RowOperation } from './elimination.ts';
import type { Report } from './evaluate.ts';
import {
    boundOf,
    isExactZero,
    isNearZero,
    isRational,
    isZero,
    toRounded,
    type Entry,
    type Matrix,
    type Rounded,
} from './field.ts';
import { MAX_SIZE } from './matrix.ts';
import type { Eigenvalue } from './spectral.ts';
import { errorOfPlace } from './syntax.ts';

export type NumberStyle = 'decimal' | 'fraction';

const DECIMAL_DIGITS = 8;
const EXPORT_DIGITS = 15;
/** Längere Brüche sind in einer Zelle nicht mehr lesbar. */
const MAX_FRACTION_LENGTH = 13;
/** Ganze Zahlen bis zu dieser Länge stehen auch als Dezimalzahl vollständig da. */
const MAX_INTEGER_LENGTH = 12;

/** Geschriebene Zahl; `isExact`, wenn der Text ihren genauen Wert nennt. */
export interface Written {
    readonly text: string;
    readonly isExact: boolean;
}

/**
 * Dasselbe für die Anzeige, mit dem Minuszeichen des Formelsatzes. Zellen, Tabellen und LaTeX
 * behalten das der Tastatur, mit dem auch andere Programme rechnen.
 */
export const typesetMinus = (text: string): string => text.replaceAll('-', '−');

/** Relationszeichen vor dem geschriebenen Wert */
export const relationOf = ({ isExact }: Pick<Written, 'isExact'>): '=' | '≈' =>
    isExact ? '=' : '≈';

/** Zehnerexponent der ersten geltenden Ziffer */
const placeOf = (value: number): number => Number(value.toExponential().replace(/^.*e/, ''));

/** Spielraum für die Rundung in den Schranken selbst */
const TOLERANCE = 1 + 1e-9;

/** Mehr Ziffern hat keine Gleitkommazahl. */
const MAX_DIGITS = 17;

/**
 * Anzahl der Ziffern, auf die Verlass ist: Auch von der gerundeten Zahl aus liegt der wahre Wert
 * höchstens eine Einheit der letzten daneben. Eine 0 gilt nur bei Werten, die sicher nahe bei 0
 * liegen.
 */
export function certainDigits(entry: Rounded): number {
    const { value, error } = entry;
    if (isNearZero(entry)) return 1;
    // Neben einer 1 ist eine Einheit schon die ganze Zahl; ≈ 1 heißt höchstens 1 ± 0.5.
    if (error > 0.5 * TOLERANCE * Math.abs(value)) return 0;
    const isClose = (digits: number): boolean => {
        const shown = Number(value.toPrecision(digits));
        const unit = 10 ** (placeOf(shown) - digits + 1);
        return Math.abs(shown - value) + error <= unit * TOLERANCE;
    };
    const correct = Math.floor(Math.log10(Math.abs(value) / error));
    let digits = Math.max(1, Math.min(MAX_DIGITS, correct));
    while (digits > 0 && !isClose(digits)) digits -= 1;
    return digits;
}

/** Schranke mit zwei Ziffern, nach unten oder oben gerundet */
export function formatBound(value: number, direction: 'down' | 'up'): string {
    const side = direction === 'up' ? 1 : -1;
    const nearest = Number(value.toPrecision(2));
    const isBeyond = side * (nearest - value) >= -(TOLERANCE - 1) * Math.abs(value);
    const unit = value === 0 ? 0 : 10 ** (placeOf(value) - 1);
    return formatNumber(isBeyond ? nearest : nearest + side * unit, 2);
}

/** Kleinster und größter Wert, den die Zahl haben kann */
export function formatRange({ value, error }: Rounded): readonly [low: string, high: string] {
    const [low, high] = [value - error, value + error];
    // Neben der anderen Grenze ist so Kleines nur der Zuschlag für die Rundung in den Schranken.
    const least = (TOLERANCE - 1) * Math.max(Math.abs(low), Math.abs(high));
    const tidy = (bound: number): number => (Math.abs(bound) <= least ? 0 : bound);
    return [formatBound(tidy(low), 'down'), formatBound(tidy(high), 'up')];
}

/** Der Wert mit so vielen Stellen, wie seine Schranke mit zwei Ziffern hat */
function writeCenter({ value, error }: Rounded): string {
    const digits = value === 0 ? 0 : placeOf(value) - placeOf(error) + 2;
    return digits > 0 ? formatNumber(value, Math.min(digits, DECIMAL_DIGITS)) : '0';
}

/** Wert, von dem keine Ziffer feststeht, mit seiner Schranke: `3.8 ± 1.1` */
function writeSpread(entry: Rounded): string {
    const text = writeCenter(entry);
    const error = entry.error + Math.abs(Number(text) - entry.value);
    return `${text} ± ${formatBound(error, 'up')}`;
}

/** Mehr Ziffern, als die Fehlerschranke zulässt, wären erfunden. */
function writeRounded(entry: Rounded, precision: number): Written {
    const { value, error } = entry;
    if (error === 0) return writeDecimal(fromNumber(value), precision);
    const digits = Math.min(precision, certainDigits(entry));
    if (digits === 0) return { text: writeSpread(entry), isExact: false };
    return { text: isZero(entry) ? '0' : formatNumber(value, digits), isExact: false };
}

function writeDecimal(value: Rational, precision: number): Written {
    const length = value.d === 1n ? String(absolute(value.n)).length : 0;
    const digits = length <= MAX_INTEGER_LENGTH ? Math.max(precision, length) : precision;
    return { text: formatRational(value, digits), isExact: isExactWith(value, digits) };
}

/** Schreibt eine Zahl in der gewählten Darstellung; zu lange Brüche erscheinen gerundet. */
export function writeEntry(entry: Entry, style: NumberStyle, precision = DECIMAL_DIGITS): Written {
    if (!isRational(entry)) return writeRounded(entry, precision);
    if (style === 'decimal' || isUnwieldy(entry)) return writeDecimal(entry, precision);
    return { text: formatExact(entry), isExact: true };
}

export function formatDecimal(entry: Entry, precision = DECIMAL_DIGITS): string {
    return writeEntry(entry, 'decimal', precision).text;
}

/** Bruch in voller Länge, zum Beispiel `-3/2`. */
export function formatExact({ n, d }: Rational): string {
    return d === 1n ? String(n) : `${n}/${d}`;
}

/** Ob der Bruch zu lang ist, um ihn anzuzeigen. */
export function isUnwieldy(entry: Entry): boolean {
    return isRational(entry) && formatExact(entry).length > MAX_FRACTION_LENGTH;
}

/** Für sich stehende Zahl; gerundete tragen ein ≈. */
export function formatEntry(entry: Entry, style: NumberStyle): string {
    const { text, isExact } = writeEntry(entry, style);
    return isExact ? text : `≈ ${text}`;
}

/**
 * Text für die Eingabezellen; er lässt sich ohne Verlust wieder einlesen. Gerundete Zahlen behalten
 * ihr ≈ und nur so viele Stellen, dass der wahre Wert auf die letzte gerundet ist. Sonst gälten sie
 * beim Einlesen als exakt, und aus Rundungsresten würden Ränge und Determinanten.
 */
export function formatForEditing(entry: Entry): string {
    if (isRational(entry)) return formatExact(entry);
    const { value, error } = entry;
    if (error === 0) return formatExact(fromNumber(value));
    for (let digits = 17; digits > 0 && value !== 0; digits -= 1) {
        const text = value.toExponential(digits - 1);
        const place = Number(text.slice(text.indexOf('e') + 1)) - digits + 1;
        const written = Number(text);
        if (Math.abs(written - value) + error <= errorOfPlace(written, place)) {
            return `≈${value.toPrecision(digits).replace('e', 'E')}`;
        }
    }
    // Keine Ziffer steht fest.
    let place = Math.ceil(Math.log10(2 * boundOf(entry)));
    while (errorOfPlace(0, place) < boundOf(entry)) place += 1;
    return `≈0E${place}`;
}

/** Wie viele Eigenwerte gemeint sind; leer bei einem einzelnen */
export function describeCount({ multiplicity, isGroup }: Eigenvalue): string {
    if (multiplicity === 1) return '';
    return isGroup === true
        ? `${multiplicity} Eigenwerte, im Rahmen der Rundung nicht zu trennen`
        : `Vielfachheit ${multiplicity}`;
}

const isVague = (entry: Entry): entry is Rounded =>
    !isRational(entry) && entry.error > 0 && certainDigits(entry) === 0;

/** Komplexe Zahl, von der ein Teil keine sichere Ziffer hat: `3.8 + 2.1i ± 1.1` */
function writeComplexSpread(re: Rounded, im: Rounded): Written {
    const error = Math.max(re.error, im.error);
    const [real = '', height = ''] = [re, im].map(({ value }) => writeCenter({ value, error }));
    const distance = Math.hypot(Number(real) - re.value, Number(height) - im.value);
    const { text } = writeComplex({ text: real, isExact: false }, { text: height, isExact: false });
    return { text: `${text} ± ${formatBound(error + distance, 'up')}`, isExact: false };
}

/** Schreibt re + im·i. Ein Realteil, der nur gerundet null ist, bleibt weg, zählt aber als ≈. */
function writeComplex(real: Written, height: Written): Written {
    const isNegative = height.text.startsWith('-');
    const magnitude = height.text.replace(/^-/, '');
    const imaginary = `${magnitude === '1' ? '' : magnitude}i`;
    const text =
        real.text === '0'
            ? `${isNegative ? '-' : ''}${imaginary}`
            : `${real.text} ${isNegative ? '-' : '+'} ${imaginary}`;
    return { text, isExact: real.isExact && height.isExact };
}

export function writeEigenvalue(
    { re, im, radical }: Eigenvalue,
    style: NumberStyle,
    precision = DECIMAL_DIGITS,
): Written {
    if (style === 'fraction' && radical?.includes('√') === false) {
        return { text: radical, isExact: true };
    }
    const write = (): Written => {
        const real = writeEntry(re, style, precision);
        if (isExactZero(im)) return real;
        return isVague(re) || isVague(im)
            ? writeComplexSpread(toRounded(re), toRounded(im))
            : writeComplex(real, writeEntry(im, style, precision));
    };
    const decimal = write();
    if (style === 'decimal' || radical === undefined) return decimal;
    return { text: `${radical} ≈ ${decimal.text}`, isExact: true };
}

function subscript(value: number): string {
    return String(value).replace(/\d/g, (digit) => String.fromCodePoint(0x2080 + Number(digit)));
}

/** Zeilenumformung in üblicher Schreibweise, zum Beispiel `Z₂ − 3·Z₁`. */
export function formatOperation(operation: RowOperation, style: NumberStyle): string {
    const row = `Z${subscript(operation.row + 1)}`;
    /** Zahl neben ÷ oder ·; gerundete tragen ihr ≈ in der Klammer. */
    const group = (text: string, isExact: boolean): string => {
        if (!isExact) return `(≈ ${text})`;
        return /[/-]/.test(text) ? `(${text})` : text;
    };
    switch (operation.type) {
        case 'swap':
            return `${row} ↔ Z${subscript(operation.other + 1)}`;
        case 'divide': {
            const { text, isExact } = writeEntry(operation.by, style);
            return `${row} ÷ ${group(text, isExact)}`;
        }
        case 'subtract': {
            const { text, isExact } = writeEntry(operation.factor, style);
            const isNegative = text.startsWith('-');
            const magnitude = isNegative ? text.slice(1) : text;
            const factor = isExact && magnitude === '1' ? '' : `${group(magnitude, isExact)}·`;
            return `${row} ${isNegative ? '+' : '−'} ${factor}Z${subscript(operation.source + 1)}`;
        }
    }
}

const isLatexFraction = (entry: Entry, style: NumberStyle): entry is Rational =>
    style === 'fraction' && isRational(entry);

/** Zahlen der Anzeige als LaTeX, auch mit Wurzel und `i`: `(5 + √33)/2 ≈ 5.3722813` */
const toLatexNumber = (text: string): string =>
    text
        .replace(/E\+?(-?\d+)/g, ' \\cdot 10^{$1}')
        .replace(/√(\d+)/g, '\\sqrt{$1}')
        .replaceAll('≈', '\\approx')
        .replaceAll('±', '\\pm');

/** In LaTeX ist Platz für jeden Bruch, deshalb stehen dort auch lange genau da. */
function toLatexEntry(entry: Entry, style: NumberStyle): string {
    if (!isLatexFraction(entry, style)) return toLatexNumber(formatDecimal(entry));
    if (entry.d === 1n) return String(entry.n);
    return `${entry.n < 0n ? '-' : ''}\\frac{${absolute(entry.n)}}{${entry.d}}`;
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
    const write = (rows: Matrix): string[][] => rows.map((row) => row.map(formatForSheet));
    // Sätze stören zwischen den Zahlen; ohne Zahlen sind sie das Ergebnis.
    const isTextOnly = parts.every(({ type }) => type === 'text');
    const blocks = parts.flatMap((part): string[][][] => {
        switch (part.type) {
            case 'matrix':
                return [write(part.rows)];
            case 'scalar':
                return [write([[part.value]])];
            case 'text':
                return isTextOnly ? [[[part.text]]] : [];
            case 'eigenvalue': {
                const { vectors } = part.eigenvalue;
                const { text } = writeEigenvalue(part.eigenvalue, 'decimal', EXPORT_DIGITS);
                const value = [[text]];
                return vectors === null ? [value] : [value, write(vectors)];
            }
        }
    });
    return blocks.flatMap((block, index) => (index === 0 ? block : [[''], ...block]));
}

/**
 * Zahl für eine Tabellenkalkulation. Steht keine Ziffer fest, bleibt die Schranke dabei: Dort ist das
 * Text, und niemand rechnet mit einem erfundenen Wert weiter.
 */
export const formatForSheet = (entry: Entry): string => formatDecimal(entry, EXPORT_DIGITS);

/** Ob jeder Eintrag in dieser Darstellung genau dasteht */
export const isWrittenExactly = (
    rows: Matrix,
    style: NumberStyle,
    precision = DECIMAL_DIGITS,
): boolean =>
    rows.every((row) => row.every((entry) => writeEntry(entry, style, precision).isExact));

export function reportToLatex({ parts }: Report, style: NumberStyle): string {
    const isExact = (rows: Matrix): boolean =>
        rows.flat().every((entry) => isLatexFraction(entry, style)) ||
        isWrittenExactly(rows, style);
    /** Auch ohne Namen davor trägt Gerundetes sein Zeichen. */
    const named = (name: string | undefined, rows: Matrix, text: string): string => {
        const relation = isExact(rows) ? '=' : '\\approx';
        if (name !== undefined) return `${name} ${relation} ${text}`;
        return relation === '=' ? text : `${relation} ${text}`;
    };
    return parts
        .flatMap((part) => {
            switch (part.type) {
                case 'matrix':
                    return [named(part.latex ?? part.name, part.rows, toLatex(part.rows, style))];
                case 'scalar':
                    return [
                        named(
                            part.latex ?? part.name,
                            [[part.value]],
                            toLatexEntry(part.value, style),
                        ),
                    ];
                case 'text':
                    return [part.latex ?? `\\text{${part.text}}`];
                case 'eigenvalue': {
                    const { eigenvalue } = part;
                    const { vectors } = eigenvalue;
                    const written = writeEigenvalue(eigenvalue, style);
                    const relation = written.isExact ? '=' : '\\approx';
                    const value = `\\lambda ${relation} ${toLatexNumber(written.text)}`;
                    return vectors === null
                        ? [value]
                        : [value, named('v', vectors, toLatex(vectors, style))];
                }
            }
        })
        .join('\n');
}

/** Zehnerpotenz in der Schreibweise anderer Programme; das kleine e ist hier die Eulersche Zahl. */
const LONE_POWER = /^([-+−≈]*[\d.,]+)e([-+]?\d+)$/;
const EVERY_POWER = /((?:^|[^\p{L}\d.,])[\d.,]+)e([-+]?\d+)(?![\p{L}\d.,])/gu;

/**
 * Schreibt Zehnerpotenzen anderer Programme um: allein wie in `2e+3` und in Ausdrücken mit Leerraum
 * oder Semikolon wie `1.5e-3 + 1`. Ohne beides, etwa in `(2e+3)/5`, stammt der Text eher aus einer
 * Zelle von hier und bleibt.
 */
function tidyCell(cell: string): string {
    const text = cell.trim();
    return text.replace(/[\s;]/.test(text) ? EVERY_POWER : LONE_POWER, '$1E$2');
}

/** Trennzeichen innerhalb runder Klammern und ihre Platzhalter aus dem privaten Zeichenbereich */
const MASKS: readonly (readonly [separator: string, mask: string])[] = [
    [' ', '\uE000'],
    [',', '\uE001'],
    [';', '\uE002'],
];

/**
 * Was in runden Klammern steht, gehört zu einem Ausdruck wie `log(8, 2)` und trennt keine Spalten.
 * Fehlt eine Klammer, ist es kein Ausdruck und bleibt, wie es ist.
 */
function maskArguments(line: string): string {
    let depth = 0;
    const masked = line.replace(/[(),;]|[^\S\t]/g, (character) => {
        if (character === '(') depth += 1;
        if (character === ')') depth = depth > 0 ? depth - 1 : Number.NaN;
        if (!(depth > 0) || character === '(' || character === ')') return character;
        return MASKS.find(([separator]) => separator === character)?.[1] ?? '\uE000';
    });
    return depth === 0 ? masked : line;
}

const unmaskArguments = (cell: string): string =>
    MASKS.reduce((text, [separator, mask]) => text.replaceAll(mask, separator), cell);

/** Ob der Text für sich in einer Zelle stehen kann; ob er einen Wert hat, zählt hier nicht. */
function isExpression(text: string): boolean {
    try {
        parseExpression(text.replaceAll('≈', ''));
        return true;
    } catch (error) {
        if (error instanceof CalculatorError) return false;
        throw error;
    }
}

/**
 * Leerraum trennt Spalten, steht aber auch in Ausdrücken wie `1 + 2` und `sin 30`. Dann ist jede
 * Zeile für sich lesbar, ein Teil davon wie `+` oder `sin` aber nicht.
 */
const isColumn = (lines: readonly string[], rows: readonly (readonly string[])[]): boolean =>
    lines.length <= MAX_SIZE &&
    lines.every(isExpression) &&
    rows.some((row) => row.some((cell) => cell !== '' && !isExpression(cell)));

/** Ob der Text eine Zahl ist, auch gerundet oder mit Schranke wie `≈1,5` und `3,8±1,1` */
const isNumber = (text: string): boolean =>
    text
        .replace(/^≈/, '')
        .split('±')
        .every((part) => parseRational(part) !== null);

/**
 * Trennzeichen der Spalten. Ein Komma zwischen Ziffern ist überall das Dezimalkomma. Es trennt nur
 * in Klammerschreibweise, vor Leerraum und in Zeilen, die als Dezimalzahl keinen Sinn ergeben. Steht
 * hinter den trennenden Kommas Leerraum, bleiben die übrigen Dezimalkommas: `1,5, 2,5`
 */
function findSeparator(text: string, isBracketed: boolean): RegExp {
    if (text.includes('\t')) return /\t/;
    if (!isBracketed && text.includes(';')) return /;/;
    const lines = text.split('\n').map((line) => line.trim().replace(/,$/, ''));
    if (/,[^\S\n]/.test(text)) {
        const cells = lines.flatMap((line) => line.split(/,\s+/));
        const isSpaced = cells.every((cell) => !cell.includes(',') || isNumber(cell));
        return isSpaced ? /,\s+/ : /,/;
    }
    if (lines.some((line) => /\s/.test(line))) return /\s+/;
    const isDecimal = lines.every((line) => line === '' || isNumber(line));
    return isDecimal && !isBracketed ? /\t/ : /,/;
}

/** Umbrüche am Ende; ein regulärer Ausdruck suchte sie nach jedem Umbruch von vorn. */
function dropFinalBreaks(text: string, limit = Infinity): string {
    let end = text.length;
    while (end > 0 && text.length - end < limit && text.charAt(end - 1) === '\n') end -= 1;
    return text.slice(0, end);
}

/**
 * Liest eine eingefügte Tabelle. Zeilen trennt ein Umbruch, Spalten ein Tabulator, Semikolon,
 * Leerraum oder Komma. Auch `[1 2; 3 4]` und `[[1, 2], [3, 4]]` werden verstanden, und Ausdrücke mit
 * Leerraum wie `≈ 1.41` bleiben ganz. Bei Zellen aus einer Tabellenkalkulation (`isGrid`) trennt nur
 * der Tabulator.
 */
export function parseTable(source: string, isGrid = false): string[][] {
    const text = dropFinalBreaks(source.replace(/\r\n?/g, '\n'), isGrid ? 1 : Infinity);
    if (text.trim() === '') return [];
    if (isGrid) return text.split('\n').map((line) => line.split('\t').map(tidyCell));

    const masked = text
        .replace(/≈[^\S\t\n]+(?=[-−]?\d)/g, '≈')
        .replace(/[^\S\t\n]?±[^\S\t\n]?/g, '±')
        .split('\n')
        .map(maskArguments)
        .join('\n');
    const isBracketed = masked.trimStart().startsWith('[');
    const body = isBracketed
        ? masked
              .replace(/\][\s,;]*\[/g, '\n')
              .replace(/[[\]]/g, '')
              .replace(/;/g, '\n')
        : masked;
    // Neben Tabulator und Semikolon ist nichts auch etwas: eine leere Zelle, und die zählt als 0.
    const hasCells = !isBracketed && /[\t;]/.test(body);
    const lines = body
        .split('\n')
        .filter((line) => hasCells || line.trim() !== '')
        .map((line) => (hasCells ? line : line.trim().replace(/,$/, '')));
    const separator = findSeparator(body, isBracketed);
    const rows = lines.map((line) => line.split(separator).map(unmaskArguments).map(tidyCell));
    if (isBracketed || hasCells) return rows;
    const whole = lines.map(unmaskArguments);
    return isColumn(whole, rows) ? whole.map((line) => [tidyCell(line)]) : rows;
}
