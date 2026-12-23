import { CalculatorError } from '../errors.ts';
import {
    absolute,
    add,
    divide,
    greatestCommonDivisor,
    integerRoot,
    leastCommonMultiple,
    multiply,
    negate,
    rational,
    type Rational,
} from '../exact/rational.ts';
import { format as formatValue, parseDigits } from './positional.ts';
import {
    bitLength,
    countOnes,
    fromGray,
    leadingZeros,
    rangeOf,
    reverseBits,
    rotateLeft,
    swapBytes,
    toGray,
    toPattern,
    trailingZeros,
    wrap,
    type WordFormat,
} from './word.ts';

export const INPUT_BASES = {
    HEX: { radix: 16, prefix: '0x', label: 'Hexadezimal' },
    DEC: { radix: 10, prefix: '', label: 'Dezimal' },
    OCT: { radix: 8, prefix: '0o', label: 'Oktal' },
    BIN: { radix: 2, prefix: '0b', label: 'Binär' },
} as const;
export type InputBase = keyof typeof INPUT_BASES;
export const INPUT_BASE_NAMES = Object.keys(INPUT_BASES) as readonly InputBase[];

export interface RadixOptions {
    readonly base: InputBase;
    readonly format: WordFormat;
    readonly ans?: Rational | null;
}

/** Ergebnis einer Operation, das nicht in das Wort passt */
export interface Overflow {
    readonly operation: string;
    readonly exact: bigint;
}

export interface RadixResult {
    readonly value: Rational;
    /** Der Ausdruck, wie er verstanden wurde, mit vollständigen Präfixen */
    readonly text: string;
    /** Die erste Operation, deren Ergebnis abgeschnitten wurde */
    readonly overflow: Overflow | null;
}

type Operator = keyof typeof OPERATORS;

