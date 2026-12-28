import { CalculatorError, shorten } from '../errors.ts';
import { rejectPeriod } from '../exact/decimal.ts';
import { add, multiply, ONE, parseRational, rational, type Rational } from '../exact/rational.ts';
import { MAX_PI_EXPONENT, type Factor } from './factor.ts';
import { syntaxError, type Reader } from './reader.ts';

/** Zahl mit der Genauigkeit ihrer Schreibweise */
export interface NumberLiteral {
    readonly value: Factor;
    /** Geltende Ziffern; Brüche und Vielfache von π sind exakt. */
    readonly digits: number;
    /** Zehnerexponent der letzten Stelle: 0 bei `20`, −1 bei `20,5`; ohne Stellen `null` */
    readonly lastPlace: number | null;
}

/** Dezimalzahl ohne π, wie sie auch als Zähler in einer Einheit steht: `l/100 km` */
interface Decimal {
    readonly value: Rational;
    readonly digits: number;
    readonly lastPlace: number;
}

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const RAISED = `[⁻⁺]?[${SUPERSCRIPTS}]+`;
const GAP = '[ \\u00a0\\u2009\\u202f]';
const PLAIN = '\\d+(?:[.,]\\d*)?|[.,]\\d+';
const TIMES = '[·×*⋅∙]';

const DECIMAL = new RegExp(PLAIN, 'y');
/** `12 345,6`, `1.234,5`, `1,234.5` und `1.234.567`; ein einzelnes `1.234` bleibt Dezimalzahl. */
const GROUPED = new RegExp(
    `[1-9]\\d{0,2}(?:(?:${GAP}\\d{3})+(?:[.,]\\d*)?|(?:\\.\\d{3})+,\\d*|(?:,\\d{3})+\\.\\d*|` +
        '(?:\\.\\d{3}){2,}|(?:,\\d{3}){2,})(?![.,]?\\d)',
    'y',
);
const FRACTION = /(\d+)\s*\/\s*(\d+)(?![.,\d])/y;
const MIXED = new RegExp(
    `([1-9]\\d{0,2}(?:${GAP}\\d{3})+|\\d+)\\s+(\\d+)\\s*\\/\\s*(\\d+)(?![.,\\d])`,
    'y',
);
/** `π`, `3·π/2`, `2π` und `π^2` */
const PI_ABOVE = new RegExp(
    `(?:(${PLAIN})\\s*${TIMES}?\\s*)?π(?:\\^(\\d+)|(${RAISED}))?(?:\\s*\\/\\s*(\\d+)(?![.,\\d]))?`,
    'y',
);
/** `180/π` und `5/(3·π)` */
const PI_BELOW = new RegExp(
    `(\\d+)\\s*\\/\\s*(?:π|\\(\\s*(\\d+)\\s*${TIMES}\\s*π)(?:\\^(\\d+)|(${RAISED}))?(\\s*\\))?`,
    'y',
);
/** Der Zehnerexponent verlangt wie in allen Modi ein großes E. */
const EXPONENT = /E([+\-−–]?\d+)/y;
const POWER_OF_TEN = `10(?:\\^\\s*(?:\\(\\s*([+\\-−–]?\\d+)\\s*\\)|([+\\-−–]?\\d+))|(${RAISED}))`;
const TEN = new RegExp(POWER_OF_TEN, 'y');
const TIMES_TEN = new RegExp(`\\s*${TIMES}\\s*${POWER_OF_TEN}`, 'y');
const MAX_EXPONENT_DIGITS = 3;
/** Beim Tippen steht der Bruch oder die Zehnerpotenz erst halb da: `5 3/`, `3·10^` */
const UNFINISHED = new RegExp(
    `^(?:(?:\\d+\\s*)?/|${TIMES}\\s*(?:10?)?|(?:${TIMES}\\s*10)?(?:\\^\\s*(?:[+\\-−–]|\\(\\s*[+\\-−–]?\\d*)?|[⁻⁺]))$`,
);

