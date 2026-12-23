import { CalculatorError } from '../errors.ts';
import type { Entry } from './field.ts';
import { parseRational } from '../exact/rational.ts';

export const MATRIX_NAMES = ['A', 'B', 'C', 'D'] as const;
export type MatrixName = (typeof MATRIX_NAMES)[number];

export type FunctionName =
    | 'condition'
    | 'determinant'
    | 'eigen'
    | 'kernel'
    | 'lu'
    | 'norm'
    | 'qr'
    | 'rank'
    | 'root'
    | 'rref'
    | 'solve'
    | 'trace';

export type BinaryOperator = '+' | '-' | '·' | '÷';

export type Node =
    | { readonly type: 'ans' }
    | {
          readonly type: 'binary';
          readonly operator: BinaryOperator;
          readonly left: Node;
          readonly right: Node;
      }
    | { readonly type: 'call'; readonly name: FunctionName; readonly args: readonly Node[] }
    | { readonly type: 'identity' }
    | { readonly type: 'matrix'; readonly name: MatrixName }
    | { readonly type: 'negate'; readonly operand: Node }
    | { readonly type: 'number'; readonly value: Entry; readonly text: string }
    | { readonly type: 'power'; readonly base: Node; readonly exponent: Node }
    | { readonly type: 'transpose'; readonly operand: Node };

type Token =
    | { readonly type: 'function'; readonly name: FunctionName | 'inverse' }
    | { readonly type: 'operand'; readonly node: Node }
    | { readonly type: 'symbol'; readonly symbol: string };

const FUNCTIONS: ReadonlyMap<string, FunctionName | 'inverse'> = new Map([
    ['det', 'determinant'],
    ['inv', 'inverse'],
    ['rang', 'rank'],
    ['rank', 'rank'],
    ['rg', 'rank'],
    ['spur', 'trace'],
    ['sp', 'trace'],
    ['tr', 'trace'],
    ['rref', 'rref'],
    ['kern', 'kernel'],
    ['ker', 'kernel'],
    ['norm', 'norm'],
    ['cond', 'condition'],
    ['kond', 'condition'],
    ['lu', 'lu'],
    ['qr', 'qr'],
    ['eig', 'eigen'],
    ['solve', 'solve'],
    ['√', 'root'],
]);

const SYMBOLS: ReadonlyMap<string, string> = new Map([
    ['−', '-'],
    ['×', '·'],
    ['*', '·'],
    ['/', '÷'],
    ["'", 'ᵀ'],
    [';', ','],
]);

