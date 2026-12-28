import { CalculatorError, shorten } from '../errors.ts';
import type { Rational } from '../exact/rational.ts';
import { baseNameOf, INPUT_BASES, type InputBase } from './bases.ts';
import { parseDigits } from './positional.ts';

/** Rangfolge wie in C, von schwach nach stark; `^` ist deshalb XOR und `**` die Potenz. */
export const OPERATORS = {
    OR: { level: 1, symbol: 'OR' },
    NOR: { level: 1, symbol: 'NOR' },
    XOR: { level: 2, symbol: 'XOR' },
    XNOR: { level: 2, symbol: 'XNOR' },
    AND: { level: 3, symbol: 'AND' },
    NAND: { level: 3, symbol: 'NAND' },
    SHL: { level: 4, symbol: '<<' },
    SHR: { level: 4, symbol: '>>' },
    LSR: { level: 4, symbol: '>>>' },
    ADD: { level: 5, symbol: '+' },
    SUB: { level: 5, symbol: '−' },
    MUL: { level: 6, symbol: '×' },
    DIV: { level: 6, symbol: '÷' },
    IDIV: { level: 6, symbol: 'DIV' },
    MOD: { level: 6, symbol: 'MOD' },
} as const;
export type Operator = keyof typeof OPERATORS;

/** Neben den Tasten auch die Zeichen, die beim Einfügen aus Texten und Skripten mitkommen */
const OPERATOR_SPELLINGS: Readonly<Record<string, Operator>> = {
    '|': 'OR',
    '∨': 'OR',
    '^': 'XOR',
    '⊕': 'XOR',
    '&': 'AND',
    '∧': 'AND',
    '<<': 'SHL',
    '>>': 'SHR',
    '>>>': 'LSR',
    '+': 'ADD',
    '-': 'SUB',
    '−': 'SUB',
    '–': 'SUB',
    '*': 'MUL',
    '×': 'MUL',
    '·': 'MUL',
    '⋅': 'MUL',
    '∙': 'MUL',
    '/': 'DIV',
    '÷': 'DIV',
    '%': 'MOD',
    OR: 'OR',
    NOR: 'NOR',
    XOR: 'XOR',
    XNOR: 'XNOR',
    AND: 'AND',
    NAND: 'NAND',
    SHL: 'SHL',
    SHR: 'SHR',
    DIV: 'IDIV',
    MOD: 'MOD',
};

/** Funktionen und die Zahl ihrer Argumente */
export const FUNCTIONS = {
    ABS: 1,
    BSWAP: 1,
    CLZ: 1,
    CTZ: 1,
    GCD: 2,
    GRAY: 1,
    LCM: 2,
    MAX: 2,
    MIN: 2,
    POPCNT: 1,
    REV: 1,
    ROL: 2,
    ROR: 2,
    SQRT: 1,
    UNGRAY: 1,
} as const;
export type FunctionName = keyof typeof FUNCTIONS;

export interface Literal {
    readonly value: Rational;
    readonly radix: number;
    /** Eingabe wie `0b10`, die in HEX trotz ihres Präfixes nur aus Ziffern besteht */
    readonly misleading: string | null;
}

type Mark = '(' | ')' | '**' | ',' | 'ANS' | '~';

export type Token =
    | { readonly type: 'function'; readonly name: FunctionName }
    | (Literal & { readonly type: 'number' })
    | { readonly type: 'operator'; readonly operator: Operator }
    /** Hochgestellte Ziffern bilden zusammen einen Exponenten. */
    | { readonly type: 'superscript'; readonly text: string; readonly value: bigint }
    | { readonly type: 'symbol'; readonly symbol: Mark }
    | Unfinished;

