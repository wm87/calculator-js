import { CalculatorError } from '../errors.ts';
import { applyBinary, applyFunction, applyPostfix, type AngleUnit } from './math-functions.ts';
import { tokenize, type BinaryOperator, type Token } from './tokenizer.ts';

export type { AngleUnit } from './math-functions.ts';

export interface EvaluationOptions {
    readonly angleUnit?: AngleUnit;
    readonly ans?: number | null;
}

const MAX_NESTING_DEPTH = 200;

function incomplete(): CalculatorError {
    return new CalculatorError('incomplete', 'Ausdruck unvollständig');
}

/**
 * Rekursiver Abstieg, von schwacher zu starker Bindung:
 *
 *     sum     = product (('+' | '-') product)*
 *     product = signed (('×' | '÷' | 'mod')? signed)*     implizite Multiplikation
 *     signed  = ('+' | '-') signed | power
 *     power   = postfix ('^' signed)?                     rechtsassoziativ
 *     postfix = operand ('!' | '%' | '²' | '³')*
 *     operand = zahl | konstante | ANS | '(' sum ')' | funktion ('+' | '-')* operand
 */
class Parser {
    readonly #tokens: readonly Token[];
    readonly #angleUnit: AngleUnit;
    readonly #ans: number | null;
    #position = 0;
    #depth = 0;

    constructor(tokens: readonly Token[], { angleUnit = 'DEG', ans = null }: EvaluationOptions) {
        this.#tokens = tokens;
        this.#angleUnit = angleUnit;
        this.#ans = ans;
    }

    parse(): number {
        const value = this.#sum();
        const rest = this.#peek();
        if (rest?.type === 'paren') {
            throw new CalculatorError('syntax', 'Schließende Klammer ohne Gegenstück');
        }
        if (rest !== undefined) throw new CalculatorError('syntax', 'Operator fehlt');
        return value;
    }

    #peek(): Token | undefined {
        return this.#tokens[this.#position];
    }

    #takeOperator(...operators: readonly BinaryOperator[]): BinaryOperator | null {
        const token = this.#peek();
        if (token?.type !== 'operator' || !operators.includes(token.operator)) return null;
        this.#position += 1;
        return token.operator;
    }

    #nested(parse: () => number): number {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) {
            throw new CalculatorError('syntax', 'Ausdruck zu tief verschachtelt');
        }
        const value = parse();
        this.#depth -= 1;
        return value;
    }

    #sum(): number {
        let value = this.#product();
        for (;;) {
            const operator = this.#takeOperator('+', '-');
            if (operator === null) return value;
            value = applyBinary(operator, value, this.#product());
        }
    }

    #product(): number {
        let value = this.#signed();
        for (;;) {
            const operator = this.#takeOperator('×', '÷', 'mod');
            if (operator !== null) value = applyBinary(operator, value, this.#signed());
            else if (this.#startsImplicitFactor()) value *= this.#signed();
            else return value;
        }
    }

    #startsImplicitFactor(): boolean {
        const token = this.#peek();
        if (token === undefined) return false;
        // `1 000` ist mehrdeutig und wird abgelehnt, statt still 1 × 000 zu rechnen.
        if (token.type === 'number') return this.#tokens[this.#position - 1]?.type !== 'number';
        if (token.type === 'paren') return token.value === '(';
        return token.type !== 'operator' && token.type !== 'postfix';
    }

    #signed(): number {
        const sign = this.#takeOperator('+', '-');
        if (sign === null) return this.#power();
        const value = this.#nested(() => this.#signed());
        return sign === '-' ? -value : value;
    }

    #power(): number {
        const base = this.#postfix();
        if (this.#takeOperator('^') === null) return base;
        return applyBinary(
            '^',
            base,
            this.#nested(() => this.#signed()),
        );
    }

    #postfix(): number {
        let value = this.#operand();
        for (;;) {
            const token = this.#peek();
            if (token?.type !== 'postfix') return value;
            this.#position += 1;
            value = applyPostfix(token.operator, value);
        }
    }

    #operand(): number {
        const token = this.#peek();
        if (token === undefined) throw incomplete();
        this.#position += 1;

        switch (token.type) {
            case 'number':
            case 'constant':
                return token.value;
            case 'ans':
                if (this.#ans === null) {
                    throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
                }
                return this.#ans;
            case 'function': {
                const argument = this.#nested(() => this.#functionArgument());
                return applyFunction(token.name, argument, this.#angleUnit);
            }
            case 'paren':
                if (token.value === '(') return this.#group();
                throw new CalculatorError('syntax', 'Operand fehlt');
            case 'operator':
            case 'postfix':
                throw new CalculatorError('syntax', 'Operand fehlt');
        }
    }

    #functionArgument(): number {
        const sign = this.#takeOperator('+', '-');
        if (sign === null) return this.#operand();
        const value = this.#nested(() => this.#functionArgument());
        return sign === '-' ? -value : value;
    }

    #group(): number {
        const value = this.#nested(() => this.#sum());
        const token = this.#peek();
        if (token === undefined) throw incomplete();
        if (token.type !== 'paren') throw new CalculatorError('syntax', 'Operator fehlt');
        this.#position += 1;
        return value;
    }
}

export function evaluate(source: string, options: EvaluationOptions = {}): number {
    const tokens = tokenize(source);
    if (tokens.length === 0) throw incomplete();

    const value = new Parser(tokens, options).parse();
    if (Number.isNaN(value)) throw new CalculatorError('domain', 'Nicht definiert');
    if (!Number.isFinite(value)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    return value === 0 ? 0 : value;
}
