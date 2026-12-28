import { CalculatorError, shorten, syntaxError } from '../errors.ts';
import { rejectPeriod } from '../exact/decimal.ts';

export type BinaryOperator = '+' | '-' | '×' | '÷' | '^' | 'mod' | 'nCr' | 'nPr';
export type PostfixOperator = '!' | '%' | '°';

/** Funktionen mit einem Argument */
const UNARY_FUNCTIONS = [
    'C',
    'Ci',
    'Ei',
    'S',
    'Si',
    'abs',
    'acos',
    'acosh',
    'asin',
    'asinh',
    'atan',
    'atanh',
    'ceil',
    'cos',
    'cosh',
    'cot',
    'csc',
    'erf',
    'erfi',
    'exp',
    'floor',
    'ln',
    'round',
    'sec',
    'sign',
    'sin',
    'sinh',
    'tan',
    'tanh',
    '√',
    '∛',
] as const;
export type UnaryFunctionName = (typeof UNARY_FUNCTIONS)[number];
/**
 * `log` nimmt wahlweise eine Basis, `ggT` und `kgV` zwei ganze Zahlen, `max` und `min` zwei oder
 * mehr Werte.
 */
export type FunctionName = UnaryFunctionName | 'ggT' | 'kgV' | 'log' | 'max' | 'min';

/**
 * Was einzelne Buchstaben bedeuten: In Rechnungen sind sie Variablen. Ein Funktionsterm kennt nur x;
 * dort stehen S( und C( für die Fresnel-Integrale.
 */
export type Vocabulary = 'function' | 'variables';

/** Winkel in Grad, Minuten und Sekunden: 30° 15′ 20″ */
export interface AngleLiteral {
    readonly type: 'angle';
    readonly degrees: string;
    readonly minutes: string;
    readonly seconds: string;
}

/** Ein Wort der Eingabe; Zahlen stehen darin immer mit Dezimalpunkt. */
type Lexeme =
    | AngleLiteral
    | { readonly type: 'ans' }
    | { readonly type: 'bar' }
    | { readonly type: 'constant'; readonly name: 'e' | 'π' }
    /** `base` ist die Basis im Namen, wie bei log2, log₃ und lg. */
    | { readonly type: 'function'; readonly name: FunctionName; readonly base: string | null }
    | { readonly type: 'number'; readonly text: string; readonly hasComma: boolean }
    | { readonly type: 'operator'; readonly operator: BinaryOperator; readonly isFraction: boolean }
    | { readonly type: 'paren'; readonly value: '(' | ')' }
    | { readonly type: 'postfix'; readonly operator: PostfixOperator }
    | { readonly type: 'separator'; readonly isComma: boolean; readonly isBetweenDigits: boolean }
    | { readonly type: 'superscript'; readonly digits: string; readonly isNegative: boolean }
    | { readonly type: 'variable'; readonly name: string };

/** Zeichen von `start` bis vor `end` */
export interface Span {
    readonly start: number;
    readonly end: number;
}
export type Token = Lexeme & Span;

const operator = (name: BinaryOperator, isFraction = false): Lexeme => ({
    type: 'operator',
    operator: name,
    isFraction,
});

const SYMBOLS: ReadonlyMap<string, Lexeme> = new Map<string, Lexeme>([
    ['ans', { type: 'ans' }],
    ['π', { type: 'constant', name: 'π' }],
    ['pi', { type: 'constant', name: 'π' }],
    ['e', { type: 'constant', name: 'e' }],
    ['(', { type: 'paren', value: '(' }],
    [')', { type: 'paren', value: ')' }],
    ['|', { type: 'bar' }],
    ['+', operator('+')],
    ['-', operator('-')],
    ['−', operator('-')],
    ['–', operator('-')],
    ['×', operator('×')],
    ['*', operator('×')],
    ['·', operator('×')],
    ['⋅', operator('×')],
    ['∙', operator('×')],
    ['÷', operator('÷')],
    ['/', operator('÷', true)],
    ['^', operator('^')],
    ['mod', operator('mod')],
    ['ncr', operator('nCr')],
    ['npr', operator('nPr')],
    ['!', { type: 'postfix', operator: '!' }],
    ['%', { type: 'postfix', operator: '%' }],
    ['°', { type: 'postfix', operator: '°' }],
]);

const FUNCTIONS: ReadonlyMap<string, FunctionName> = new Map<string, FunctionName>([
    ...UNARY_FUNCTIONS.map((name): [string, FunctionName] => [name, name]),
    ['cbrt', '∛'],
    ['gcd', 'ggT'],
    ['ggt', 'ggT'],
    ['kgv', 'kgV'],
    ['lcm', 'kgV'],
    ['max', 'max'],
    ['min', 'min'],
    ['sgn', 'sign'],
    ['sqrt', '√'],
]);

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const SUBSCRIPTS = '₀₁₂₃₄₅₆₇₈₉';
/** Nur diese Basen stehen als gewöhnliche Ziffern im Namen: log2(x), log10(x) */
const NAMED_BASES: ReadonlySet<string> = new Set(['2', '10']);
/** Auswertung, Formelsatz und Rechenweg steigen je Zeichen höchstens eine Ebene tiefer. */
const MAX_TOKENS = 1000;
/** Eine Zahl ist ein einziges Zeichen; mit Hunderttausenden Ziffern zu rechnen dauerte Sekunden. */
const MAX_LENGTH = 10_000;
const WORD_PATTERN = /\p{L}[\p{L}\d]*/gu;