/** Angefangenes am Ende der Eingabe, etwa `0x`, `.` oder `AN`; beim Tippen noch kein Fehler */
interface Unfinished {
    readonly type: 'unfinished';
    readonly error: CalculatorError;
    /** Woraus es sich noch ergänzen lässt: `AN` zu ANS und zu AND, `0x` nur zu einer Zahl */
    readonly canBeOperand: boolean;
    readonly canFollowOperand: boolean;
}

interface Lexeme {
    readonly token: Token;
    readonly length: number;
}

/** Größte Stellenzahl im Zweiersystem hinter der ersten; mehr bremst Eingabe und Anzeige. */
export const MAX_EXACT_BITS = 20_000;
export const tooLarge = (): CalculatorError => new CalculatorError('overflow', 'Ergebnis zu groß');
const PREFIXES: Readonly<Record<string, number>> = { '0x': 16, '0b': 2, '0o': 8, '0d': 10 };

const SPACE_PATTERN = /\s+/y;
const WORD_PATTERN = /[a-z]+/iy;
const NUMBER_LIKE_PATTERN = /[0-9a-z.]+/iy;
const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const SUPERSCRIPT_PATTERN = new RegExp(`⁻?[${SUPERSCRIPT_DIGITS}]+`, 'y');
const SYMBOL_PATTERN = />>>|<<|>>|\*\*|[|∨^⊕&∧+\-−–*×·⋅∙/÷%~¬(),;√]/y;

/** Gewöhnliche, geschützte und schmale Leerzeichen */
const SPACES = ' \\u00a0\\u2009\\u202f';

/**
 * Ziffernfolge zur Basis mit höchstens einem Punkt. `_` und `'` trennen Gruppen beliebig wie in
 * Programmiersprachen, Leerzeichen ebenso bei Bits und Bytes. Im Dezimalsystem trennen Leerzeichen
 * nur Tausender, auch neben `_` und `'`: In `2 1/2` und `5 3` fehlt ein Rechenzeichen.
 */
function digitPattern(radix: number): RegExp {
    const digit = radix === 16 ? '[0-9a-f]' : `[0-${radix - 1}]`;
    const isDecimal = radix === 10;
    const digits = `${digit}+(?:[${isDecimal ? '' : SPACES}_']${digit}+)*`;
    const thousands = `\\d{1,3}(?:[${SPACES}_']\\d{3})+(?![\\d_'])`;
    const whole = isDecimal ? `(?:${thousands}|${digits})` : digits;
    return new RegExp(`(?:${whole}(?:\\.${digit}*)?|\\.${digit}+)(?![0-9a-z.])`, 'iy');
}
const DIGIT_PATTERNS: ReadonlyMap<number, RegExp> = new Map(
    [2, 8, 10, 16].map((radix) => [radix, digitPattern(radix)]),
);

function matchAt(pattern: RegExp | undefined, source: string, index: number): string | null {
    if (pattern === undefined) return null;
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0] ?? null;
}

export const syntaxError = (message: string): CalculatorError =>
    new CalculatorError('syntax', message);
export const incomplete = (): CalculatorError =>
    new CalculatorError('incomplete', 'Ausdruck unvollständig');

/** Basis eines Präfixes. In HEX ist `0b1` mehrdeutig und gilt als Zahl B1 mit führender Null. */
function prefixAt(source: string, index: number, base: InputBase): number | null {
    const radix = PREFIXES[source.slice(index, index + 2).toLowerCase()];
    const isDigits = base === 'HEX' && (radix === 2 || radix === 10);
    return radix === undefined || isDigits ? null : radix;
}

