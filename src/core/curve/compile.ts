import { CalculatorError } from '../errors.ts';

export type RealFunction = (x: number) => number;

type Apply = (...values: readonly number[]) => number;

interface FunctionDefinition {
    readonly minimum: number;
    readonly maximum: number;
    readonly apply: Apply;
}

const unary = (apply: (value: number) => number): FunctionDefinition => ({
    minimum: 1,
    maximum: 1,
    apply: (value = NaN) => apply(value),
});

/** Teilerrest mit dem Vorzeichen des Teilers, wie in der Mathematik: −1 mod 3 = 2 */
const modulo = (a: number, b: number): number => a - b * Math.floor(a / b);

const reciprocalOf =
    (apply: (value: number) => number) =>
    (value: number): number =>
        1 / apply(value);

/** Alle Funktionen des Plotters, auch solche ohne Ableitungsregel wie Runden und Vorzeichen */
const FUNCTIONS: Readonly<Record<string, FunctionDefinition>> = {
    abs: unary(Math.abs),
    acos: unary(Math.acos),
    acosh: unary(Math.acosh),
    asin: unary(Math.asin),
    asinh: unary(Math.asinh),
    atan: unary(Math.atan),
    atanh: unary(Math.atanh),
    cbrt: unary(Math.cbrt),
    ceil: unary(Math.ceil),
    cos: unary(Math.cos),
    cosh: unary(Math.cosh),
    cot: unary((value) => Math.cos(value) / Math.sin(value)),
    csc: unary(reciprocalOf(Math.sin)),
    exp: unary(Math.exp),
    floor: unary(Math.floor),
    ln: unary(Math.log),
    log: {
        minimum: 1,
        maximum: 2,
        apply: (value = NaN, base = 10) =>
            base === 10 ? Math.log10(value) : Math.log(value) / Math.log(base),
    },
    log10: unary(Math.log10),
    log2: unary(Math.log2),
    max: { minimum: 2, maximum: Infinity, apply: (...values) => Math.max(...values) },
    min: { minimum: 2, maximum: Infinity, apply: (...values) => Math.min(...values) },
    round: unary(Math.round),
    sec: unary(reciprocalOf(Math.cos)),
    sign: unary(Math.sign),
    sin: unary(Math.sin),
    sinh: unary(Math.sinh),
    sqrt: unary(Math.sqrt),
    tan: unary(Math.tan),
    tanh: unary(Math.tanh),
};

const ALIASES: Readonly<Record<string, string>> = { lg: 'log', sgn: 'sign', '√': 'sqrt' };

