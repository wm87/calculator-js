import { CalculatorError } from '../errors.ts';
import { parseRational } from '../exact/rational.ts';
import { formatNumber } from '../number-format.ts';
import {
    call,
    E,
    exp,
    fraction,
    integer,
    isInteger,
    isNumber,
    isPositive,
    MINUS_ONE,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    squareRoot,
    subtract,
    sum,
    TWO,
    X,
    type FunctionName,
    type Term,
} from './term.ts';

/**
 * Bedingung, die der eingegebene Term an x stellt. Sie wird beim Lesen festgehalten, denn nach dem
 * Vereinfachen ist sie nicht mehr sichtbar: x/x wird zu 1, bleibt aber bei 0 undefiniert.
 */
export interface Condition {
    readonly kind: 'nonnegative' | 'nonzero' | 'positive' | 'unit';
    readonly term: Term;
}

export interface ParsedFunction {
    readonly term: Term;
    readonly conditions: readonly Condition[];
}

export type Bound = Term | '-∞' | '∞';

type Token =
    | { readonly type: 'function'; readonly name: string }
    | { readonly type: 'operand'; readonly term: Term }
    | { readonly type: 'symbol'; readonly symbol: string }
    | { readonly type: 'power'; readonly exponent: Term };

const MAX_NESTING_DEPTH = 100;
const MAX_FACTORIAL = 100n;

const NUMBER_PATTERN = /(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:E[+-]?\d{1,3})?/y;
const FUNCTION_PATTERN =
    /ar[ck]?(?:sin|cos|tan)h?|a?(?:sin|cos|tan)h?|cot|sec|csc|sqrt|abs|exp|log|ln|lg|√/iy;