const OPERATOR_WORDS = Object.keys(OPERATOR_SPELLINGS).filter((word) => /^[A-Z]/.test(word));
const OPERAND_WORDS = [...Object.keys(FUNCTIONS), 'ANS', 'NOT'];
/** Am Ende der Eingabe der Anfang von `>>`, `<<`, `2⁻¹` oder `1_000` */
const OPENING_PATTERN = /(?:[<>⁻]|[\da-f][_'])$/i;
/** Dezimalzahl, deren letzte Dreiergruppe noch nicht voll ist */
const OPEN_THOUSANDS = `\\d{1,3}(?:[${SPACES}_']\\d{3})*[${SPACES}]\\d{1,2}$`;
const OPEN_PREFIXED = new RegExp(`(?:^|[^\\da-z.])0d${OPEN_THOUSANDS}`, 'i');
/**
 * Zahlen am Ende der Eingabe, vor denen nur vorläufig ein Rechenzeichen fehlt: `1 0` wird vielleicht
 * zu 1 000 und in HEX `(5) A` zu (5) AND.
 */
const OPEN_ENDINGS: Readonly<Record<InputBase, RegExp>> = {
    DEC: new RegExp(`(?:^|[^\\d._'\\s])\\s*${OPEN_THOUSANDS}`),
    HEX: /[^\da-z.][ad]$/i,
    OCT: OPEN_PREFIXED,
    BIN: OPEN_PREFIXED,
};

/** Ob ein Rechenzeichen, das vor der letzten Zahl fehlt, noch entbehrlich werden kann */
export const canContinue = (source: string, base: InputBase): boolean =>
    OPEN_ENDINGS[base].test(source);

/** Benennt, was sich nicht lesen lässt. */
function describeUnknown(source: string, index: number, base: InputBase): CalculatorError {
    const text = matchAt(NUMBER_LIKE_PATTERN, source, index);
    if (text === null) {
        const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
        return syntaxError(`Ungültiges Zeichen: ${character}`);
    }
    const prefix = prefixAt(source, index, base);
    if ((prefix === null ? text : text.slice(2)) === '.') {
        return syntaxError('Ziffern fehlen nach dem Punkt');
    }
    const quoted = shorten(text);
    if (prefix !== null) {
        const message = `Ungültige Ziffern für ${baseNameOf(prefix)}: ${quoted}.`;
        return new CalculatorError('input', message);
    }
    const isHex = /^[\da-f]+$/i.test(text);
    if (isHex || /^\d/.test(text)) {
        const hint = base !== 'HEX' && isHex && quoted === text ? ` Meintest du 0x${text}?` : '';
        const message = `Ungültige Ziffern für ${base}: ${quoted}.${hint}`;
        return new CalculatorError('input', message);
    }
    if (Object.hasOwn(FUNCTIONS, text.toUpperCase())) {
        return syntaxError(`Klammer fehlt nach ${text}`);
    }
    return syntaxError(`Unbekannter Name: ${quoted}`);
}

/** Erkennt am Ende der Eingabe den Anfang von etwas Gültigem. */
function readUnfinished(source: string, index: number, base: InputBase): Unfinished | null {
    const type = 'unfinished';
    const text = matchAt(NUMBER_LIKE_PATTERN, source, index);
    if (text === null) {
        const isOpening = index === source.length - 1 && OPENING_PATTERN.test(source);
        if (!isOpening) return null;
        return { type, error: incomplete(), canBeOperand: false, canFollowOperand: true };
    }
    if (source.slice(index + text.length).trim() !== '') return null;
    const digits = prefixAt(source, index, base) === null ? text : text.slice(2);
    if (digits === '' || digits === '.') {
        return { type, error: incomplete(), canBeOperand: true, canFollowOperand: false };
    }
    const isStartOf = (word: string): boolean => word.startsWith(text.toUpperCase());
    const canBeOperand = OPERAND_WORDS.some(isStartOf);
    const canFollowOperand = OPERATOR_WORDS.some(isStartOf) || canContinue(source, base);
    if (!canBeOperand && !canFollowOperand) return null;
    // `A` ist auch der Anfang von AND; der Hinweis auf 0xA hilft trotzdem mehr.
    const { message } = /^[\da-f]+$/i.test(text)
        ? describeUnknown(source, index, base)
        : incomplete();
    const error = new CalculatorError('incomplete', message);
    return { type, error, canBeOperand, canFollowOperand };
}

function readWord(source: string, index: number): Lexeme | null {
    const word = matchAt(WORD_PATTERN, source, index)?.toUpperCase();
    if (word === undefined) return null;
    const { length } = word;
    const operator = OPERATOR_SPELLINGS[word];
    if (operator !== undefined) return { token: { type: 'operator', operator }, length };
    if (word === 'NOT') return { token: { type: 'symbol', symbol: '~' }, length };
    if (word === 'ANS') return { token: { type: 'symbol', symbol: 'ANS' }, length };
    const isCall =
        Object.hasOwn(FUNCTIONS, word) && /^\s*\(/.test(source.slice(index + word.length));
    return isCall ? { token: { type: 'function', name: word as FunctionName }, length } : null;
}

function readNumber(source: string, index: number, base: InputBase): Lexeme | null {
    const prefix = prefixAt(source, index, base);
    const radix = prefix ?? INPUT_BASES[base].radix;
    const start = prefix === null ? index : index + 2;
    const text = matchAt(DIGIT_PATTERNS.get(radix), source, start);
    if (text === null) return null;
    const digits = text.replace(/[^0-9a-z.]/gi, '');
    // Beide Teile zählen einzeln, sonst ließe sich manches eigene Ergebnis nicht wieder einlesen.
    const longest = Math.max(...digits.split('.').map(({ length }) => length));
    if ((longest - 1) * Math.log2(radix) > MAX_EXACT_BITS) {
        throw new CalculatorError('overflow', 'Zahl zu lang');
    }
    // Eine Bytefolge wie `0B 10` meint niemand binär, und `0x0b1` ist ausdrücklich hexadezimal.
    const isMisleading =
        base === 'HEX' && prefix === null && /^0(?:b[01_']+|d[\d_']+)$/i.test(text);
    return {
        token: {
            type: 'number',
            value: parseDigits(digits, radix),
            radix,
            misleading: isMisleading ? text : null,
        },
        length: start - index + text.length,
    };
}

function readSuperscript(source: string, index: number): Lexeme | null {
    const text = matchAt(SUPERSCRIPT_PATTERN, source, index);
    if (text === null) return null;
    const digits = text
        .replace('⁻', '-')
        .replace(/[^-]/g, (digit) => String(SUPERSCRIPT_DIGITS.indexOf(digit)));
    return { token: { type: 'superscript', text, value: BigInt(digits) }, length: text.length };
}

const SYMBOL_SPELLINGS: Readonly<Record<string, Mark>> = { ';': ',', '¬': '~' };

function readSymbol(source: string, index: number): Lexeme | null {
    const text = matchAt(SYMBOL_PATTERN, source, index);
    if (text === null) return null;
    const { length } = text;
    const operator = OPERATOR_SPELLINGS[text];
    if (operator !== undefined) return { token: { type: 'operator', operator }, length };
    if (text === '√') return { token: { type: 'function', name: 'SQRT' }, length };
    const symbol = SYMBOL_SPELLINGS[text] ?? (text as Mark);
    return { token: { type: 'symbol', symbol }, length };
}

/** Zerlegt eine Eingabe; Ziffern ohne Präfix gelten zur Basis `base`. */
export function tokenize(source: string, base: InputBase): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    while (index < source.length) {
        const space = matchAt(SPACE_PATTERN, source, index);
        if (space !== null) {
            index += space.length;
            continue;
        }
        const lexeme =
            readWord(source, index) ??
            readNumber(source, index, base) ??
            readSuperscript(source, index) ??
            readSymbol(source, index);
        if (lexeme === null) {
            const unfinished = readUnfinished(source, index, base);
            if (unfinished === null) throw describeUnknown(source, index, base);
            return [...tokens, unfinished];
        }
        tokens.push(lexeme.token);
        index += lexeme.length;
    }
    return tokens;
}
