import { CalculatorError } from '../errors.ts';

export type BinaryOperator = '+' | '-' | '×' | '÷' | '^' | 'mod' | 'nCr' | 'nPr';
export type PostfixOperator = '!' | '%' | '°' | '²' | '³';

/** Funktionen mit einem Argument */
export const UNARY_FUNCTIONS = [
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
    'exp',
    'floor',
    'ln',
    'log2',
    'round',
    'sec',
    'sin',
    'sinh',
    'tan',
    'tanh',
    '√',
    '∛',
] as const;
export type UnaryFunctionName = (typeof UNARY_FUNCTIONS)[number];
/** `log` nimmt wahlweise eine Basis, `ggT` und `kgV` zwei ganze Zahlen. */
export type FunctionName = UnaryFunctionName | 'ggT' | 'kgV' | 'log';

/** Winkel in Grad, Minuten und Sekunden: 30° 15′ 20″ */
export interface AngleLiteral {
    readonly type: 'angle';
    readonly degrees: string;
    readonly minutes: string;
    readonly seconds: string;
}

export type Token =
    | AngleLiteral
    | { readonly type: 'ans' }
    | { readonly type: 'bar' }
    | { readonly type: 'constant'; readonly name: 'e' | 'π' }
    | { readonly type: 'function'; readonly name: FunctionName }
    | { readonly type: 'number'; readonly text: string }
    | { readonly type: 'operator'; readonly operator: BinaryOperator; readonly isFraction: boolean }
    | { readonly type: 'paren'; readonly value: '(' | ')' }
    | { readonly type: 'postfix'; readonly operator: PostfixOperator }
    | { readonly type: 'separator' }
    | { readonly type: 'variable'; readonly name: string };

const operator = (name: BinaryOperator, isFraction = false): Token => ({
    type: 'operator',
    operator: name,
    isFraction,
});
const named = (name: FunctionName): Token => ({ type: 'function', name });

const SYMBOLS: ReadonlyMap<string, Token> = new Map<string, Token>([
    ['ans', { type: 'ans' }],
    ['π', { type: 'constant', name: 'π' }],
    ['pi', { type: 'constant', name: 'π' }],
    ['e', { type: 'constant', name: 'e' }],
    ['(', { type: 'paren', value: '(' }],
    [')', { type: 'paren', value: ')' }],
    ['|', { type: 'bar' }],
    [';', { type: 'separator' }],
    ['+', operator('+')],
    ['-', operator('-')],
    ['−', operator('-')],
    ['×', operator('×')],
    ['*', operator('×')],
    ['·', operator('×')],
    ['÷', operator('÷')],
    ['/', operator('÷', true)],
    ['^', operator('^')],
    ['mod', operator('mod')],
    ['ncr', operator('nCr')],
    ['npr', operator('nPr')],
    ['!', { type: 'postfix', operator: '!' }],
    ['%', { type: 'postfix', operator: '%' }],
    ['°', { type: 'postfix', operator: '°' }],
    ['²', { type: 'postfix', operator: '²' }],
    ['³', { type: 'postfix', operator: '³' }],
    ...UNARY_FUNCTIONS.map((name): [string, Token] => [name, named(name)]),
    ['log', named('log')],
    ['log10', named('log')],
    ['ggt', named('ggT')],
    ['gcd', named('ggT')],
    ['kgv', named('kgV')],
    ['lcm', named('kgV')],
    ['sqrt', named('√')],
    ['cbrt', named('∛')],
    ['sin⁻¹', named('asin')],
    ['cos⁻¹', named('acos')],
    ['tan⁻¹', named('atan')],
    ['arcsin', named('asin')],
    ['arccos', named('acos')],
    ['arctan', named('atan')],
]);

// Der Exponent verlangt ein großes E: `2e+3` bleibt 2·e + 3, `2E+3` ist 2000.
const NUMBER_PATTERN = /(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:E[+-]?\d+)?/y;
// `log10(` nennt die Basis; `log 10` ist dagegen der Logarithmus von 10.
const SYMBOL_PATTERN =
    /(?:sin|cos|tan)⁻¹|a(?:rc)?(?:sin|cos|tan)h?|(?:sin|cos|tan)h?|log(?:10|2)(?=\s*\()|log|ln|cot|sec|csc|sqrt|cbrt|abs|exp|floor|ceil|round|ggt|kgv|gcd|lcm|ncr|npr|mod|ans|pi|[√∛πe+\-−×·÷*/^%()°²³!|;]/iy;
/** Teile eines Winkels gehören zusammen: 30°15′ ist eine Summe und kein Produkt. */
const ANGLE_PATTERN =
    /(\d+(?:[.,]\d+)?)\s*°(?:\s*(\d+(?:[.,]\d+)?)\s*[′'’](?!['’′]))?(?:\s*(\d+(?:[.,]\d+)?)\s*(?:[″"”]|['’′]{2}))?/y;
/** Einzelne Buchstaben sind Variablen; `e` ist die Eulersche Zahl. */
const VARIABLE_PATTERN = /[a-z]/iy;
const WHITESPACE_PATTERN = /\s+/y;

function matchAt(pattern: RegExp, source: string, index: number): string | null {
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0] ?? null;
}

function readToken(source: string, index: number): readonly [Token, length: number] {
    ANGLE_PATTERN.lastIndex = index;
    const angle = ANGLE_PATTERN.exec(source);
    if (angle !== null) {
        const [text, degrees = '0', minutes = '0', seconds = '0'] = angle;
        return [{ type: 'angle', degrees, minutes, seconds }, text.length];
    }
    const number = matchAt(NUMBER_PATTERN, source, index);
    if (number !== null) return [{ type: 'number', text: number }, number.length];

    const symbol = matchAt(SYMBOL_PATTERN, source, index);
    const token = symbol === null ? undefined : SYMBOLS.get(symbol.toLowerCase());
    if (symbol !== null && token !== undefined) return [token, symbol.length];

    const name = matchAt(VARIABLE_PATTERN, source, index);
    if (name !== null) return [{ type: 'variable', name: name.toLowerCase() }, name.length];
    const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
    throw new CalculatorError('syntax', `Ungültiges Zeichen: ${character}`);
}

export function tokenize(source: string): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    while (index < source.length) {
        const whitespace = matchAt(WHITESPACE_PATTERN, source, index);
        if (whitespace !== null) {
            index += whitespace.length;
            continue;
        }
        const [token, length] = readToken(source, index);
        tokens.push(token);
        index += length;
    }
    return tokens;
}