/** In einem Funktionsterm steht ein Name, der dort nichts bedeutet. */
class UnknownName extends CalculatorError {
    constructor(name: string) {
        super('syntax', `Unbekannter Name „${shorten(name)}“. Die Variable heißt x.`);
    }
}
export const tooLong = (): CalculatorError => syntaxError('Ausdruck zu lang');

/** Am Ende der Eingabe fehlt vielleicht nur der Rest; das ist beim Tippen noch kein Fehler. */
const errorBefore = (rest: string, message: string): CalculatorError =>
    new CalculatorError(rest === '' ? 'incomplete' : 'syntax', message);

const toDigits = (script: string, digits: string): string =>
    Array.from(script, (digit) => digits.indexOf(digit)).join('');
const withPoint = (digits: string): string => digits.replace(',', '.');

/** Zusammenhängendes Wort, in dem ein Zeichen steht */
export function wordAt(source: string, index: number): string {
    for (const { 0: word, index: start } of source.matchAll(WORD_PATTERN)) {
        if (index < start + word.length) return word;
    }
    return source.slice(index);
}

function readAngle([, degrees = '0', minutes = '0', seconds = '0']: RegExpExecArray): Lexeme {
    const [d, m, s] = [degrees, minutes, seconds].map(withPoint);
    return { type: 'angle', degrees: d ?? '0', minutes: m ?? '0', seconds: s ?? '0' };
}

function readNumber([text]: RegExpExecArray): Lexeme {
    const hasComma = text.includes(',');
    return { type: 'number', text: withPoint(text).replace(/[−–]/, '-'), hasComma };
}

function readSeparator({ 0: symbol, input, index }: RegExpExecArray): Lexeme {
    const isBetweenDigits = /\d,\d/.test(input.slice(Math.max(0, index - 1), index + 2));
    return { type: 'separator', isComma: symbol === ',', isBetweenDigits };
}

function readLogarithm(match: RegExpExecArray): Lexeme {
    const { 0: text, 1: name = '', 2: written, 3: plain, 4: subscript, input, index } = match;
    const base = written ?? plain ?? (subscript && toDigits(subscript, SUBSCRIPTS)) ?? null;
    const isDecimal = name.toLowerCase() === 'lg';
    const isKnown = isDecimal
        ? base === null || base === '10'
        : plain === undefined || NAMED_BASES.has(plain);
    if (!isKnown) {
        // Als Produkt gelesen, wäre log3(9) stillschweigend log(3)·9.
        const hint = 'Eine andere Basis steht hinter dem Semikolon: log(9; 3)';
        throw errorBefore(input.slice(index + text.length), hint);
    }
    if (isDecimal) return { type: 'function', name: 'log', base: '10' };
    return { type: 'function', name: 'log', base: base === null ? null : withPoint(base) };
}

/** Vereinheitlicht Schreibweisen: arcsin und arksin sind asin, arsinh ist asinh. */
function readFunction([text]: RegExpExecArray): Lexeme | null {
    const name = FUNCTIONS.get(text.toLowerCase().replace(/^ar[ck]?(?=sin|cos|tan)/, 'a'));
    return name === undefined ? null : { type: 'function', name, base: null };
}

function readIntegralFunction([text]: RegExpExecArray): Lexeme | null {
    const name = FUNCTIONS.get(text);
    return name === undefined ? null : { type: 'function', name, base: null };
}

function rejectExponent(match: RegExpExecArray, vocabulary: Vocabulary): never {
    const rest = match.input.slice(match.index + 1);
    if (vocabulary === 'function' && /^\p{L}/u.test(rest)) {
        throw new UnknownName(wordAt(match.input, match.index));
    }
    throw errorBefore(
        rest.replace(/^\s*[+\-−–]?\s*/, ''),
        'Exponent fehlt, etwa 2E3; die Eulersche Zahl ist das kleine e',
    );
}

function readLetter(match: RegExpExecArray, vocabulary: Vocabulary): Lexeme | null {
    const name = match[0].toLowerCase();
    if (vocabulary === 'function' && name !== 'x') {
        throw new UnknownName(wordAt(match.input, match.index));
    }
    return /[a-z]/.test(name) ? { type: 'variable', name } : null;
}

type Rule = readonly [
    pattern: RegExp,
    read: (match: RegExpExecArray, vocabulary: Vocabulary) => Lexeme | null,
];

