import { CalculatorError } from '../errors.ts';
import { toSuperscript } from '../exact/decimal.ts';
import {
    add,
    divide,
    multiply,
    negate,
    parseRational,
    rational,
    ZERO,
    type Rational,
} from '../exact/rational.ts';
import { findUnit, suggestUnit, type PrefixedUnit } from './catalog.ts';
import { combine, DIMENSIONLESS, isSameDimension, type Dimension } from './dimension.ts';
import { multiplyFactors, powerOf, UNITY, type Factor } from './factor.ts';

/** Ein Faktor einer zusammengesetzten Einheit, zum Beispiel `s⁻²` oder `(100 km)⁻¹` */
export interface UnitPart {
    readonly symbol: string;
    readonly source: PrefixedUnit | null;
    readonly count: Rational;
    readonly exponent: number;
}

export interface Unit {
    /** Eindeutige Schreibweise: J/kg·K wird zu J·K/kg. */
    readonly text: string;
    readonly factor: Factor;
    readonly dimension: Dimension;
    /** Nur bei einzelnen Temperatureinheiten; in Zusammensetzungen zählt die Differenz. */
    readonly offset: Rational | null;
    readonly parts: readonly UnitPart[];
    readonly isMeasured: boolean;
}

/** Eingegebene Größe; ohne Einheit bleibt `unit` leer. */
export interface Quantity {
    readonly value: Rational;
    readonly unit: Unit | null;
    /** Geltende Ziffern der Eingabe */
    readonly significantDigits: number;
    /** Angabe aus mehreren Teilen wie `5 ft 11 in`, so wie sie eingegeben wurde */
    readonly mixedText: string | null;
}

export interface Request {
    readonly quantity: Quantity;
    readonly target: Unit | null;
}

const MAX_EXPONENT = 12;
const MAX_NESTING_DEPTH = 20;
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

