import { CalculatorError, shorten } from '../errors.ts';
import { add, negate, rational, type Rational } from '../exact/rational.ts';
import { findUnits, PHRASES, suggestUnit } from './catalog.ts';
import { DIMENSIONLESS, isSameDimension } from './dimension.ts';
import { divideFactors, evaluateFactor, multiplyFactors, type Factor } from './factor.ts';
import {
    readDecimal,
    readExponent,
    readNumber,
    rejectSecondNumber,
    rejectUnfinishedNumber,
} from './number.ts';
import { Reader, syntaxError } from './reader.ts';
import {
    areDifferentQuantities,
    checkExponent,
    createUnit,
    isSameGeometry,
    MAX_EXPONENT,
    type Unit,
    type UnitPart,
} from './unit.ts';

export type { Unit };

/** Eingegebene Größe; ohne Einheit bleibt `unit` leer. */
export interface Quantity {
    /** Exakter Wert, bei Vielfachen von π mit π als Symbol */
    readonly amount: Factor;
    /** Dasselbe als Bruch; nur mit π gerundet, auf rund 50 Stellen */
    readonly value: Rational;
    readonly unit: Unit | null;
    /** Geltende Ziffern der Eingabe */
    readonly significantDigits: number;
    /** Zehnerexponent der letzten Stelle; exakte Angaben wie 1/3 haben keine. */
    readonly lastPlace: number | null;
    /** Die Zahl, wie sie eingegeben wurde; bei Angaben aus mehreren Teilen `null` */
    readonly numberText: string | null;
    /** Angabe aus mehreren Teilen wie `5 ft 11 in`, so wie sie eingegeben wurde */
    readonly mixedText: string | null;
    /** Mit ≈ davor ist die Zahl nur gerundet bekannt, wie ein ANS von √2. */
    readonly isRounded: boolean;
}

export interface Request {
    readonly quantity: Quantity;
    readonly target: Unit | null;
}

const MAX_LENGTH = 400;
const MAX_NESTING_DEPTH = 20;