/** Die erste passende Regel gilt; längere Namen stehen deshalb vor kürzeren. */
const RULES: readonly Rule[] = [
    // Teile eines Winkels gehören zusammen: 30°15′ ist eine Summe und kein Produkt.
    [
        /(\d+(?:[.,]\d+)?)\s*°(?:\s*(\d+(?:[.,]\d+)?)\s*[′'’](?!['’′]))?(?:\s*(\d+(?:[.,]\d+)?)\s*(?:[″"”]|['’′]{2}))?/y,
        readAngle,
    ],
    [/(\d+)\.\((\d+)\)/y, ([, whole = '', period = '']) => rejectPeriod(whole, period)],
    // Ein Komma gehört nur zwischen zwei Ziffern zur Zahl; log(π,2) hieße sonst log(π·0,2). Der
    // Exponent verlangt ein großes E: `2e+3` bleibt 2·e + 3, `2E+3` ist 2000.
    [/(?:\d+(?:\.\d*|,\d+)?|\.\d+)(?:E[+\-−–]?\d+)?/y, readNumber],
    // Hochgestellte Ziffern bilden zusammen einen Exponenten: 10²³
    [
        /([⁺⁻]?)([⁰¹²³⁴-⁹]+)/y,
        ([, sign, digits = '']) => ({
            type: 'superscript',
            digits: toDigits(digits, SUPERSCRIPTS),
            isNegative: sign === '⁻',
        }),
    ],
    [/[,;]/y, readSeparator],
    // Sonst zerfielen diese Namen in ein Produkt aus Kotangens und Variablen.
    [
        /a(?:r[ck]?)?(?:cot|sec|csc)h?|(?:cot|sec|csc)h/iy,
        ([text]) => {
            throw syntaxError(`${text} wird nicht unterstützt`);
        },
    ],
    // log_3(9) ist die Schreibweise der eigenen Textausgabe.
    [/(log|lg)(?:_(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)|([₀-₉]+))?/iy, readLogarithm],
    [
        /(?:a(?:r[ck]?)?)?(?:sin|cos|tan)h?|cot|sec|csc|sqrt|cbrt|abs|exp|erfi?|floor|ceil|round|sign|sgn|min|max|ggt|gcd|kgv|lcm|ln|[√∛]/iy,
        readFunction,
    ],
    // Nur in dieser Schreibung; als Variablen sind S und C häufiger.
    [/[CES]i/y, readIntegralFunction],
    [
        /[CS](?=\()/y,
        (match, vocabulary) => (vocabulary === 'function' ? readIntegralFunction(match) : null),
    ],
    [/E/y, rejectExponent],
    [
        /mod|n[cp]r|ans|pi|[πe()|+\-−–×*·⋅∙÷/^!%°]/iy,
        ([text]) => SYMBOLS.get(text.toLowerCase()) ?? null,
    ],
    [/\p{L}/uy, readLetter],
];

function readToken(source: string, start: number, vocabulary: Vocabulary): Token {
    for (const [pattern, read] of RULES) {
        pattern.lastIndex = start;
        const match = pattern.exec(source);
        const lexeme = match === null ? null : read(match, vocabulary);
        if (match !== null && lexeme !== null) {
            return { ...lexeme, start, end: start + match[0].length };
        }
    }
    const character = String.fromCodePoint(source.codePointAt(start) ?? 0);
    throw syntaxError(`Ungültiges Zeichen: ${character}`);
}

const skipSpace = (source: string, index: number): number => {
    const rest = source.slice(index);
    return index + rest.length - rest.trimStart().length;
};

export function tokenize(source: string, vocabulary: Vocabulary): Token[] {
    if (source.length > MAX_LENGTH) throw tooLong();
    const tokens: Token[] = [];
    let index = skipSpace(source, 0);
    while (index < source.length) {
        if (tokens.length === MAX_TOKENS) throw tooLong();
        const token = readToken(source, index, vocabulary);
        tokens.push(token);
        index = skipSpace(source, token.end);
    }
    return tokens;
}

/** Bei log_3 und log₃ ist der Index die Basis, sonst gehört er zu einem Namen wie E_kin. */
const hasIndex = (word: string): boolean =>
    /[_₀-₉]/.test(word) && !/(?:log|lg)(?:_\d+|[₀-₉]+)$/i.test(word);

/**
 * Ob sich eine Funktion so nennen lässt: ein Buchstabe außer x, ein Name mit Index oder ein Wort,
 * das hier noch nichts bedeutet. In `sin(x) = 1` steht dagegen eine Gleichung.
 */
export function isFreeName(word: string): boolean {
    if (/^(?!x$)\p{L}\d*$/iu.test(word) || hasIndex(word)) return true;
    try {
        tokenize(word, 'function');
        return false;
    } catch (error) {
        if (error instanceof CalculatorError) return error instanceof UnknownName;
        throw error;
    }
}

/** Alle lesbaren Teile einer Eingabe, auch aus einem Modus mit eigener Sprache wie `0xFF & Ans` */
export function findTokens(source: string): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    while (index < source.length) {
        try {
            const token = readToken(source, index, 'variables');
            tokens.push(token);
            index = token.end;
        } catch (error) {
            if (!(error instanceof CalculatorError)) throw error;
            index += 1;
        }
    }
    return tokens;
}