const WHITESPACE = /\s+/y;
const FUNCTION = /([a-z]+|√)(?=\s*\()/iy;
// Ein führendes Komma ist keine Dezimalzahl, sonst wäre `solve(2A,3B)` mehrdeutig.
const NUMBER = /\d+(?:[.,]\d+)?|\.\d+/y;
const OPERAND = /ans|[abcdeπ]/iy;
const SYMBOL = /⁻¹|[-+−×*·÷/^(),;ᵀ'²³T]/y;
const MAX_DEPTH = 100;

function incomplete(): CalculatorError {
    return new CalculatorError('incomplete', 'Ausdruck unvollständig');
}

function integer(value: bigint): Node {
    return { type: 'number', value: { n: value, d: 1n }, text: String(value) };
}

function readOperand(text: string): Node {
    if (text.toLowerCase() === 'ans') return { type: 'ans' };
    if (text === 'E') return { type: 'identity' };
    if (text === 'e') return { type: 'number', value: Math.E, text };
    if (text === 'π') return { type: 'number', value: Math.PI, text };
    const name = MATRIX_NAMES.find((candidate) => candidate === text.toUpperCase());
    if (name === undefined) throw new CalculatorError('syntax', `Unbekannter Name: ${text}`);
    return { type: 'matrix', name };
}

function tokenize(source: string): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    const take = (pattern: RegExp): string | null => {
        pattern.lastIndex = index;
        const text = pattern.exec(source)?.[0] ?? null;
        if (text !== null) index += text.length;
        return text;
    };

    while (index < source.length) {
        if (take(WHITESPACE) !== null) continue;

        const start = index;
        const word = take(FUNCTION);
        if (word !== null) {
            const name = FUNCTIONS.get(word.toLowerCase());
            if (name !== undefined) {
                tokens.push({ type: 'function', name });
                continue;
            }
            index = start; // Kein Funktionsname, also Matrizen wie in AB(C + D)
        }

        const number = take(NUMBER);
        if (number !== null) {
            const value = parseRational(number);
            if (value !== null) {
                tokens.push({ type: 'operand', node: { type: 'number', value, text: number } });
            }
            continue;
        }
        const operand = take(OPERAND);
        if (operand !== null) {
            tokens.push({ type: 'operand', node: readOperand(operand) });
            continue;
        }
        const symbol = take(SYMBOL);
        if (symbol === null) {
            const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
            throw new CalculatorError('syntax', `Unbekanntes Zeichen: ${character}`);
        }
        tokens.push({ type: 'symbol', symbol: SYMBOLS.get(symbol) ?? symbol });
    }
    return tokens;
}

/**
 * Rekursiver Abstieg, von schwacher zu starker Bindung:
 *
 *     sum     = product (('+' | '-') product)*
 *     product = signed (('·' | '÷') signed | power)*       implizites Mal wie in 2AB
 *     signed  = '-' signed | power
 *     power   = operand ('ᵀ' | '⁻¹' | '²' | '³' | '^' 'T' | '^' signed)*
 */
class Parser {
    readonly #tokens: readonly Token[];
    #position = 0;
    #depth = 0;

    constructor(tokens: readonly Token[]) {
        this.#tokens = tokens;
    }

    parse(): Node {
        const node = this.#sum();
        const rest = this.#tokens[this.#position];
        if (rest === undefined) return node;
        throw new CalculatorError(
            'syntax',
            rest.type === 'symbol' ? `„${rest.symbol}“ steht an falscher Stelle` : 'Operator fehlt',
        );
    }

    #take(...symbols: readonly string[]): string | null {
        const token = this.#tokens[this.#position];
        if (token?.type !== 'symbol' || !symbols.includes(token.symbol)) return null;
        this.#position += 1;
        return token.symbol;
    }

    #expect(symbol: string): void {
        if (this.#take(symbol) !== null) return;
        if (this.#position >= this.#tokens.length) throw incomplete();
        throw new CalculatorError('syntax', `„${symbol}“ fehlt`);
    }

    #sum(): Node {
        this.#depth += 1;
        if (this.#depth > MAX_DEPTH) {
            throw new CalculatorError('syntax', 'Ausdruck zu tief verschachtelt');
        }
        let left = this.#product();
        for (;;) {
            const operator = this.#take('+', '-');
            if (operator === null) break;
            left = {
                type: 'binary',
                operator: operator === '+' ? '+' : '-',
                left,
                right: this.#product(),
            };
        }
        this.#depth -= 1;
        return left;
    }

    #product(): Node {
        let left = this.#signed();
        for (;;) {
            const operator = this.#take('·', '÷');
            if (operator !== null) {
                left = {
                    type: 'binary',
                    operator: operator === '·' ? '·' : '÷',
                    left,
                    right: this.#signed(),
                };
            } else if (this.#startsImplicitFactor()) {
                left = { type: 'binary', operator: '·', left, right: this.#power() };
            } else {
                return left;
            }
        }
    }

    #startsImplicitFactor(): boolean {
        const token = this.#tokens[this.#position];
        if (token === undefined) return false;
        if (token.type === 'symbol') return token.symbol === '(';
        return token.type === 'function' || token.node.type !== 'number';
    }

    #signed(): Node {
        let isNegative = false;
        for (;;) {
            const sign = this.#take('+', '-');
            if (sign === null) break;
            if (sign === '-') isNegative = !isNegative;
        }
        const operand = this.#power();
        return isNegative ? { type: 'negate', operand } : operand;
    }

    #power(): Node {
        let node = this.#operand();
        for (;;) {
            const symbol = this.#take('ᵀ', '⁻¹', '²', '³', '^');
            if (symbol === null) return node;
            if (symbol === 'ᵀ' || (symbol === '^' && this.#take('T') !== null)) {
                node = { type: 'transpose', operand: node };
                continue;
            }
            const exponents: Readonly<Record<string, bigint>> = { '⁻¹': -1n, '²': 2n, '³': 3n };
            const fixed = exponents[symbol];
            const exponent = fixed === undefined ? this.#signed() : integer(fixed);
            node = { type: 'power', base: node, exponent };
        }
    }

    #operand(): Node {
        const token = this.#tokens[this.#position];
        if (token === undefined) throw incomplete();
        this.#position += 1;
        switch (token.type) {
            case 'operand':
                return token.node;
            case 'function':
                return this.#call(token.name);
            case 'symbol': {
                if (token.symbol !== '(') {
                    throw new CalculatorError('syntax', `Vor „${token.symbol}“ fehlt etwas`);
                }
                const node = this.#sum();
                this.#expect(')');
                return node;
            }
        }
    }

    #call(name: FunctionName | 'inverse'): Node {
        this.#expect('(');
        const args = [this.#sum()];
        while (this.#take(',') !== null) args.push(this.#sum());
        this.#expect(')');

        const [first] = args;
        const expected = name === 'solve' ? 2 : 1;
        if (first === undefined || args.length !== expected) {
            throw new CalculatorError(
                'syntax',
                expected === 2 ? 'solve braucht zwei Matrizen: solve(A, B)' : 'Zu viele Angaben',
            );
        }
        return name === 'inverse'
            ? { type: 'power', base: first, exponent: integer(-1n) }
            : { type: 'call', name, args };
    }
}