/** Integralfunktionen; S und C stehen nur vor einer Klammer für die Fresnel-Integrale. */
const SPECIAL_PATTERN = /erfi|erf|Si|Ci|Ei|[SC](?=\()/y;
const SYMBOL_PATTERN = /ans|pi|mod|[xeπ²³+\-−–×·*÷/^()|!%]/iy;
const WHITESPACE_PATTERN = /\s+/y;

const NORMALIZED_SYMBOLS: Readonly<Record<string, string>> = {
    '−': '-',
    '–': '-',
    '×': '*',
    '·': '*',
    '÷': '/',
};

function matchAt(pattern: RegExp, source: string, index: number): string | null {
    pattern.lastIndex = index;
    return pattern.exec(source)?.[0] ?? null;
}

function syntaxError(message: string): CalculatorError {
    return new CalculatorError('syntax', message);
}

function incomplete(): CalculatorError {
    return new CalculatorError('incomplete', 'Ausdruck unvollständig');
}

/** Vereinheitlicht Schreibweisen: arcsin, arksin und sin⁻¹ sind asin, arsinh und asinh dasselbe. */
function normalizeFunctionName(name: string): string {
    const lower = name.toLowerCase();
    if (lower === 'lg') return 'log';
    if (lower === '√') return 'sqrt';
    return lower.replace(/^ar[ck]?(?=sin|cos|tan)/, 'a');
}

function tokenize(source: string, ans: number | null): Token[] {
    const tokens: Token[] = [];
    let index = 0;
    while (index < source.length) {
        const whitespace = matchAt(WHITESPACE_PATTERN, source, index);
        if (whitespace !== null) {
            index += whitespace.length;
            continue;
        }
        const digits = matchAt(NUMBER_PATTERN, source, index);
        const value = digits === null ? null : parseRational(digits);
        if (digits !== null && value !== null) {
            tokens.push({ type: 'operand', term: number(value) });
            index += digits.length;
            continue;
        }
        const special = matchAt(SPECIAL_PATTERN, source, index);
        if (special !== null) {
            tokens.push({ type: 'function', name: special });
            index += special.length;
            continue;
        }
        const name = matchAt(FUNCTION_PATTERN, source, index);
        if (name !== null) {
            index += name.length;
            const isInverse = source.startsWith('⁻¹', index);
            if (isInverse) index += 2;
            tokens.push({
                type: 'function',
                name: `${isInverse ? 'a' : ''}${normalizeFunctionName(name)}`,
            });
            continue;
        }
        const symbol = matchAt(SYMBOL_PATTERN, source, index)?.toLowerCase();
        if (symbol === undefined) {
            const character = String.fromCodePoint(source.codePointAt(index) ?? 0);
            throw syntaxError(
                /\p{L}/u.test(character)
                    ? `Unbekannter Name ab „${source.slice(index, index + 8)}“. Die Variable heißt x.`
                    : `Ungültiges Zeichen: ${character}`,
            );
        }
        index += symbol.length;
        tokens.push(toToken(NORMALIZED_SYMBOLS[symbol] ?? symbol, ans));
    }
    return tokens;
}

function toToken(symbol: string, ans: number | null): Token {
    switch (symbol) {
        case 'x':
            return { type: 'operand', term: X };
        case 'e':
            return { type: 'operand', term: E };
        case 'π':
        case 'pi':
            return { type: 'operand', term: PI };
        case '²':
            return { type: 'power', exponent: TWO };
        case '³':
            return { type: 'power', exponent: integer(3) };
        case 'ans': {
            const value = ans === null ? null : parseRational(formatNumber(ans));
            if (value === null) {
                throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
            }
            return { type: 'operand', term: number(value) };
        }
        default:
            return { type: 'symbol', symbol };
    }
}

/**
 * Rekursiver Abstieg mit derselben Rangfolge wie in STD: Implizite Multiplikation bindet wie `×`,
 * `1/2x` ist also ½·x, und eine Funktion ohne Klammern wirkt auf den nächsten Operanden.
 *
 *     sum     = product (('+' | '-') product)*
 *     product = signed (('×' | '÷')? signed)*
 *     signed  = ('+' | '-') signed | power
 *     power   = postfix ('^' signed)?
 *     postfix = operand ('²' | '³' | '!' | '%')*
 *     operand = zahl | konstante | x | '(' sum ')' | '|' sum '|' | funktion exponent? operand
 */
class Parser {
    readonly #tokens: readonly Token[];
    readonly #conditions = new Map<string, Condition>();
    #position = 0;
    #depth = 0;
    #openBars = 0;

    constructor(tokens: readonly Token[]) {
        this.#tokens = tokens;
    }

    parse(): ParsedFunction {
        if (this.#tokens.length === 0) throw incomplete();
        const term = this.#sum();
        const rest = this.#tokens[this.#position];
        if (rest?.type === 'symbol' && rest.symbol === ')') {
            throw syntaxError('Schließende Klammer ohne Gegenstück');
        }
        if (rest !== undefined) throw syntaxError('Operator fehlt');
        return { term, conditions: [...this.#conditions.values()] };
    }

    #isNext(...symbols: readonly string[]): boolean {
        const token = this.#tokens[this.#position];
        return token?.type === 'symbol' && symbols.includes(token.symbol);
    }

    #take(...symbols: readonly string[]): string | null {
        const token = this.#tokens[this.#position];
        if (token?.type !== 'symbol' || !symbols.includes(token.symbol)) return null;
        this.#position += 1;
        return token.symbol;
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Ausdruck zu tief verschachtelt');
        const result = parse();
        this.#depth -= 1;
        return result;
    }

    #require(kind: Condition['kind'], term: Term): void {
        if (term.isConstant || isPositive(term)) return;
        this.#conditions.set(`${kind} ${term.key}`, { kind, term });
    }

    #sum(): Term {
        const terms = [this.#product()];
        for (;;) {
            const operator = this.#take('+', '-');
            if (operator === null) return sum(...terms);
            const term = this.#product();
            terms.push(operator === '-' ? negate(term) : term);
        }
    }

    #product(): Term {
        let result = this.#signed();
        for (;;) {
            if (this.#take('mod') !== null) {
                throw syntaxError('mod ist nicht differenzierbar und hier nicht erlaubt');
            }
            const operator = this.#take('*', '/');
            if (operator === null && !this.#startsImplicitFactor()) return result;
            const factor = this.#signed();
            if (operator === '/') {
                this.#require('nonzero', factor);
                result = quotient(result, factor);
            } else {
                result = product(result, factor);
            }
        }
    }

    #startsImplicitFactor(): boolean {
        const token = this.#tokens[this.#position];
        if (token === undefined) return false;
        if (token.type === 'function') return true;
        if (token.type === 'operand') {
            // `1 000` ist mehrdeutig und wird abgelehnt, statt still 1 × 000 zu rechnen.
            const previous = this.#tokens[this.#position - 1];
            const isNumeral = (candidate: Token | undefined): boolean =>
                candidate?.type === 'operand' && isNumber(candidate.term);
            return !(isNumeral(token) && isNumeral(previous));
        }
        return token.type === 'symbol' && (token.symbol === '(' || this.#opensBar(token.symbol));
    }

    #opensBar(symbol: string): boolean {
        return symbol === '|' && this.#openBars === 0;
    }

    #signed(): Term {
        const sign = this.#take('+', '-');
        if (sign === null) return this.#power();
        const term = this.#nested(() => this.#signed());
        return sign === '-' ? negate(term) : term;
    }

    #power(): Term {
        const base = this.#postfix();
        if (this.#take('^') === null) return base;
        return this.#raise(
            base,
            this.#nested(() => this.#signed()),
        );
    }

    #raise(base: Term, exponent: Term): Term {
        const isPlus = isNumber(exponent) && exponent.value.n > 0n;
        if (isInteger(exponent)) {
            if (!isPlus) this.#require('nonzero', base);
        } else {
            this.#require(isPlus ? 'nonnegative' : 'positive', base);
        }
        return power(base, exponent);
    }

    #postfix(): Term {
        let term = this.#operand();
        for (;;) {
            const token = this.#tokens[this.#position];
            if (token?.type === 'power') {
                this.#position += 1;
                term = power(term, token.exponent);
            } else if (this.#take('%') !== null) {
                term = product(term, fraction(1, 100));
            } else if (this.#take('!') !== null) {
                term = factorial(term);
            } else {
                return term;
            }
        }
    }

    #operand(): Term {
        const token = this.#tokens[this.#position];
        if (token === undefined) throw incomplete();
        this.#position += 1;
        switch (token.type) {
            case 'operand':
                return token.term;
            case 'function':
                return this.#nested(() => this.#function(token.name));
            case 'power':
                throw syntaxError('Operand fehlt');
            case 'symbol':
                if (token.symbol === '(') return this.#group(')');
                if (token.symbol === '|') {
                    this.#openBars += 1;
                    const inner = this.#group('|');
                    this.#openBars -= 1;
                    return call('abs', inner);
                }
                throw syntaxError('Operand fehlt');
        }
    }

    #group(closing: string): Term {
        // Innerhalb einer Klammer beginnt die Zählung der Betragsstriche von vorn.
        const outerBars = this.#openBars;
        if (closing === ')') this.#openBars = 0;
        const term = this.#nested(() => this.#sum());
        this.#openBars = outerBars;
        if (this.#take(closing) !== null) return term;
        if (this.#position >= this.#tokens.length) throw incomplete();
        throw syntaxError('Operator fehlt');
    }

    #function(name: string): Term {
        const exponent = this.#functionExponent();
        // sin^-1(x) meint wie sin⁻¹(x) die Umkehrfunktion.
        const isInverse = exponent?.key === MINUS_ONE.key;
        const result = this.#apply(isInverse ? `a${name}` : name, this.#argument());
        return exponent === null || isInverse ? result : this.#raise(result, exponent);
    }

    /** Exponent zwischen Name und Argument wie in sin²(x) */
    #functionExponent(): Term | null {
        const token = this.#tokens[this.#position];
        if (token?.type === 'power') {
            this.#position += 1;
            return token.exponent;
        }
        if (this.#take('^') === null) return null;
        const isNegative = this.#take('-') !== null;
        const operand = this.#operand();
        return isNegative ? negate(operand) : operand;
    }

    #argument(): Term {
        const sign = this.#isNext('+', '-') ? this.#take('+', '-') : null;
        if (sign === null) return this.#operand();
        const term = this.#nested(() => this.#argument());
        return sign === '-' ? negate(term) : term;
    }

    #apply(name: string, u: Term): Term {
        const square = power(u, TWO);
        switch (name) {
            case 'abs':
            case 'atan':
            case 'cos':
            case 'cosh':
            case 'sin':
            case 'sinh':
            case 'tanh':
                return call(name satisfies FunctionName, u);
            case 'C':
            case 'S':
            case 'Si':
            case 'erf':
            case 'erfi':
                return call(name, u);
            case 'Ci':
                this.#require('positive', u);
                return call(name, u);
            case 'Ei':
                this.#require('nonzero', u);
                return call(name, u);
            case 'acos':
            case 'asin':
                this.#require('unit', u);
                return call(name, u);
            case 'tan':
                this.#require('nonzero', call('cos', u));
                return call(name, u);
            case 'cot':
                this.#require('nonzero', call('sin', u));
                return quotient(call('cos', u), call('sin', u));
            case 'sec':
                this.#require('nonzero', call('cos', u));
                return reciprocal(call('cos', u));
            case 'csc':
                this.#require('nonzero', call('sin', u));
                return reciprocal(call('sin', u));
            case 'exp':
                return exp(u);
            case 'sqrt':
                this.#require('nonnegative', u);
                return squareRoot(u);
            case 'ln':
                this.#require('positive', u);
                return call('ln', u);
            case 'log':
                this.#require('positive', u);
                return quotient(call('ln', u), call('ln', integer(10)));
            case 'asinh':
                return call('ln', sum(u, squareRoot(sum(square, ONE))));
            case 'acosh':
                this.#require('nonnegative', subtract(u, ONE));
                return call('ln', sum(u, squareRoot(subtract(square, ONE))));
            case 'atanh': {
                const inside = quotient(sum(ONE, u), subtract(ONE, u));
                this.#require('positive', subtract(ONE, square));
                return product(fraction(1, 2), call('ln', inside));
            }
            default:
                throw syntaxError(`arc${name.slice(1)} wird nicht unterstützt`);
        }
    }
}