const NUMBER = /(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d{1,3}(?!\d))?/y;
const FRACTION = /\d+\s*\/\s*\d+(?![.,\d])/y;
const MIXED = /(\d+)\s+(\d+)\s*\/\s*(\d+)(?![.,\d])/y;
/** Buchstaben und Sonderzeichen von Einheiten, einschließlich `Δ°C` und `gₙ` */
const SYMBOL = /Δ?[°℃℉]?\p{L}+(?:0(?![\d.,]))?ₙ?|[°℃℉′″'"%‰]+/uy;
/** `m^2`, `m^(-2)`, `m2`, `s-1` oder `m²`; ohne Dach nur unmittelbar am Zeichen */
const EXPONENT = /(?:\^\s*\(?)?([-−]?\d+)\)?|(⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/y;
const OPERATOR = /[·*×/]/y;

const syntaxError = (message: string): CalculatorError => new CalculatorError('syntax', message);

function unknownUnit(symbol: string): CalculatorError {
    const suggestion = suggestUnit(symbol);
    const hint = suggestion === null ? '' : ` Meintest du ${suggestion}?`;
    return new CalculatorError('input', `Unbekannte Einheit: ${symbol}.${hint}`);
}

class Reader {
    readonly source: string;
    position = 0;
    #depth = 0;

    constructor(source: string) {
        this.source = source;
    }

    skipSpace(): boolean {
        const start = this.position;
        while (/\s/.test(this.source.charAt(this.position))) this.position += 1;
        return this.position > start;
    }

    get isAtEnd(): boolean {
        return this.position >= this.source.length;
    }

    match(pattern: RegExp): RegExpExecArray | null {
        pattern.lastIndex = this.position;
        const match = pattern.exec(this.source);
        if (match !== null) this.position += match[0].length;
        return match;
    }

    take(character: string): boolean {
        if (this.source.charAt(this.position) !== character) return false;
        this.position += 1;
        return true;
    }

    fail(): never {
        const rest = this.source.slice(this.position).trim();
        if (rest === '') throw new CalculatorError('incomplete', 'Einheit unvollständig');
        throw syntaxError(`Nicht lesbar ab: ${rest}`);
    }

    /** Einheit, bis etwas folgt, das keine mehr ist: Ende, Zahl oder Zielangabe */
    unit(): UnitPart[] {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Einheit zu tief verschachtelt');
        const parts = [...this.#factor()];
        for (;;) {
            const before = this.position;
            const hasSpace = this.skipSpace();
            const operator = this.match(OPERATOR)?.[0];
            this.skipSpace();
            if (operator === undefined) {
                // Ein Leerzeichen allein multipliziert: `N m`. Eine Zahl beginnt dagegen eine neue Angabe.
                const next = this.source.charAt(this.position);
                const isUnit = hasSpace && /[\p{L}°(]/u.test(next) && !this.#startsTarget();
                if (!isUnit) {
                    this.position = before;
                    break;
                }
            }
            const sign = operator === '/' ? -1 : 1;
            for (const part of this.#factor()) {
                parts.push({ ...part, exponent: part.exponent * sign });
            }
        }
        this.#depth -= 1;
        return parts;
    }

    /** Folgt „in“, „nach“, „to“ und dahinter noch etwas? Allein stehendes „in“ ist der Zoll. */
    #startsTarget(): boolean {
        return /^(?:in|nach|to|als)\s+\S/.test(this.source.slice(this.position));
    }

    #factor(): UnitPart[] {
        if (this.take('(')) {
            const inner = this.unit();
            this.skipSpace();
            if (!this.take(')')) this.fail();
            const exponent = this.#exponent();
            return inner.map((part) => ({ ...part, exponent: part.exponent * exponent }));
        }
        const number = this.match(NUMBER)?.[0];
        const count = number === undefined ? rational(1n) : parseRational(number);
        if (count === null || count.n === 0n) this.fail();
        if (number !== undefined) this.skipSpace();
        const symbol = this.match(SYMBOL)?.[0];
        if (symbol === undefined) {
            if (number === undefined) this.fail();
            return [{ symbol: '', source: null, count, exponent: 1 }];
        }
        const source = findUnit(symbol);
        if (source === null) throw unknownUnit(symbol);
        const canonical = source.prefix.symbol + source.unit.symbol;
        // Hinter Zeichen wie ′ und ″ folgt die nächste Zahl: 5′11″, 6°30′
        const exponent = /\p{L}$/u.test(symbol) ? this.#exponent() : 1;
        return [{ symbol: canonical, source, count, exponent }];
    }

    #exponent(): number {
        const match = this.match(EXPONENT);
        if (match === null) return 1;
        const [, plain, raised] = match;
        const digits =
            plain?.replace('−', '-') ??
            (raised ?? '1')
                .replace('⁻', '-')
                .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (digit) => String(SUPERSCRIPTS.indexOf(digit)));
        const exponent = Number(digits);
        if (Math.abs(exponent) > MAX_EXPONENT) throw syntaxError('Exponent der Einheit zu groß');
        return exponent;
    }

    number(): { value: Rational; digits: number } | null {
        const start = this.position;
        const mixed = this.match(MIXED);
        if (mixed !== null) {
            const [text, whole = '0', n = '0', d = '1'] = mixed;
            return {
                value: add(rational(BigInt(whole)), this.#quotient(n, d)),
                digits: text.replace(/\D/g, '').length,
            };
        }
        const fraction = this.match(FRACTION)?.[0];
        if (fraction !== undefined) {
            const [n = '0', d = '1'] = fraction.split('/').map((part) => part.trim());
            return { value: this.#quotient(n, d), digits: Number.POSITIVE_INFINITY };
        }
        const text = this.match(NUMBER)?.[0];
        const value = text === undefined ? null : parseRational(text);
        if (text === undefined || value === null) {
            this.position = start;
            return null;
        }
        const digits = text
            .replace(/[eE].*$/, '')
            .replace(/[.,]/, '')
            .replace(/^0+/, '');
        return { value, digits: Math.max(1, digits.length) };
    }

    #quotient(n: string, d: string): Rational {
        const divisor = BigInt(d);
        if (divisor === 0n) throw new CalculatorError('domain', 'Division durch null');
        return rational(BigInt(n), divisor);
    }
}

/** Fasst gleiche Zeichen zusammen, damit m·m zu m² und m/m zu 1 wird. */
function collect(parts: readonly UnitPart[]): UnitPart[] {
    const merged: UnitPart[] = [];
    for (const part of parts) {
        const index = merged.findIndex(
            ({ symbol, count }) =>
                symbol === part.symbol && count.n === part.count.n && count.d === part.count.d,
        );
        const existing = merged[index];
        if (existing === undefined) merged.push(part);
        else merged[index] = { ...existing, exponent: existing.exponent + part.exponent };
    }
    return merged.filter(({ exponent }) => exponent !== 0);
}

function writeParts(parts: readonly UnitPart[]): string {
    const write = (selected: readonly UnitPart[]): string[] =>
        selected.map(({ symbol, count, exponent }) => {
            const size = Math.abs(exponent);
            const number = count.d === 1n ? String(count.n) : `${count.n}/${count.d}`;
            const hasCount = count.n !== 1n || count.d !== 1n || symbol === '';
            const name = hasCount ? `${number} ${symbol}`.trim() : symbol;
            if (size === 1) return name;
            return `${hasCount ? `(${name})` : name}${toSuperscript(size)}`;
        });
    const top = write(parts.filter(({ exponent }) => exponent > 0)).join('·');
    const bottom = write(parts.filter(({ exponent }) => exponent < 0));
    if (bottom.length === 0) return top === '' ? '1' : top;
    const divisor = bottom.join('·');
    const isSimple = bottom.length === 1 && !divisor.includes(' ');
    return `${top === '' ? '1' : top}/${isSimple ? divisor : `(${divisor})`}`;
}

function toUnit(source: readonly UnitPart[]): Unit {
    const parts = collect(source);
    const [first] = parts;
    const isSingle = parts.length === 1 && first?.exponent === 1 && first.source !== null;
    let factor = UNITY;
    let dimension = DIMENSIONLESS;
    for (const { source: named, count, exponent } of parts) {
        factor = multiplyFactors(factor, powerOf({ ratio: count, pi: 0 }, exponent));
        if (named === null) continue;
        const size = multiplyFactors(named.prefix.factor, named.unit.factor);
        factor = multiplyFactors(factor, powerOf(size, exponent));
        dimension = combine(dimension, named.unit.dimension, exponent);
    }
    return {
        text: writeParts(parts),
        factor,
        dimension,
        offset: isSingle ? first.source.unit.offset : null,
        parts,
        isMeasured: parts.some(({ source: named }) => named?.unit.isMeasured === true),
    };
}

function readUnit(reader: Reader): Unit {
    return toUnit(reader.unit());
}

/** Liest eine Einheit wie `km/h`, `kg·m²/s²`, `J/(kg K)` oder `l/100 km`. */
export function parseUnit(source: string): Unit {
    const reader = new Reader(source.trim());
    const unit = readUnit(reader);
    reader.skipSpace();
    if (!reader.isAtEnd) reader.fail();
    return unit;
}

function readQuantity(reader: Reader): Quantity {
    const start = reader.position;
    let count = 0;
    const isNegative = reader.take('-') || reader.take('−');
    if (!isNegative) reader.take('+');
    let total = ZERO;
    let unit: Unit | null = null;
    let significantDigits = 0;
    for (;;) {
        reader.skipSpace();
        const number = reader.number();
        if (number === null) {
            if (unit !== null) break;
            throw new CalculatorError('input', 'Ungültige Zahl.');
        }
        significantDigits = Math.max(significantDigits, number.digits);
        reader.skipSpace();
        const next = reader.source.slice(reader.position);
        if (next === '' || TARGET_AFTER_NUMBER.test(next)) {
            if (unit !== null) throw new CalculatorError('incomplete', 'Einheit unvollständig');
            total = number.value;
            break;
        }
        const part = readUnit(reader);
        count += 1;
        if (unit === null) {
            unit = part;
            total = number.value;
        } else {
            total = add(total, multiply(number.value, ratioOf(part, unit)));
            // 5 ft 11 in ist auf den Zoll genau; die Stellen des ersten Teils sagen darüber nichts.
            significantDigits = Number.POSITIVE_INFINITY;
        }
    }
    const mixedText = count > 1 ? reader.source.slice(start, reader.position).trim() : null;
    return { value: isNegative ? negate(total) : total, unit, significantDigits, mixedText };
}

/** Größenverhältnis zweier Teile einer Angabe wie `1 h 30 min` */
function ratioOf(part: Unit, unit: Unit): Rational {
    const isAllowed =
        isSameDimension(part.dimension, unit.dimension) &&
        part.offset === null &&
        unit.offset === null &&
        part.factor.pi === unit.factor.pi;
    if (!isAllowed) {
        throw new CalculatorError(
            'domain',
            `${unit.text} und ${part.text} lassen sich nicht zusammenzählen`,
        );
    }
    return divide(part.factor.ratio, unit.factor.ratio);
}

const TARGET = /^\s*(?:→|->|=|(?:in|nach|to|als)\s+(?=\S))\s*/;
/** Direkt hinter einer Zahl ist „in“ der Zoll und kein Bindewort. */
const TARGET_AFTER_NUMBER = /^(?:→|->|=|(?:nach|to|als)\s+(?=\S))/;
/** „5 in cm“ meint fünf Zoll in Zentimetern. */
const INCHES_IN = /(\d\s*in)\s+(?!(?:in|nach|to|als)\s)(?=[\p{L}°])/u;

/** Liest eine ganze Anfrage: `182`, `5 ft 11 in` oder `100 km/h in mph`. */
export function parseRequest(source: string): Request {
    const reader = new Reader(source.trim().replace(INCHES_IN, '$1 → '));
    const quantity = readQuantity(reader);
    const rest = reader.source.slice(reader.position);
    const arrow = TARGET.exec(rest)?.[0];
    if (arrow === undefined) {
        if (rest.trim() !== '') reader.fail();
        return { quantity, target: null };
    }
    return { quantity, target: parseUnit(rest.slice(arrow.length)) };
}