/** Liest `-2`, `−2` und `⁻²`. */
export function readExponent(text: string): number {
    const plain = text
        .replace(/[−–⁻]/, '-')
        .replace('⁺', '+')
        .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]/g, (digit) => String(SUPERSCRIPTS.indexOf(digit)));
    return Number(plain);
}

function readPowerOfTen(match: RegExpExecArray): number {
    const text = match.slice(1).find((group: string | undefined) => group !== undefined) ?? '0';
    if (text.replace(/^\D/, '').length > MAX_EXPONENT_DIGITS) {
        throw syntaxError('Zehnerexponent zu groß');
    }
    return readExponent(text);
}

/** Entfernt Gliederungszeichen; nur das letzte Zeichen kann das Dezimalzeichen sein. */
function removeGrouping(text: string): string {
    const compact = text.replace(/\s/g, '');
    const marks = compact.replace(/\d/g, '');
    const hasDecimalMark = marks.length === 1 || new Set(marks).size > 1;
    const position = hasDecimalMark ? compact.lastIndexOf(marks.slice(-1)) : compact.length;
    const whole = compact.slice(0, position).replace(/\D/g, '');
    return `${whole}${compact.slice(position)}`;
}

function toDecimal(text: string, power: number): Decimal {
    const plain = removeGrouping(text);
    const mantissa = parseRational(plain);
    const scale = parseRational(`1E${power}`);
    if (mantissa === null || scale === null) throw new TypeError(`Zahl: ${text}`);
    const [whole = '', fraction = ''] = plain.split(/[.,]/);
    const digits = `${whole}${fraction}`.replace(/^0+/, '').length;
    return {
        value: multiply(mantissa, scale),
        digits: Math.max(1, digits),
        lastPlace: power - fraction.length,
    };
}