/** Rangfolge wie in C, von schwach nach stark; `^` ist deshalb XOR und `**` die Potenz. */
const OPERATORS = {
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

const OPERATOR_SPELLINGS: Readonly<Record<string, Operator>> = {
    '|': 'OR',
    '^': 'XOR',
    '&': 'AND',
    '<<': 'SHL',
    '>>': 'SHR',
    '>>>': 'LSR',
    '+': 'ADD',
    '-': 'SUB',
    '−': 'SUB',
    '*': 'MUL',
    '×': 'MUL',
    '·': 'MUL',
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
const FUNCTIONS = {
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
type FunctionName = keyof typeof FUNCTIONS;

interface Literal {
    readonly value: Rational;
    readonly radix: number;
}

type Token =
    | { readonly type: 'function'; readonly name: FunctionName }
    | (Literal & { readonly type: 'number' })
    | { readonly type: 'operator'; readonly operator: Operator }
    | { readonly type: 'symbol'; readonly symbol: '(' | ')' | '**' | ',' | 'ANS' | '~' };

const MAX_NESTING_DEPTH = 100;
const MAX_EXACT_BITS = 20_000n;
const PREFIXES: Readonly<Record<string, number>> = { '0x': 16, '0b': 2, '0o': 8, '0d': 10 };

const WORD_PATTERN = /[a-z]+/iy;
const SYMBOL_PATTERN = />>>|<<|>>|\*\*|[|^&+\-−*×·/÷%~(),;√²³]/y;

/** Ziffernfolge zur Basis, mit Leerzeichen, `_` oder `'` als Gruppentrennern und einem Punkt */
function digitPattern(radix: number): RegExp {
    const digit = radix === 16 ? '[0-9a-f]' : `[0-${radix - 1}]`;
    const digits = `${digit}+(?:[ _']${digit}+)*`;
    return new RegExp(`(?:${digits}(?:\\.${digit}*)?|\\.${digit}+)(?![0-9a-z.])`, 'iy');
}
const DIGIT_PATTERNS: ReadonlyMap<number, RegExp> = new Map(
    [2, 8, 10, 16].map((radix) => [radix, digitPattern(radix)]),
);

function matchAt(pattern: RegExp | undefined, source: string, index: number): string | null {
    if (pattern === undefined) return null;
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0] ?? null;
}

const syntaxError = (message: string): CalculatorError => new CalculatorError('syntax', message);
const incomplete = (): CalculatorError =>
    new CalculatorError('incomplete', 'Ausdruck unvollständig');

function describeUnknown(source: string, index: number, base: InputBase): CalculatorError {
    const word = /[0-9a-z.]+/iy;
    word.lastIndex = index;
    const text = word.exec(source)?.[0];
    if (text === undefined) {
        const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
        return syntaxError(`Ungültiges Zeichen: ${character}`);
    }
    if (/^\d/.test(text) || /^[0-9a-f]+$/i.test(text)) {
        const hint = base !== 'HEX' && /^[0-9a-f]+$/i.test(text) ? ` Meintest du 0x${text}?` : '';
        return new CalculatorError('input', `Ungültige Ziffern für ${base}: ${text}.${hint}`);
    }
    return syntaxError(`Unbekannter Name: ${text}`);
}

function tokenize(source: string, base: InputBase): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    const push = (token: Token, length: number): void => {
        tokens.push(token);
        index += length;
    };
    while (index < source.length) {
        if (/\s/.test(source.charAt(index))) {
            index += 1;
            continue;
        }
        const word = matchAt(WORD_PATTERN, source, index)?.toUpperCase();
        if (word !== undefined) {
            const operator = OPERATOR_SPELLINGS[word];
            if (operator !== undefined) {
                push({ type: 'operator', operator }, word.length);
                continue;
            }
            if (word === 'NOT') {
                push({ type: 'symbol', symbol: '~' }, word.length);
                continue;
            }
            if (word === 'ANS') {
                push({ type: 'symbol', symbol: 'ANS' }, word.length);
                continue;
            }
            if (
                Object.hasOwn(FUNCTIONS, word) &&
                /^\s*\(/.test(source.slice(index + word.length))
            ) {
                push({ type: 'function', name: word as FunctionName }, word.length);
                continue;
            }
        }
        const prefixed = PREFIXES[source.slice(index, index + 2).toLowerCase()];
        // `0b1` ist in HEX mehrdeutig; dort gilt es als Zahl B1 mit führender Null.
        const hasPrefix =
            prefixed !== undefined && !(base === 'HEX' && prefixed !== 16 && prefixed !== 8);
        const radix = hasPrefix ? prefixed : INPUT_BASES[base].radix;
        const start = index + (hasPrefix ? 2 : 0);
        const digits = matchAt(DIGIT_PATTERNS.get(radix), source, start);
        if (digits !== null) {
            const value = parseDigits(digits.replace(/[ _']/g, ''), radix);
            push({ type: 'number', value, radix }, start - index + digits.length);
            continue;
        }
        const symbol = matchAt(SYMBOL_PATTERN, source, index);
        if (symbol === null) throw describeUnknown(source, index, base);
        tokens.push(...toTokens(symbol));
        index += symbol.length;
    }
    return tokens;
}

function toTokens(symbol: string): Token[] {
    const operator = OPERATOR_SPELLINGS[symbol];
    if (operator !== undefined) return [{ type: 'operator', operator }];
    switch (symbol) {
        case '√':
            return [{ type: 'function', name: 'SQRT' }];
        case '²':
        case '³':
            return [
                { type: 'symbol', symbol: '**' },
                { type: 'number', value: rational(symbol === '²' ? 2n : 3n), radix: 10 },
            ];
        case ';':
            return [{ type: 'symbol', symbol: ',' }];
        default:
            return [{ type: 'symbol', symbol: symbol as '(' | ')' | '**' | ',' | '~' }];
    }
}

/** Zwischenergebnis mit seiner Schreibweise und deren Bindungsstärke */
interface Part {
    readonly value: Rational;
    readonly text: string;
    readonly level: number;
}

const UNARY_LEVEL = 7;
const POWER_LEVEL = 8;
const ATOM_LEVEL = 9;

class Evaluator {
    readonly #tokens: readonly Token[];
    readonly #format: WordFormat;
    readonly #ans: Rational | null;
    #position = 0;
    #depth = 0;
    #overflow: Overflow | null = null;

    constructor(tokens: readonly Token[], { format, ans = null }: RadixOptions) {
        this.#tokens = tokens;
        this.#format = format;
        this.#ans = ans;
    }

    evaluate(): RadixResult {
        const { value, text } = this.#binary(1);
        const rest = this.#tokens[this.#position];
        if (rest?.type === 'symbol' && rest.symbol === ')') {
            throw syntaxError('Schließende Klammer ohne Gegenstück');
        }
        if (rest?.type === 'symbol' && rest.symbol === ',') {
            throw syntaxError('Komma nur zwischen Argumenten; Dezimalstellen folgen einem Punkt');
        }
        if (rest !== undefined) throw syntaxError('Operator fehlt');
        return { value, text, overflow: this.#overflow };
    }

    #take(symbol: string): boolean {
        const token = this.#tokens[this.#position];
        if (token?.type !== 'symbol' || token.symbol !== symbol) return false;
        this.#position += 1;
        return true;
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Ausdruck zu tief verschachtelt');
        const result = parse();
        this.#depth -= 1;
        return result;
    }

    #wrapText({ text, level }: Part, minimum: number): string {
        return level < minimum ? `(${text})` : text;
    }

    /** Zweistellige Operatoren ab der angegebenen Bindungsstärke, alle linksassoziativ */
    #binary(minimum: number): Part {
        let left = this.#unary();
        for (;;) {
            const token = this.#tokens[this.#position];
            if (token?.type !== 'operator') return left;
            const { level, symbol } = OPERATORS[token.operator];
            if (level < minimum) return left;
            this.#position += 1;
            const right = this.#binary(level + 1);
            const text = `${this.#wrapText(left, level)} ${symbol} ${this.#wrapText(right, level + 1)}`;
            left = {
                value: this.#apply(token.operator, left.value, right.value, text),
                text,
                level,
            };
        }
    }

    #unary(): Part {
        const token = this.#tokens[this.#position];
        if (token?.type === 'operator' && (token.operator === 'SUB' || token.operator === 'ADD')) {
            this.#position += 1;
            const literal = token.operator === 'SUB' ? this.#negativeLiteral() : null;
            if (literal !== null) return literal;
            const inner = this.#nested(() => this.#unary());
            if (token.operator === 'ADD') return inner;
            const isDouble = inner.text.startsWith('−');
            const text = `−${this.#wrapText(inner, isDouble ? ATOM_LEVEL : UNARY_LEVEL)}`;
            return { value: this.#store(negate(inner.value), text), text, level: UNARY_LEVEL };
        }
        if (this.#take('~')) {
            const inner = this.#nested(() => this.#unary());
            const text = `NOT ${this.#wrapText(inner, UNARY_LEVEL)}`;
            const value = ~this.#integer(inner.value, 'NOT');
            return { value: rational(wrap(value, this.#format)), text, level: UNARY_LEVEL };
        }
        return this.#power();
    }

    /** −128 ist in 8 Bit darstellbar, 128 nicht: Minus und Zahl gehören zusammen. */
    #negativeLiteral(): Part | null {
        const token = this.#tokens[this.#position];
        const next = this.#tokens[this.#position + 1];
        if (token?.type !== 'number' || (next?.type === 'symbol' && next.symbol === '**')) {
            return null;
        }
        this.#position += 1;
        this.#checkSize(token);
        const text = `−${this.#write(token)}`;
        return { value: this.#store(negate(token.value), text), text, level: UNARY_LEVEL };
    }

    /** `**` bindet stärker als ein Minus davor und ist rechtsassoziativ. */
    #power(): Part {
        const base = this.#operand();
        if (!this.#take('**')) return base;
        const exponent = this.#nested(() => this.#unary());
        const text = `${this.#wrapText(base, ATOM_LEVEL)}**${this.#wrapText(exponent, POWER_LEVEL)}`;
        const count = this.#integer(exponent.value, 'Potenzen');
        const size = BigInt(Math.max(bitLength(base.value.n), bitLength(base.value.d)));
        if (absolute(count) * size > MAX_EXACT_BITS) {
            throw new CalculatorError('overflow', 'Ergebnis zu groß');
        }
        if (count < 0n && base.value.n === 0n) {
            throw new CalculatorError('domain', 'Division durch null');
        }
        const [n, d] = count < 0n ? [base.value.d, base.value.n] : [base.value.n, base.value.d];
        const exact = rational(n ** absolute(count), d ** absolute(count));
        return { value: this.#store(exact, text), text, level: POWER_LEVEL };
    }

    #operand(): Part {
        const token = this.#tokens[this.#position];
        if (token === undefined) throw incomplete();
        this.#position += 1;
        const atom = (value: Rational, text: string): Part => ({ value, text, level: ATOM_LEVEL });
        switch (token.type) {
            case 'number':
                return atom(this.#literal(token), this.#write(token));
            case 'function': {
                const values = this.#nested(() => this.#arguments(token.name));
                const text = `${token.name.toLowerCase()}(${values.map(({ text }) => text).join('; ')})`;
                return atom(
                    this.#call(
                        token.name,
                        values.map(({ value }) => value),
                        text,
                    ),
                    text,
                );
            }
            case 'symbol':
                if (token.symbol === '(') {
                    const inner = this.#nested(() => this.#binary(1));
                    this.#close();
                    return inner;
                }
                if (token.symbol === 'ANS') {
                    if (this.#ans === null) {
                        throw new CalculatorError(
                            'ans-unavailable',
                            'ANS ist noch nicht verfügbar',
                        );
                    }
                    return atom(this.#store(this.#ans, 'ANS'), 'ANS');
                }
                throw syntaxError('Operand fehlt');
            case 'operator':
                throw syntaxError('Operand fehlt');
        }
    }

    #close(): void {
        if (this.#take(')')) return;
        if (this.#position >= this.#tokens.length) throw incomplete();
        throw syntaxError('Operator fehlt');
    }

    #arguments(name: FunctionName): Part[] {
        // √9 kommt ohne Klammern aus.
        if (!this.#take('(')) return [this.#unary()];
        const values = [this.#binary(1)];
        while (this.#take(',')) values.push(this.#binary(1));
        this.#close();
        if (values.length !== FUNCTIONS[name]) {
            const count = FUNCTIONS[name] === 1 ? 'ein Argument' : 'zwei Argumente';
            throw syntaxError(`${name.toLowerCase()} braucht ${count}`);
        }
        return values;
    }

    #write({ value, radix }: Literal): string {
        const prefix =
            Object.values(INPUT_BASES).find((base) => base.radix === radix)?.prefix ?? '';
        return `${prefix}${formatValue(value, radix)}`;
    }

    /**
     * Eingegebene Zahl. Hexadezimale, oktale und binäre Zahlen dürfen das ganze Wort füllen und
     * gelten als Bitmuster; Dezimalzahlen außerhalb des Wertebereichs sind ein Überlauf.
     */
    #literal(literal: Literal): Rational {
        this.#checkSize(literal);
        const { value, radix } = literal;
        if (this.#format.width === null) return value;
        if (radix !== 10) return rational(wrap(value.n, this.#format));
        return this.#store(value, this.#write(literal));
    }

    #checkSize(literal: Literal): void {
        const { width } = this.#format;
        if (width === null) return;
        const whole = this.#integer(literal.value, `die Breite ${width} Bit`);
        if (whole > rangeOf(width, false).max) {
            const text = this.#write(literal);
            throw new CalculatorError('overflow', `${text} passt nicht in ${width} Bit`);
        }
    }

    #integer(value: Rational, purpose: string): bigint {
        if (value.d !== 1n) {
            throw new CalculatorError('domain', `Nur ganze Zahlen für ${purpose} erlaubt`);
        }
        return value.n;
    }

    /** Schneidet auf das Wort ab und merkt sich den ersten Überlauf. */
    #store(exact: Rational, operation: string): Rational {
        if (this.#format.width === null) return exact;
        const whole = this.#integer(exact, `die Breite ${this.#format.width} Bit`);
        const wrapped = wrap(whole, this.#format);
        if (wrapped !== whole) this.#overflow ??= { operation, exact: whole };
        return rational(wrapped);
    }

    #apply(operator: Operator, a: Rational, b: Rational, text: string): Rational {
        switch (operator) {
            case 'ADD':
                return this.#store(add(a, b), text);
            case 'SUB':
                return this.#store(add(a, negate(b)), text);
            case 'MUL':
                return this.#store(multiply(a, b), text);
            case 'DIV':
            case 'IDIV':
            case 'MOD': {
                if (b.n === 0n) throw new CalculatorError('domain', 'Division durch null');
                if (operator === 'DIV' && this.#format.width === null) return divide(a, b);
                // Wie in C wird zur Null hin gerundet, der Rest hat das Vorzeichen des Dividenden.
                const [x, y] = [this.#integer(a, 'DIV und MOD'), this.#integer(b, 'DIV und MOD')];
                return this.#store(rational(operator === 'MOD' ? x % y : x / y), text);
            }
            default:
                return this.#bitwise(operator, a, b, text);
        }
    }

    #bitwise(
        operator: Exclude<Operator, 'ADD' | 'DIV' | 'IDIV' | 'MOD' | 'MUL' | 'SUB'>,
        left: Rational,
        right: Rational,
        text: string,
    ): Rational {
        const { symbol } = OPERATORS[operator];
        const [a, b] = [this.#integer(left, symbol), this.#integer(right, symbol)];
        const fit = (value: bigint): Rational => rational(wrap(value, this.#format));
        switch (operator) {
            case 'AND':
                return fit(a & b);
            case 'NAND':
                return fit(~(a & b));
            case 'OR':
                return fit(a | b);
            case 'NOR':
                return fit(~(a | b));
            case 'XOR':
                return fit(a ^ b);
            case 'XNOR':
                return fit(~(a ^ b));
            case 'SHL':
                return this.#store(rational(a << this.#shift(b)), text);
            case 'SHR':
                return fit(a >> this.#shift(b));
            case 'LSR': {
                const { width } = this.#format;
                if (width === null) {
                    throw new CalculatorError('domain', '>>> braucht eine feste Wortbreite');
                }
                return fit(toPattern(a, width) >> this.#shift(b));
            }
        }
    }

    #shift(count: bigint): bigint {
        if (count < 0n) throw new CalculatorError('domain', 'Schiebeweite darf nicht negativ sein');
        if (count > MAX_EXACT_BITS) throw new CalculatorError('overflow', 'Ergebnis zu groß');
        return count;
    }

    #width(name: string): number {
        const { width } = this.#format;
        if (width === null) {
            throw new CalculatorError('domain', `${name} braucht eine feste Wortbreite`);
        }
        return width;
    }

    #call(function_: FunctionName, values: readonly Rational[], text: string): Rational {
        const name = function_.toLowerCase();
        const [x = 0n, y = 0n] = values.map((value) => this.#integer(value, name));
        const fit = (value: bigint | number): Rational =>
            rational(wrap(BigInt(value), this.#format));
        const pattern = (): bigint => toPattern(x, this.#width(name));
        switch (function_) {
            case 'ABS':
                return this.#store(rational(absolute(x)), text);
            case 'BSWAP':
                return fit(swapBytes(pattern(), this.#width(name)));
            case 'CLZ':
                return fit(leadingZeros(pattern(), this.#width(name)));
            case 'CTZ':
                return fit(trailingZeros(pattern(), this.#width(name)));
            case 'GCD':
                return fit(greatestCommonDivisor(x, y));
            case 'LCM':
                if (x === 0n || y === 0n) return fit(0);
                return this.#store(rational(absolute(leastCommonMultiple(x, y))), text);
            case 'GRAY':
                return fit(toGray(this.#natural(x, name)));
            case 'UNGRAY':
                return fit(fromGray(this.#natural(x, name)));
            case 'MAX':
                return fit(x > y ? x : y);
            case 'MIN':
                return fit(x < y ? x : y);
            case 'POPCNT':
                return fit(countOnes(this.#natural(x, name)));
            case 'REV':
                return fit(reverseBits(pattern(), this.#width(name)));
            case 'ROL':
                return fit(rotateLeft(pattern(), this.#width(name), y));
            case 'ROR':
                return fit(rotateLeft(pattern(), this.#width(name), -y));
            case 'SQRT':
                if (x < 0n) throw new CalculatorError('domain', 'Wurzel aus einer negativen Zahl');
                return fit(integerRoot(x));
        }
    }

    /** Bitmuster; ohne feste Breite haben negative Zahlen unendlich viele Einsen. */
    #natural(value: bigint, name: string): bigint {
        const { width } = this.#format;
        if (width !== null) return toPattern(value, width);
        if (value < 0n) {
            throw new CalculatorError(
                'domain',
                `${name} braucht für negative Zahlen eine Wortbreite`,
            );
        }
        return value;
    }
}

/** Wertet einen Ausdruck aus. Leere Eingaben ergeben `null`. */
export function evaluateRadix(source: string, options: RadixOptions): RadixResult | null {
    const tokens = tokenize(source, options.base);
    return tokens.length === 0 ? null : new Evaluator(tokens, options).evaluate();
}