export function parse(source: string): Node {
    const tokens = tokenize(source);
    if (tokens.length === 0) throw incomplete();
    return new Parser(tokens).parse();
}

const LABELS: Readonly<Record<FunctionName, string>> = {
    condition: 'cond',
    determinant: 'det',
    eigen: 'eig',
    kernel: 'ker',
    lu: 'LU',
    norm: 'norm',
    qr: 'QR',
    rank: 'rg',
    root: '√',
    rref: 'RREF',
    solve: 'solve',
    trace: 'sp',
};
const SUPERSCRIPTS: Readonly<Record<string, string>> = {
    '-': '⁻',
    0: '⁰',
    1: '¹',
    2: '²',
    3: '³',
    4: '⁴',
    5: '⁵',
    6: '⁶',
    7: '⁷',
    8: '⁸',
    9: '⁹',
};

/** Bindungsstärke; schwächer gebundene Teilausdrücke brauchen Klammern. */
const SUM = 1;
export const PRODUCT = 2;
const POWER = 3;
const OPERAND_ONLY = 4;

function printExponent(exponent: Node): string {
    const isNegative = exponent.type === 'negate';
    const magnitude = isNegative ? exponent.operand : exponent;
    if (magnitude.type === 'number' && /^-?\d+$/.test(magnitude.text)) {
        return `${isNegative ? '-' : ''}${magnitude.text}`.replace(
            /[-\d]/g,
            (character) => SUPERSCRIPTS[character] ?? character,
        );
    }
    return `^(${print(exponent)})`;
}

/** Setzt den Ausdruck in mathematischer Schreibweise, zum Beispiel `2A·B⁻¹ + E`. */
export function print(node: Node, context = SUM): string {
    const wrap = (binding: number, text: string): string =>
        binding < context ? `(${text})` : text;
    switch (node.type) {
        case 'ans':
            return 'Ans';
        case 'identity':
            return 'E';
        case 'matrix':
            return node.name;
        case 'number':
            return node.text;
        case 'negate':
            return wrap(PRODUCT, `−${print(node.operand, POWER)}`);
        case 'transpose':
            return `${print(node.operand, OPERAND_ONLY)}ᵀ`;
        case 'power':
            return wrap(POWER, `${print(node.base, OPERAND_ONLY)}${printExponent(node.exponent)}`);
        case 'call':
            if (node.name === 'solve') {
                const [a, b] = node.args.map((argument) => print(argument, PRODUCT));
                return `${a ?? ''}·x = ${b ?? ''}`;
            }
            return `${LABELS[node.name]}(${node.args.map((argument) => print(argument)).join(', ')})`;
        case 'binary': {
            const { operator, left, right } = node;
            if (operator === '+' || operator === '-') {
                const text = `${print(left)} ${operator === '-' ? '−' : '+'} ${print(right, PRODUCT)}`;
                return wrap(SUM, text);
            }
            const factor = print(right, POWER);
            // 2A braucht keinen Malpunkt, 2·3² schon.
            const isCoefficient = left.type === 'number' && !/^[\d.]/.test(factor);
            const symbol = operator === '·' && isCoefficient ? '' : operator;
            return wrap(PRODUCT, `${print(left, PRODUCT)}${symbol}${factor}`);
        }
    }
}