/** Schreibweisen, die ähnlich aussehen, aber anderes bedeuten oder unvollständig sind */
function rejectLookalikes(text: string, reader: Reader): void {
    const { rest } = reader;
    const small = /^e[+\-−–]?\d+/.exec(rest)?.[0];
    if (small !== undefined) {
        const number = `${shorten(text)}${shorten(small.toUpperCase())}`;
        throw syntaxError(
            `Zehnerpotenzen mit großem E schreiben: ${number}. Das kleine e ist die Eulersche Zahl.`,
        );
    }
    if (/^E(?!\p{L})/u.test(rest)) {
        throw new CalculatorError('incomplete', `Exponent fehlt, zum Beispiel ${shorten(text)}E3.`);
    }
    const period = /^(\d+)\.$/.exec(text)?.[1];
    const repeated = /^\((\d+)\)/.exec(rest)?.[1];
    if (period !== undefined && repeated !== undefined) rejectPeriod(period, repeated);
    // 12'345 hieße 12 Fuß und 345, gemeint ist die Schweizer Gliederung.
    const group = /^['’]\d{3}(?!\d)/.exec(rest)?.[0];
    if (group !== undefined) {
        const quoted = shorten(text);
        throw syntaxError(
            `Mehrdeutig: ${quoted}${group}. Ziffern mit Leerzeichen gliedern: ${quoted} ${group.slice(1)}`,
        );
    }
}

/** Liest `12 345,6`, `0.5` oder `1E-3`. */
export function readDecimal(reader: Reader): Decimal | null {
    const text = reader.match(GROUPED)?.[0] ?? reader.match(DECIMAL)?.[0];
    if (text === undefined) return null;
    const exponent = reader.match(EXPONENT);
    if (exponent === null) rejectLookalikes(text, reader);
    return toDecimal(text, exponent === null ? 0 : readPowerOfTen(exponent));
}

/** Meldet eine angefangene Zahl als unvollständig und nicht als Fehler. */
export function rejectUnfinishedNumber({ rest }: Reader): void {
    if (UNFINISHED.test(rest)) throw new CalculatorError('incomplete', 'Zahl unvollständig');
}

/**
 * Zwei Zahlen ohne Einheit dazwischen sind kein Produkt, sondern falsch gegliedert: `12 34 m`.
 * `start` ist der Anfang der ersten Zahl.
 */
export function rejectSecondNumber(reader: Reader, start: number): void {
    const { rest, source, position } = reader;
    const second = /^[.,]?\d[\d.,]*/.exec(rest)?.[0];
    if (second === undefined) return;
    const text = source.slice(start, position + second.length);
    throw new CalculatorError(
        rest === second ? 'incomplete' : 'syntax',
        `Zwei Zahlen hintereinander: ${shorten(text)}. Zifferngruppen haben drei Stellen: 12 345`,
    );
}

function quotient(n: bigint, d: bigint): Rational {
    if (d === 0n) throw new CalculatorError('domain', 'Division durch null');
    return rational(n, d);
}

const exactly = (ratio: Rational, pi = 0): NumberLiteral => ({
    value: { ratio, pi: ratio.n === 0n ? 0 : pi },
    digits: Number.POSITIVE_INFINITY,
    lastPlace: null,
});

function readPiExponent(plain: string | undefined, raised: string | undefined): number {
    const exponent = readExponent(plain ?? raised ?? '1');
    if (Math.abs(exponent) > MAX_PI_EXPONENT) throw syntaxError('Exponent von π zu groß');
    return exponent;
}

function readMultipleOfPi(reader: Reader): NumberLiteral | null {
    const start = reader.position;
    const below = reader.match(PI_BELOW);
    if (below !== null) {
        const [, n = '0', d, plain, raised, end] = below;
        if ((d === undefined) === (end === undefined)) {
            const ratio = quotient(BigInt(n), BigInt(d ?? '1'));
            return exactly(ratio, -readPiExponent(plain, raised));
        }
        reader.position = start;
    }
    const above = reader.match(PI_ABOVE);
    if (above === null) return null;
    const [, count, plain, raised, d = '1'] = above;
    const ratio = count === undefined ? ONE : (parseRational(count) ?? ONE);
    return exactly(multiply(ratio, quotient(1n, BigInt(d))), readPiExponent(plain, raised));
}

/**
 * Gemischte Zahl wie `5 1/2`. Bei `1 500/7` könnte das Leerzeichen auch Ziffern gliedern; nur wenn
 * beide Lesarten dasselbe ergeben, ist die Angabe eindeutig.
 */
function readMixed(reader: Reader): NumberLiteral | null {
    const match = reader.match(MIXED);
    if (match === null) return null;
    const [text, first = '0', n = '0', d = '1'] = match;
    const whole = first.replace(/\s/g, '');
    const value = add(rational(BigInt(whole)), quotient(BigInt(n), BigInt(d)));
    const canBeGrouped = n.length === 3 && (whole.length <= 3 || whole !== first);
    if (canBeGrouped) {
        const joined = quotient(BigInt(whole + n), BigInt(d));
        if (joined.n !== value.n || joined.d !== value.d) {
            const plain = shorten(`${whole}${n}/${d}`);
            throw syntaxError(`Mehrdeutig: ${shorten(text)}. Als Bruch ohne Leerzeichen: ${plain}`);
        }
    }
    return exactly(value);
}

/**
 * Liest eine Zahl in jeder Schreibweise, in der die App selbst Werte ausgibt: `0.5`, `250/9`,
 * `8.01·10⁻¹⁹`, `1E-7`, `π/2`, dazu gegliederte und gemischte Zahlen.
 */
export function readNumber(reader: Reader): NumberLiteral | null {
    const exact = readMultipleOfPi(reader) ?? readMixed(reader);
    if (exact !== null) return exact;
    const fraction = reader.match(FRACTION);
    if (fraction !== null) {
        const [, n = '0', d = '1'] = fraction;
        return exactly(quotient(BigInt(n), BigInt(d)));
    }
    const start = reader.position;
    const ten = reader.match(TEN);
    const decimal = ten === null ? readDecimal(reader) : toDecimal('1', readPowerOfTen(ten));
    if (decimal === null) return null;
    const text = reader.source.slice(start, reader.position);
    const isPlain = ten === null && !text.includes('E');
    const power = isPlain ? reader.match(TIMES_TEN) : null;
    const { value, digits, lastPlace } =
        power === null ? decimal : toDecimal(text, readPowerOfTen(power));
    return { value: { ratio: value, pi: 0 }, digits, lastPlace };
}