const NUMBER_PATTERN = /(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d{1,3})?/y;
const FUNCTION_PATTERN =
    /ar[ck]?(?:sin|cos|tan)h?|a?(?:sin|cos|tan)h?|cot|sec|csc|sqrt|cbrt|abs|exp|log(?:10|2)(?=\s*\()|log|ln|lg|floor|ceil|round|sign|sgn|min|max|√/iy;
const SPACE_PATTERN = /\s*/y;
const MAX_NESTING_DEPTH = 100;

const syntaxError = (message: string): CalculatorError => new CalculatorError('syntax', message);

/**
 * Übersetzt einen Term in eine Funktion. Er wird direkt aus den Zeichen gelesen:
 *
 *     sum     = product (('+' | '-') product)*
 *     product = signed (('·' | '/' | 'mod')? signed)*
 *     signed  = ('+' | '-') signed | power
 *     power   = operand ('²' | '³')* ('^' signed)?
 */
class Compiler {
    readonly #source: string;
    readonly #ans: number | null;
    #position = 0;
    #depth = 0;

    constructor(source: string, ans: number | null) {
        this.#source = source;
        this.#ans = ans;
    }

    compile(): RealFunction {
        const result = this.#sum();
        this.#skipSpace();
        if (this.#position < this.#source.length) throw this.#unexpected();
        return result;
    }

    #match(pattern: RegExp): string | null {
        pattern.lastIndex = this.#position;
        const text = pattern.exec(this.#source)?.[0] ?? null;
        if (text !== null) this.#position += text.length;
        return text;
    }

    #skipSpace(): void {
        this.#match(SPACE_PATTERN);
    }

    #take(...symbols: readonly string[]): string | null {
        this.#skipSpace();
        const rest = this.#source.slice(this.#position, this.#position + 3).toLowerCase();
        const found = symbols.find((symbol) => rest.startsWith(symbol));
        if (found === undefined) return null;
        this.#position += found.length;
        return found;
    }

    #unexpected(): CalculatorError {
        const rest = this.#source.slice(this.#position);
        const word = /^[\p{L}\d]+/u.exec(rest)?.[0];
        if (rest === '') return new CalculatorError('incomplete', 'Ausdruck unvollständig');
        if (word !== undefined && /^\p{L}/u.test(word)) {
            return syntaxError(`Unbekannter Name „${word}“. Die Variable heißt x.`);
        }
        return syntaxError(`Nicht lesbar ab „${rest.slice(0, 8)}“`);
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Ausdruck zu tief verschachtelt');
        const result = parse();
        this.#depth -= 1;
        return result;
    }

    #sum(): RealFunction {
        let left = this.#product();
        for (;;) {
            const operator = this.#take('+', '-', '−', '–');
            if (operator === null) return left;
            const [a, b] = [left, this.#product()];
            left = operator === '+' ? (x) => a(x) + b(x) : (x) => a(x) - b(x);
        }
    }

    #product(): RealFunction {
        let left = this.#signed();
        for (;;) {
            const operator = this.#take('*', '×', '·', '/', '÷', 'mod', '%');
            if (operator === null && !this.#startsFactor()) return left;
            const [a, b] = [left, operator === null ? this.#power() : this.#signed()];
            if (operator === '/' || operator === '÷') left = (x) => a(x) / b(x);
            else if (operator === 'mod' || operator === '%') left = (x) => modulo(a(x), b(x));
            else left = (x) => a(x) * b(x);
        }
    }

    /** Ein Malzeichen darf fehlen: 2x, x(x+1), (x+1)sin(x) */
    #startsFactor(): boolean {
        this.#skipSpace();
        const next = this.#source.charAt(this.#position);
        return /[\p{L}(√]/u.test(next);
    }

    #signed(): RealFunction {
        const sign = this.#take('+', '-', '−', '–');
        if (sign === null) return this.#power();
        const inner = this.#nested(() => this.#signed());
        return sign === '+' ? inner : (x) => -inner(x);
    }

    #power(): RealFunction {
        let base = this.#operand();
        for (;;) {
            const symbol = this.#take('²', '³');
            if (symbol === null) break;
            const inner = base;
            const exponent = symbol === '²' ? 2 : 3;
            base = (x) => inner(x) ** exponent;
        }
        if (this.#take('^') === null) return base;
        const [inner, exponent] = [base, this.#nested(() => this.#signed())];
        return (x) => inner(x) ** exponent(x);
    }

    #operand(): RealFunction {
        this.#skipSpace();
        const digits = this.#match(NUMBER_PATTERN);
        if (digits !== null) {
            const value = Number(digits);
            return () => value;
        }
        const name = this.#match(FUNCTION_PATTERN);
        if (name !== null) return this.#nested(() => this.#call(name.toLowerCase()));
        const symbol = this.#take('ans', 'pi', 'π', 'x', 'e', '(', '|');
        switch (symbol) {
            case 'x':
                return (x) => x;
            case 'pi':
            case 'π':
                return () => Math.PI;
            case 'e':
                return () => Math.E;
            case 'ans': {
                const ans = this.#ans;
                if (ans === null) {
                    throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
                }
                return () => ans;
            }
            case '(':
                return this.#nested(() => this.#closed(this.#sum(), ')'));
            case '|': {
                const inner = this.#nested(() => this.#closed(this.#sum(), '|'));
                return (x) => Math.abs(inner(x));
            }
            default:
                throw this.#unexpected();
        }
    }

    #closed<T>(result: T, symbol: string): T {
        if (this.#take(symbol) === null) throw this.#unexpected();
        return result;
    }

    #call(source: string): RealFunction {
        const isInverse = this.#take('⁻¹') !== null;
        const spelling = ALIASES[source] ?? source.replace(/^ar[ck]?(?=sin|cos|tan)/, 'a');
        const name = `${isInverse ? 'a' : ''}${spelling}`;
        const definition = Object.hasOwn(FUNCTIONS, name) ? FUNCTIONS[name] : undefined;
        if (definition === undefined) throw syntaxError(`Unbekannter Name „${name}“`);
        const values = this.#arguments();
        const { minimum, maximum, apply } = definition;
        if (values.length < minimum || values.length > maximum) {
            const count = minimum === 1 ? 'ein Argument' : `mindestens ${minimum} Argumente`;
            throw syntaxError(`${name} braucht ${count}`);
        }
        const [first] = values;
        if (values.length === 1 && first !== undefined) return (x) => apply(first(x));
        return (x) => apply(...values.map((value) => value(x)));
    }

    #arguments(): RealFunction[] {
        // Ohne Klammer gilt die Funktion nur für den nächsten Faktor: sin x + 1
        if (this.#take('(') === null) return [this.#power()];
        const values = [this.#sum()];
        while (this.#take(';', ',') !== null) values.push(this.#sum());
        return this.#closed(values, ')');
    }
}

/** Liest einen Term in x und liefert `NaN`, wo er nicht reell ist. */
export function compileFunction(source: string, ans: number | null = null): RealFunction {
    return new Compiler(source, ans).compile();
}

/** Namen, die nur der Plotter kennt; für sie gibt es keine exakte Kurvendiskussion. */
export const NUMERIC_ONLY = /cbrt|floor|ceil|round|sign|sgn|min|max|mod|%/i;
