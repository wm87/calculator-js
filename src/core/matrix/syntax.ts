import { CalculatorError } from '../errors.ts';
import { conversionError, rounded, type Entry } from './field.ts';
import { parseRational, toNumber } from '../exact/rational.ts';
import { powerOfTen } from '../number-format.ts';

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
    | { readonly type: 'percent'; readonly operand: Node }
    | { readonly type: 'power'; readonly base: Node; readonly exponent: Node }
    | { readonly type: 'transpose'; readonly operand: Node };

type Token =
    | { readonly type: 'function'; readonly name: FunctionName | 'inverse' }
    | { readonly type: 'operand'; readonly node: Node }
    | { readonly type: 'superscript'; readonly exponent: Node }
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
    ['–', '-'],
    ['×', '·'],
    ['⋅', '·'],
    ['∙', '·'],
    ['*', '·'],
    ['/', '÷'],
    ["'", 'ᵀ'],
    [';', ','],
]);

const WHITESPACE = /\s+/y;
const FUNCTION = /[a-z]+(?=\s*\()|√/iy;
const WORD = /[a-z]+/iy;
const NUMBER = /\d+(?:[.,]\d+)?|\.\d+/y;
/** Führendes Komma: nur wo keine Zahl zu Ende ist, sonst wäre `solve(2A,3B)` mehrdeutig. */
const LEADING_COMMA = /,\d+/y;
/**
 * Gerundete Zahl, wie sie ein Ergebnis in einer Zelle hinterlässt. Nur das große E ist ein
 * Zehnerexponent.
 */
export const ROUNDED_NUMBER = /≈\s*[-−–]?\d+(?:[.,]\d+)?(?:E[-+−–]?\d+)?/;
const ROUNDED_TOKEN = new RegExp(ROUNDED_NUMBER, 'y');
const OPERAND = /ans|[abcdeπ]/iy;
const SUPERSCRIPT = /⁻?[⁰¹²³⁴⁵⁶⁷⁸⁹]+/y;
const SYMBOL = /[-+−–×⋅∙*·÷/^(),;ᵀ'%T]/y;
const SUPERSCRIPT_DIGITS = '⁰¹²³⁴⁵⁶⁷⁸⁹';
const MAX_DEPTH = 100;
/** Auch flache Ausdrücke rechnet der Baum rekursiv; darüber reichte der Stapel nicht sicher. */
const MAX_TOKENS = 1000;

const tooLong = (): CalculatorError => new CalculatorError('syntax', 'Ausdruck zu lang');

function incomplete(): CalculatorError {
    return new CalculatorError('incomplete', 'Ausdruck unvollständig');
}

function integer(value: bigint): Node {
    return { type: 'number', value: { n: value, d: 1n }, text: String(value) };
}

/** Alle Schreibweisen des Minuszeichens als eine */
const unifyMinus = (text: string): string => text.replace(/[−–]/g, '-');

/** Größter Fehler einer Zahl, deren letzte Stelle 10^`place` gerundet ist */
export const errorOfPlace = (value: number, place: number): number =>
    0.5 * powerOfTen(place) + conversionError(value);

/** Zehnerexponent der letzten geschriebenen Stelle */
function lastPlaceOf(text: string): number {
    const [, fraction = '', exponent = '0'] = /^[^.,E]*(?:[.,](\d*))?(?:E(.*))?$/.exec(text) ?? [];
    return Number(exponent) - fraction.length;
}

/**
 * Liest `≈1.4142`. Wie bei Messwerten üblich gilt die letzte Stelle als gerundet, außer die
 * Schranke steht wie in kopierten Ergebnissen dabei: `3.8 ± 1.1`. `null`, wenn der Text keine
 * solche Zahl ist.
 */
export function parseRounded(source: string): Entry | null {
    const [, sign, text = '', bound] =
        /^\s*(≈?)\s*([^\se±]+)\s*(?:±\s*([^\se±]+)\s*)?$/.exec(unifyMinus(source)) ?? [];
    if (sign === '' && bound === undefined) return null;
    const exact = parseRational(text);
    const spread = parseRational(bound ?? '0');
    if (exact === null || spread === null || spread.n < 0n) return null;
    const value = toNumber(exact);
    const error =
        bound === undefined
            ? errorOfPlace(value, lastPlaceOf(text))
            : toNumber(spread) + conversionError(toNumber(spread)) + conversionError(value);
    if (!Number.isFinite(value + error)) throw new CalculatorError('overflow', 'Zahl zu groß');
    return rounded(value, error);
}

function readSuperscript(text: string): Node {
    const digits = text.replace(/[^⁻]/g, (digit) => String(SUPERSCRIPT_DIGITS.indexOf(digit)));
    return integer(BigInt(digits.replace('⁻', '-')));
}

function readOperand(text: string): Node {
    if (text.toLowerCase() === 'ans') return { type: 'ans' };
    if (text === 'E') return { type: 'identity' };
    if (text === 'e') return { type: 'number', value: rounded(Math.E), text };
    if (text === 'π') return { type: 'number', value: rounded(Math.PI), text };
    const name = MATRIX_NAMES.find((candidate) => candidate === text.toUpperCase());
    if (name === undefined) throw new CalculatorError('syntax', `Unbekannter Name: ${text}`);
    return { type: 'matrix', name };
}

/** Ob vor der Stelle etwas fehlt, ein Komma dort also kein Trennzeichen sein kann */
const expectsOperand = (previous: Token | undefined): boolean =>
    previous === undefined ||
    (previous.type === 'symbol' && !/^[)ᵀ%T]$/.test(previous.symbol)) ||
    previous.type === 'function';

/** Funktionsname, mit dem ein Wort anfängt; jeder enthält einen Buchstaben, den es sonst nicht gibt. */
const functionIn = (word: string): string | undefined =>
    [...FUNCTIONS.keys()].find((candidate) => word.toLowerCase().startsWith(candidate));

/** det A und detA */
function rejectBareFunction(word: string, isExponent: boolean): void {
    const name = functionIn(word);
    if (name === undefined) return;
    // In A^Trg(B) steht das T für die Transponierte und nicht für die Spur tr.
    if (isExponent && word.startsWith('T') && functionIn(word.slice(1)) !== undefined) return;
    const call = `${word.slice(0, name.length)}(${name === 'solve' ? 'A; B' : '…'})`;
    throw new CalculatorError('syntax', `Funktionen brauchen Klammern: ${call}`);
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
        if (tokens.length >= MAX_TOKENS) throw tooLong();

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
        const previous = tokens.at(-1);
        const isExponent = previous?.type === 'symbol' && previous.symbol === '^';
        rejectBareFunction(take(WORD) ?? '', isExponent);
        index = start;

        const number =
            take(NUMBER) ??
            take(ROUNDED_TOKEN) ??
            (expectsOperand(previous) ? take(LEADING_COMMA) : null);
        if (number !== null) {
            const value = parseRounded(number) ?? parseRational(number);
            if (value !== null) {
                tokens.push({ type: 'operand', node: { type: 'number', value, text: number } });
            }
            continue;
        }
        const superscript = take(SUPERSCRIPT);
        if (superscript !== null) {
            tokens.push({ type: 'superscript', exponent: readSuperscript(superscript) });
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
 *     power   = operand ('ᵀ' | '%' | hochzahl | '^' 'T' | '^' signed)*
 *     operand = zahl | matrix | '(' sum ')' | funktion '(' sum (',' sum)* ')' | '√' signed-operand
 *
 * Eine transponierte Zahl gibt es nicht: In A^-1ᵀ gehört das ᵀ deshalb zur ganzen Potenz.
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

    #nested(parse: () => Node): Node {
        this.#depth += 1;
        if (this.#depth > MAX_DEPTH) throw tooLong();
        const node = parse();
        this.#depth -= 1;
        return node;
    }

    #sum(): Node {
        let left = this.#product();
        for (;;) {
            const operator = this.#take('+', '-');
            if (operator === null) return left;
            left = {
                type: 'binary',
                operator: operator === '+' ? '+' : '-',
                left,
                right: this.#product(),
            };
        }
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
        if (token.type !== 'operand') return token.type === 'function';
        // Hinter A und det(A) ist eine Ziffer eher ein vergessenes Zeichen: A2 statt A².
        return token.node.type !== 'number' || /^[eπ]$/.test(token.node.text);
    }

    #signed(isExponent = false): Node {
        let isNegative = false;
        for (;;) {
            const sign = this.#take('+', '-');
            if (sign === null) break;
            if (sign === '-') isNegative = !isNegative;
        }
        const operand = this.#power(isExponent);
        return isNegative ? { type: 'negate', operand } : operand;
    }

    #power(isExponent = false): Node {
        let node = this.#operand();
        for (;;) {
            const token = this.#tokens[this.#position];
            if (token?.type === 'superscript') {
                this.#position += 1;
                node = { type: 'power', base: node, exponent: token.exponent };
            } else if (this.#startsTranspose()) {
                if (isExponent) return node;
                if (this.#take('^', 'ᵀ') === '^') this.#take('T');
                node = { type: 'transpose', operand: node };
            } else if (this.#take('%') !== null) {
                node = { type: 'percent', operand: node };
            } else if (this.#take('^') !== null) {
                const exponent = this.#nested(() => this.#signed(true));
                node = { type: 'power', base: node, exponent };
            } else {
                return node;
            }
        }
    }

    #startsTranspose(): boolean {
        const [symbol, next] = [0, 1].map((offset) => {
            const token = this.#tokens[this.#position + offset];
            return token?.type === 'symbol' ? token.symbol : null;
        });
        return symbol === 'ᵀ' || (symbol === '^' && next === 'T');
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
                const node = this.#nested(() => this.#sum());
                this.#expect(')');
                return node;
            }
            case 'superscript':
                throw new CalculatorError('syntax', 'Vor der Hochzahl fehlt etwas');
        }
    }

    /** Ohne Klammern gilt die Wurzel nur für den nächsten Operanden: √2A = √(2)·A */
    #radicand(): Node {
        const sign = this.#take('+', '-');
        if (sign === null) return this.#operand();
        const operand = this.#nested(() => this.#radicand());
        return sign === '-' ? { type: 'negate', operand } : operand;
    }

    #call(name: FunctionName | 'inverse'): Node {
        const next = this.#tokens[this.#position];
        if (name === 'root' && !(next?.type === 'symbol' && next.symbol === '(')) {
            return { type: 'call', name, args: [this.#nested(() => this.#radicand())] };
        }
        this.#expect('(');
        const argument = (): Node => this.#nested(() => this.#sum());
        const args = [argument()];
        while (this.#take(',') !== null) args.push(argument());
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

function childrenOf(node: Node): readonly Node[] {
    switch (node.type) {
        case 'binary':
            return [node.left, node.right];
        case 'call':
            return node.args;
        case 'negate':
        case 'percent':
        case 'transpose':
            return [node.operand];
        case 'power':
            return [node.base, node.exponent];
        case 'ans':
        case 'identity':
        case 'matrix':
        case 'number':
            return [];
    }
}

/** Matrizen, die in einem Ausdruck vorkommen, jede einmal */
export const namesIn = (node: Node): readonly MatrixName[] => [
    ...new Set(node.type === 'matrix' ? [node.name] : childrenOf(node).flatMap(namesIn)),
];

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

/** Bindungsstärke; schwächer gebundene Teilausdrücke brauchen Klammern. */
const SUM = 1;
export const PRODUCT = 2;
const POWER = 3;
const OPERAND_ONLY = 4;

/** Schreibweise der Teile, aus denen ein Ausdruck besteht */
interface Notation {
    readonly number: (text: string) => string;
    readonly ans: string;
    readonly minus: string;
    readonly times: string;
    readonly over: string;
    readonly percent: string;
    readonly transpose: (base: string) => string;
    readonly power: (base: string, exponent: Node) => string;
    /** Basis, die selbst schon eine Hochstellung trägt */
    readonly stack: (base: string) => string;
    readonly call: (name: FunctionName, args: string) => string;
}

const PLAIN: Notation = {
    number: (text) => text.replaceAll('-', '−'),
    ans: 'Ans',
    minus: '−',
    times: '·',
    over: '÷',
    percent: '%',
    transpose: (base) => `${base}ᵀ`,
    power: (base, exponent) => {
        const digits = wholeExponent(exponent)?.replace(/[-\d]/g, (character) =>
            character === '-' ? '⁻' : SUPERSCRIPT_DIGITS.charAt(Number(character)),
        );
        return `${base}${digits ?? `^(${print(exponent)})`}`;
    },
    stack: (base) => base,
    call: (name, args) => `${LABELS[name]}(${args})`,
};

export const LATEX: Notation = {
    // Das Dezimalkomma ist in LaTeX sonst ein Satzzeichen mit Abstand dahinter.
    number: (text) =>
        unifyMinus(text)
            .replace('≈', '{\\approx}')
            .replace('π', '\\pi ')
            .replace(',', '{,}')
            .replace(/E\+?(-?\d+)/, ' \\cdot 10^{$1}'),
    ans: '\\mathrm{Ans}',
    minus: '-',
    times: ' \\cdot ',
    over: ' / ',
    percent: '\\%',
    transpose: (base) => `${base}^{T}`,
    power: (base, exponent) =>
        `${base}^{${wholeExponent(exponent) ?? print(exponent, SUM, LATEX)}}`,
    // Zwei Hochstellungen hintereinander brauchen Klammern: {A^{T}}^{-1}
    stack: (base) => `{${base}}`,
    call: (name, args) => {
        if (name === 'root') return `\\sqrt{${args}}`;
        return name === 'determinant'
            ? `\\det(${args})`
            : `\\operatorname{${LABELS[name]}}(${args})`;
    },
};

/** Der Exponent als ganze Zahl, etwa `-2`; `null`, wenn er ein Ausdruck ist */
function wholeExponent(exponent: Node): string | null {
    const isNegative = exponent.type === 'negate';
    const magnitude = isNegative ? exponent.operand : exponent;
    if (magnitude.type !== 'number' || !/^-?\d+$/.test(magnitude.text)) return null;
    return `${isNegative ? '-' : ''}${magnitude.text}`;
}

/** Setzt den Ausdruck in mathematischer Schreibweise, zum Beispiel `2A·B⁻¹ + E`. */
export function print(node: Node, context = SUM, notation: Notation = PLAIN): string {
    const write = (part: Node, binding?: number): string => print(part, binding, notation);
    const wrap = (binding: number, text: string): string =>
        binding < context ? `(${text})` : text;
    const writeBase = (base: Node): string => {
        const text = write(base, OPERAND_ONLY);
        if (base.type === 'transpose') return notation.stack(text);
        // Ohne Klammern gälte der Exponent bei ≈-2 und ≈2E-3 nur für einen Teil der Zahl.
        return base.type === 'number' && /[-−–E]/.test(base.text) ? `(${text})` : text;
    };
    switch (node.type) {
        case 'ans':
            return notation.ans;
        case 'identity':
            return 'E';
        case 'matrix':
            return node.name;
        case 'number':
            return notation.number(node.text);
        case 'percent':
            return `${write(node.operand, OPERAND_ONLY)}${notation.percent}`;
        case 'negate':
            return wrap(PRODUCT, `${notation.minus}${write(node.operand, POWER)}`);
        case 'transpose':
            return notation.transpose(writeBase(node.operand));
        case 'power':
            return wrap(POWER, notation.power(writeBase(node.base), node.exponent));
        case 'call':
            if (node.name === 'solve') {
                const [a, b] = node.args.map((argument) => write(argument, PRODUCT));
                return `${a ?? ''}${notation.times}x = ${b ?? ''}`;
            }
            return notation.call(
                node.name,
                node.args.map((argument) => write(argument)).join(', '),
            );
        case 'binary': {
            const { operator, left, right } = node;
            if (operator === '+' || operator === '-') {
                const sign = operator === '-' ? notation.minus : '+';
                return wrap(SUM, `${write(left)} ${sign} ${write(right, PRODUCT)}`);
            }
            const factor = write(right, POWER);
            // 2A braucht keinen Malpunkt, 2·3² schon.
            const isCoefficient = left.type === 'number' && !/^[\d.,≈{]/.test(factor);
            const symbol = operator === '·' ? notation.times : notation.over;
            const separator = operator === '·' && isCoefficient ? '' : symbol;
            return wrap(PRODUCT, `${write(left, PRODUCT)}${separator}${factor}`);
        }
    }
}