/** Buchstaben und Sonderzeichen von Einheiten, einschließlich `Δ°C`, `gₙ` und dessen Ersatz `g0` */
const SYMBOL = /g0(?![\d.,\p{L}°′″'"])|Δ?[°℃℉]?\p{L}+ₙ?|[°℃℉′″'"%‰]+/uy;
const FLUID_OUNCE = /fl\.?\s?oz\.?(?!\p{L})/uy;
/** „Grad Celsius“, `deg C`, `° F`: Winkelgrad mal Coulomb oder Farad meint damit niemand. */
const DEGREES = /(?:Grad|deg|°)\s*(Celsius|Fahrenheit|Rankine|Kelvin|[CFRK])(?!\p{L})/iuy;
const DEGREE_SYMBOLS: Readonly<Record<string, string>> = { C: '°C', F: '°F', R: '°R', K: 'K' };
/** „pro“ steht oft für das „je“ der Auswahl; ein Exponent gehört nur zum letzten Wort. */
const createPhrasePattern = (names: readonly string[]): RegExp =>
    new RegExp(
        `(?:${names
            .toSorted((a, b) => b.length - a.length)
            .map((name) =>
                name
                    .replace(/[().+^]/g, '\\$&')
                    .replace(/ je /g, ' (?:je|pro) ')
                    .replace(/ /g, '\\s+'),
            )
            .join('|')})(?![\\p{L}\\d]|\\s*[\\^⁻⁰¹²³⁴-⁹])`,
        'iuy',
    );
const PHRASE = createPhrasePattern([...PHRASES.keys()]);
/** Hinter einem Bruchstrich teilt jedes „je“ weiter: Mol je Liter je Sekunde ist mol/(l·s). */
const PHRASE_BELOW = createPhrasePattern(
    [...PHRASES.keys()].filter((name) => !/ (?:je|auf) /.test(name)),
);
/** Fuß und Zoll, hinter einem Winkel Minuten und Sekunden: 5'11", aber 6°30'15" */
const MARK = /['"]/y;
const ARC_MARKS: Readonly<Record<string, string>> = { "'": '′', '"': '″' };
/** `m^2`, `m^(-2)` oder `m²`; eine Klammer hinter dem Exponenten gehört sonst zur Gruppe. */
const EXPONENT = /\^\s*(?:\(\s*([-−–]?\d+)\s*\)|([-−–]?\d+))|(⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+)/y;
/**
 * `m2`, `s-1` oder `(m/s)2`, nur unmittelbar hinter einem Buchstaben oder einer Klammer. Steht hinter
 * den Ziffern wieder eine Einheit oder ein Komma, beginnt mit ihnen der nächste Teil der Angabe:
 * 1h30min, 5ft11in, 5ft2.5 in.
 */
const BARE_EXPONENT = /[-−–]?\d+(?![\d.,]*[\p{L}°′″'"]|\d*[.,]\d)/uy;
const OPERATOR = /[·*×⋅∙/]|(?:je|pro|auf)(?!\p{L})/iuy;
const TIMES = /^[·*×⋅∙]$/;
const TIMES_GROUP = /[·*×⋅∙]\s*(?=\()/y;
const SIGN = /[-−–+]/y;
const ROUNDED = /≈\s*/y;

/** Hinter dem Bindewort muss ein Ziel stehen, sonst ist „in“ der Zoll: `5 lbf in → N·m`. */
const WORD = '(?:in|nach|to|als)';
const TARGET = new RegExp(`^\\s*(?:→|->|=|${WORD}\\s+(?=\\S))\\s*`);
const WORD_AND_TARGET = `${WORD}\\s+(?!→|->|=|${WORD}\\s)\\S`;
const WORD_TARGET = new RegExp(`^${WORD_AND_TARGET}`);
const GLUED_WORD = new RegExp(`[\\p{L})]\\d(?=${WORD}\\s)`, 'gu');
const GLUED_NUMBER = new RegExp(`\\p{L}(?=\\d+\\s+(?!${WORD_AND_TARGET})\\p{L})`, 'gu');
/** Direkt hinter einer Zahl ist „in“ der Zoll und kein Bindewort. */
const TARGET_AFTER_NUMBER = /^(?:→|->|=|(?:nach|to|als)\s+(?=\S))/;
/** „5 in cm“ meint fünf Zoll in Zentimetern; in „5 in lbf → N·m“ steht das Ziel erst hinter dem Pfeil. */
const INCHES_IN = new RegExp(
    `^in\\s+(?!${WORD}\\s)(?=[\\p{L}°])(?!.*(?:→|->|=|\\s${WORD}\\s+\\S))`,
    'u',
);

function unknownUnit(symbol: string): CalculatorError {
    const suggestion = suggestUnit(symbol);
    const hint = suggestion === null ? '' : ` Meintest du ${suggestion}?`;
    return new CalculatorError('input', `Unbekannte Einheit: ${shorten(symbol)}.${hint}`);
}

function createReader(source: string): Reader {
    if (source.length > MAX_LENGTH) throw syntaxError('Eingabe zu lang');
    return new Reader(source);
}

function readUnitExponent(reader: Reader, allowsBare: boolean): number {
    const match = reader.match(EXPONENT);
    const text = match?.[1] ?? match?.[2] ?? match?.[3];
    if (text !== undefined) return checkExponent(readExponent(text));
    const bare = allowsBare ? reader.match(BARE_EXPONENT)?.[0] : undefined;
    if (bare === undefined) return 1;
    const exponent = readExponent(bare);
    // 1m80, 2h15 und 1h05 sind keine Potenzen.
    if (exponent > MAX_EXPONENT || bare.startsWith('0')) {
        throw new CalculatorError('incomplete', `Hinter ${shorten(bare)} fehlt die Einheit`);
    }
    return checkExponent(exponent);
}

const ONE_PIECE = { count: rational(1n), power: 1, exponent: 1 } as const;

/** Einheit zu einem Namen aus mehreren Wörtern, wie ihn die Auswahl zeigt */
function readPhrase(reader: Reader, pattern: RegExp): string | null {
    const name = reader.match(pattern)?.[0].toLowerCase().replace(/\s+/g, ' ');
    return name === undefined ? null : (PHRASES.get(name.replace(/ pro /g, ' je ')) ?? null);
}

function readSymbol(reader: Reader, phrases: RegExp): UnitPart[] | null {
    const degrees = reader.match(DEGREES)?.[1]?.charAt(0).toUpperCase();
    const phrase = degrees === undefined ? readPhrase(reader, phrases) : null;
    if (phrase !== null) return [...parseUnit(phrase).parts];
    const isFluidOunce = reader.match(FLUID_OUNCE) !== null;
    const symbol = isFluidOunce
        ? 'floz'
        : (DEGREE_SYMBOLS[degrees ?? ''] ?? reader.match(SYMBOL)?.[0]);
    if (symbol === undefined) return null;
    const units = findUnits(symbol);
    if (units === null) throw unknownUnit(symbol);
    // Hinter Zeichen wie ′ und ″ folgt die nächste Zahl: 5′11″, 6°30′
    const exponent = readUnitExponent(reader, /\p{L}$/u.test(symbol));
    return units.map(([source, power], index) => ({
        ...ONE_PIECE,
        symbol: source.symbol,
        source,
        // Nm² ist wie N·m² gemeint.
        exponent: index === units.length - 1 ? power * exponent : power,
    }));
}

/** Einheit mit Zähler: `100 km`. Eine Potenz gehört zur Einheit, 100 m² sind also 100 · (m²). */
function readCounted(reader: Reader, phrases: RegExp): UnitPart[] {
    const start = reader.position;
    const number = readDecimal(reader);
    if (number === null) return readSymbol(reader, phrases) ?? reader.fail();
    if (number.value.n === 0n) reader.fail();
    reader.skipSpace();
    const count: UnitPart = { ...ONE_PIECE, symbol: '', source: null, count: number.value };
    const symbols = readSymbol(reader, phrases);
    if (symbols === null) {
        rejectSecondNumber(reader, start);
        return [count];
    }
    const [first, second] = symbols;
    if (first === undefined || second !== undefined) return [count, ...symbols];
    const isPlain = number.value.n === 1n && number.value.d === 1n;
    return isPlain
        ? symbols
        : [{ ...first, count: number.value, power: first.exponent, exponent: 1 }];
}

function readFactor(reader: Reader, depth: number, phrases = PHRASE): UnitPart[] {
    if (!reader.take('(')) return readCounted(reader, phrases);
    const inner = readParts(reader, depth + 1);
    reader.skipSpace();
    if (!reader.take(')')) reader.fail();
    const exponent = readUnitExponent(reader, true);
    return inner.map((part) => ({ ...part, exponent: part.exponent * exponent }));
}

/** Einheit, bis etwas folgt, das keine mehr ist: Ende, Zahl oder Zielangabe */
function readParts(reader: Reader, depth = 1): UnitPart[] {
    if (depth > MAX_NESTING_DEPTH) throw syntaxError('Einheit zu tief verschachtelt');
    const parts = readFactor(reader, depth);
    for (;;) {
        const before = reader.position;
        const hasSpace = reader.skipSpace();
        const operator = reader.match(OPERATOR)?.[0];
        reader.skipSpace();
        if (operator === undefined) {
            // Ein Leerzeichen allein multipliziert: `N m`. Eine Zahl beginnt dagegen eine neue Angabe.
            const { rest } = reader;
            const isUnit = hasSpace && /^[\p{L}°(]/u.test(rest) && !WORD_TARGET.test(rest);
            if (!isUnit) {
                reader.position = before;
                return parts;
            }
        }
        const isAbove = operator === undefined || TIMES.test(operator);
        for (const part of readFactor(reader, depth, isAbove ? PHRASE : PHRASE_BELOW)) {
            parts.push(isAbove ? part : { ...part, exponent: -part.exponent });
        }
    }
}

/** Liest eine Einheit wie `km/h`, `kg·m²/s²`, `J/(kg K)` oder `l/100 km`. */
export function parseUnit(source: string): Unit {
    const reader = createReader(source);
    const parts = readParts(reader);
    reader.skipSpace();
    if (!reader.isAtEnd) reader.fail();
    return createUnit(parts);
}

const isAngle = (unit: Unit | null): boolean =>
    unit?.geometry.angle === 1 && isSameDimension(unit.dimension, DIMENSIONLESS);

interface Attached {
    /** `null`, wenn auf die Zahl das Ende oder die Zielangabe folgt */
    readonly unit: Unit | null;
    /** In „5 in cm“ ist „in“ zugleich Zoll und Bindewort; dahinter beginnt das Ziel. */
    readonly isTargetNext: boolean;
}

/** `first` ist die Einheit des ersten Teils; in 6°30' bestimmt sie, was der Strich bedeutet. */
function readAttachedUnit(reader: Reader, start: number, first: Unit | null = null): Attached {
    reader.skipSpace();
    const mark = isAngle(first) ? reader.match(MARK)?.[0] : undefined;
    if (mark !== undefined) {
        return { unit: parseUnit(ARC_MARKS[mark] ?? mark), isTargetNext: false };
    }
    const { rest } = reader;
    if (rest === '' || TARGET_AFTER_NUMBER.test(rest)) return { unit: null, isTargetNext: false };
    if (INCHES_IN.test(rest)) {
        reader.position += 'in'.length;
        return { unit: parseUnit('in'), isTargetNext: true };
    }
    // „25 1/min“ ist die einzige Einheit, die mit einer Zahl beginnt.
    if (!/^1\s*\/(?!\s*[\d.,])/.test(rest)) {
        rejectUnfinishedNumber(reader);
        rejectSecondNumber(reader, start);
    }
    reader.match(TIMES_GROUP);
    return { unit: createUnit(readParts(reader)), isTargetNext: false };
}

/** Sind zwei Teile einer Angabe Vielfache voneinander wie in `1 h 30 min`? */
const canAdd = (part: Unit, unit: Unit): boolean =>
    isSameDimension(part.dimension, unit.dimension) &&
    part.offset === null &&
    unit.offset === null &&
    part.factor.pi === unit.factor.pi &&
    isSameGeometry(part.geometry, unit.geometry) &&
    !areDifferentQuantities(part, unit);

/** `digits` ist die Zahl vor dem Teil samt dem Leerzeichen davor. */
function cannotAdd(part: Unit, unit: Unit, digits: string): CalculatorError {
    // In W/m2K gehört die Ziffer noch zum Meter.
    return /^[23]$/.test(digits)
        ? syntaxError(`Hinter ${shorten(unit.text)}${digits} fehlt ein Malzeichen`)
        : new CalculatorError(
              'domain',
              `${shorten(unit.text)} und ${shorten(part.text)} lassen sich nicht zusammenzählen`,
          );
}

/** Liest `5`, `5 ft` oder `5 ft 11 in`; ≈ und Vorzeichen gelten für die ganze Angabe. */
function readQuantity(reader: Reader): Quantity & Pick<Attached, 'isTargetNext'> {
    const start = reader.position;
    const isRounded = reader.match(ROUNDED) !== null;
    const isNegative = /^[-−–]$/.test(reader.match(SIGN)?.[0] ?? '');
    reader.skipSpace();
    const first = readNumber(reader);
    if (first === null) throw new CalculatorError('input', 'Ungültige Zahl.');
    const numberText = reader.source.slice(start, reader.position);
    const attached = readAttachedUnit(reader, start);
    const { unit } = attached;
    let { isTargetNext } = attached;

    let amount = first.value;
    let hasMore = false;
    while (unit !== null && !isTargetNext) {
        const end = reader.position;
        reader.skipSpace();
        const partStart = reader.position;
        const number = readNumber(reader);
        if (number === null) {
            reader.position = end;
            break;
        }
        const digits = reader.source.slice(end, reader.position);
        const part = readAttachedUnit(reader, partStart, unit);
        if (part.unit === null) throw new CalculatorError('incomplete', 'Einheit unvollständig');
        if (!canAdd(part.unit, unit)) throw cannotAdd(part.unit, unit, digits);
        if (number.value.pi !== 0 || amount.pi !== 0) {
            throw syntaxError('Vielfache von π stehen nur vor einer einzelnen Einheit');
        }
        const summand = multiplyFactors(number.value, divideFactors(part.unit.factor, unit.factor));
        amount = { ratio: add(amount.ratio, summand.ratio), pi: 0 };
        hasMore = true;
        ({ isTargetNext } = part);
    }
    if (isNegative) amount = { ...amount, ratio: negate(amount.ratio) };
    return {
        amount,
        value: evaluateFactor(amount),
        unit,
        // 5 ft 11 in ist auf den Zoll genau; die Stellen des ersten Teils sagen darüber nichts.
        significantDigits: hasMore ? Number.POSITIVE_INFINITY : first.digits,
        lastPlace: hasMore ? null : first.lastPlace,
        numberText: hasMore ? null : numberText,
        mixedText: hasMore ? reader.source.slice(start, reader.position) : null,
        isRounded,
        isTargetNext,
    };
}

/** Liest eine ganze Anfrage so, wie sie dasteht. */
function readRequest(source: string): Request {
    const reader = createReader(source);
    const { isTargetNext, ...quantity } = readQuantity(reader);
    const { rest } = reader;
    const arrow = isTargetNext ? '' : TARGET.exec(rest)?.[0];
    if (arrow !== undefined) return { quantity, target: parseUnit(rest.slice(arrow.length)) };
    if (rest.trim() !== '') reader.fail();
    return { quantity, target: null };
}

const toArcMarks = (text: string): string =>
    text.replace(/['"]/g, (mark) => ARC_MARKS[mark] ?? mark);
const toLengthMarks = (text: string): string => text.replace(/′/g, "'").replace(/″/g, '"');
/** „5 m2in cm²“ meint Quadratmeter und keine 2 Zoll. */
const detachWord = (text: string): string => text.replace(GLUED_WORD, '$& ');
/** „1h30 min“ meint 30 Minuten und keine Potenz der Stunde. */
const detachNumber = (text: string): string => text.replace(GLUED_NUMBER, '$& ');

const isComparable = (a: Unit, b: Unit): boolean => isSameDimension(a.dimension, b.dimension);

/**
 * Liest eine Einheit als Gegenstück zu `other`. Ein Strich ist sonst ein Fuß, neben ° dagegen eine
 * Bogenminute.
 */
export function parseCounterpart(text: string, other: Unit | null): Unit {
    const unit = parseUnit(text);
    if (other === null || isComparable(unit, other)) return unit;
    const { source } = createReader(text);
    const readings = [toArcMarks(source), toLengthMarks(source)].map(parseUnit);
    return readings.find((reading) => isComparable(reading, other)) ?? unit;
}

function tryRequest(source: string): Request | CalculatorError {
    try {
        return readRequest(source);
    } catch (error) {
        if (error instanceof CalculatorError) return error;
        throw error;
    }
}

/**
 * Liest eine ganze Anfrage: `182`, `5 ft 11 in` oder `100 km/h in mph`. Passen Angabe und Ziel nicht
 * zusammen, zählt eine andere Lesart, in der sie es tun: 5′11″ → cm meint Fuß und Zoll, 30' → ° und
 * 6.5 ° → ' Bogenminuten. `selected` ist die Einheit einer Angabe, die selbst keine nennt.
 */
export function parseRequest(source: string, selected: Unit | null = null): Request {
    const isConsistent = (request: Request | CalculatorError): request is Request => {
        if (request instanceof CalculatorError) return false;
        const unit = request.quantity.unit ?? selected;
        return unit === null || request.target === null || isComparable(unit, request.target);
    };
    const { source: text } = createReader(source);
    const first = tryRequest(text);
    if (isConsistent(first)) return first;
    const others = [toArcMarks, toLengthMarks, detachWord, detachNumber].map((reread) =>
        reread(text),
    );
    const result =
        others
            .filter((other) => other !== text)
            .map(tryRequest)
            .find(isConsistent) ?? first;
    if (result instanceof CalculatorError) throw result;
    return result;
}
