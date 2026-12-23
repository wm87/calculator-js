import { CalculatorError } from '../errors.ts';

export type BinaryOperator = '+' | '-' | '×' | '÷' | '^' | 'mod';
export type PostfixOperator = '!' | '%' | '²' | '³';
export type FunctionName =
    | 'acos'
    | 'asin'
    | 'atan'
    | 'cos'
    | 'cosh'
    | 'ln'
    | 'log'
    | 'sin'
    | 'sinh'
    | 'tan'
    | 'tanh'
    | '√';

export type Token =
    | { readonly type: 'ans' }
    | { readonly type: 'constant'; readonly value: number }
    | { readonly type: 'function'; readonly name: FunctionName }
    | { readonly type: 'number'; readonly value: number }
    | { readonly type: 'operator'; readonly operator: BinaryOperator }
    | { readonly type: 'paren'; readonly value: '(' | ')' }
    | { readonly type: 'postfix'; readonly operator: PostfixOperator };

const SYMBOLS: ReadonlyMap<string, Token> = new Map<string, Token>([
    ['ans', { type: 'ans' }],
    ['π', { type: 'constant', value: Math.PI }],
    ['e', { type: 'constant', value: Math.E }],
    ['(', { type: 'paren', value: '(' }],
    [')', { type: 'paren', value: ')' }],
    ['+', { type: 'operator', operator: '+' }],
    ['-', { type: 'operator', operator: '-' }],
    ['−', { type: 'operator', operator: '-' }],
    ['×', { type: 'operator', operator: '×' }],
    ['*', { type: 'operator', operator: '×' }],
    ['·', { type: 'operator', operator: '×' }],
    ['÷', { type: 'operator', operator: '÷' }],
    ['/', { type: 'operator', operator: '÷' }],
    ['^', { type: 'operator', operator: '^' }],
    ['mod', { type: 'operator', operator: 'mod' }],
    ['!', { type: 'postfix', operator: '!' }],
    ['%', { type: 'postfix', operator: '%' }],
    ['²', { type: 'postfix', operator: '²' }],
    ['³', { type: 'postfix', operator: '³' }],
    ['sin⁻¹', { type: 'function', name: 'asin' }],
    ['cos⁻¹', { type: 'function', name: 'acos' }],
    ['tan⁻¹', { type: 'function', name: 'atan' }],
    ...(
        [
            'asin',
            'acos',
            'atan',
            'sinh',
            'cosh',
            'tanh',
            'sin',
            'cos',
            'tan',
            'log',
            'ln',
            '√',
        ] as const
    ).map((name): [string, Token] => [name, { type: 'function', name }]),
]);

// Der Exponent verlangt ein großes E: `2e+3` bleibt 2·e + 3, `2E+3` ist 2000.
const NUMBER_PATTERN = /(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:E[+-]?\d+)?/y;
const SYMBOL_PATTERN =
    /sin⁻¹|cos⁻¹|tan⁻¹|asin|acos|atan|sinh|cosh|tanh|sin|cos|tan|log|ln|mod|ans|[√πe+\-−×·÷*/^%()²³!]/iy;
const WHITESPACE_PATTERN = /\s+/y;

function matchAt(pattern: RegExp, source: string, index: number): string | null {
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0] ?? null;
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

        const number = matchAt(NUMBER_PATTERN, source, index);
        if (number !== null) {
            const value = Number(number.replace(',', '.'));
            if (!Number.isFinite(value)) {
                throw new CalculatorError('overflow', 'Zahl außerhalb des Wertebereichs');
            }
            tokens.push({ type: 'number', value });
            index += number.length;
            continue;
        }

        const symbol = matchAt(SYMBOL_PATTERN, source, index);
        const token = symbol === null ? undefined : SYMBOLS.get(symbol.toLowerCase());
        if (symbol === null || token === undefined) {
            const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
            throw new CalculatorError('syntax', `Ungültiges Zeichen: ${character}`);
        }
        tokens.push(token);
        index += symbol.length;
    }

    return tokens;
}