function factorial(term: Term): Term {
    if (!isInteger(term) || term.value.n < 0n || term.value.n > MAX_FACTORIAL) {
        throw new CalculatorError(
            'domain',
            `Fakultät nur für ganze Zahlen von 0 bis ${String(MAX_FACTORIAL)}`,
        );
    }
    let result = 1n;
    for (let factor = 2n; factor <= term.value.n; factor += 1n) result *= factor;
    return integer(result);
}

/** Logarithmus mit Klammer, auch mit angehängter Basis; `x` darf direkt davor stehen. */
const LOGARITHM_PATTERN = /(?<![a-wyz])(?:log|lg)(10|2)?\s*\(/i;

/**
 * Schreibt `log(x; 2)` und `log2(x)` als ln(x)/ln(2) und `log10(x)` als log(x). Ohne das hieße
 * `log10(x)` wie `log 10x` stillschweigend log(10·x).
 */
function rewriteLogarithms(source: string): string {
    const match = LOGARITHM_PATTERN.exec(source);
    if (match === null) return source;
    const { index: start } = match;
    const [, suffix = ''] = match;
    const open = source.indexOf('(', start);
    let depth = 0;
    let separator = -1;
    for (let index = open; index < source.length; index += 1) {
        const character = source.charAt(index);
        if (character === '(') depth += 1;
        else if (character === ')') depth -= 1;
        // `log(x,2)` hat zwei Argumente; ein Dezimalkomma steht zwischen zwei Ziffern.
        const isSeparator =
            character === ';' ||
            (character === ',' && !/\d,\d/.test(source.slice(index - 1, index + 2)));
        if (depth === 1 && isSeparator && separator < 0) separator = index;
        if (depth > 0) continue;
        const rest = rewriteLogarithms(source.slice(index + 1));
        if (separator < 0) {
            const inner = rewriteLogarithms(source.slice(open + 1, index));
            const before = source.slice(0, start);
            return suffix === '2'
                ? `${before}(ln(${inner})/ln(2))${rest}`
                : `${before}log(${inner})${rest}`;
        }
        const value = rewriteLogarithms(source.slice(open + 1, separator));
        const base = rewriteLogarithms(source.slice(separator + 1, index));
        return `${source.slice(0, start)}(ln(${value})/ln(${base}))${rest}`;
    }
    return source;
}

/** Entfernt eine vorangestellte Benennung wie `f(x) =`. */
function stripName(source: string): string {
    return source.trim().replace(/^(?:[a-z]\w*\s*\(\s*x\s*\)|y)\s*=\s*/i, '');
}

/** Liest einen Funktionsterm in x. */
export function parseFunction(source: string, ans: number | null = null): ParsedFunction {
    return new Parser(tokenize(rewriteLogarithms(stripName(source)), ans)).parse();
}

/** Liest eine Zahl wie `π/2` oder `√2`. */
export function parseConstant(source: string, name: string, ans: number | null = null): Term {
    const { term } = parseFunction(source, ans);
    if (!term.isConstant) throw new CalculatorError('input', `${name} darf kein x enthalten`);
    return term;
}

/** Liest eine Integrationsgrenze; auch `∞`, `inf` und `unendlich` sind erlaubt. */
export function parseBound(source: string, name: string, ans: number | null = null): Bound {
    const match = /^\s*([+\-−–]?)\s*(?:∞|inf(?:inity)?|unendlich|oo)\s*$/i.exec(source);
    if (match !== null) return match[1] === '' || match[1] === '+' ? '∞' : '-∞';
    return parseConstant(source, name, ans);
}
