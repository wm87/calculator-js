import { CalculatorError } from '../errors.ts';
import {
    tokenize,
    type AngleLiteral,
    type BinaryOperator,
    type FunctionName,
    type PostfixOperator,
    type Token,
} from './tokenizer.ts';

/**
 * Gelesener Ausdruck. Er bewahrt Klammern und Schreibweisen, damit Formelsatz und Rechenweg zeigen
 * können, was wirklich eingegeben wurde.
 */
export type Expression =
    | AngleLiteral
    | { readonly type: 'number'; readonly text: string }
    | { readonly type: 'constant'; readonly name: 'e' | 'π' }
    | { readonly type: 'ans' }
    | { readonly type: 'variable'; readonly name: string }
    | { readonly type: 'group'; readonly body: Expression }
    | { readonly type: 'negate'; readonly operand: Expression }
    | {
          readonly type: 'binary';
          readonly operator: BinaryOperator;
          readonly left: Expression;
          readonly right: Expression;
          /** Fehlendes Malzeichen wie in 2π, bei der Division ein Bruchstrich */
          readonly isCompact: boolean;
      }
    | {
          readonly type: 'postfix';
          readonly operator: PostfixOperator;
          readonly operand: Expression;
      }
    | {
          readonly type: 'call';
          readonly name: FunctionName;
          readonly values: readonly Expression[];
      };

const MAX_NESTING_DEPTH = 200;

const incomplete = (): CalculatorError =>
    new CalculatorError('incomplete', 'Ausdruck unvollständig');
const syntaxError = (message: string): CalculatorError => new CalculatorError('syntax', message);

/**
 * Rekursiver Abstieg, von schwacher zu starker Bindung:
 *
 *     sum     = product (('+' | '-') product)*
 *     product = signed (('×' | '÷' | 'mod')? signed)*     implizite Multiplikation
 *     signed  = ('+' | '-') signed | choice
 *     choice  = power (('nCr' | 'nPr') power)*
 *     power   = postfix ('^' signed)?                     rechtsassoziativ
 *     postfix = operand ('!' | '%' | '²' | '³')*
 *     operand = zahl | konstante | ANS | variable | '(' sum ')' | '|' sum '|'
 *             | funktion ('+' | '-')* operand | funktion '(' sum (';' sum)* ')'
 */
class Parser {
    readonly #tokens: readonly Token[];
    #position = 0;
    #depth = 0;
    /** Offene Betragsstriche; der nächste Strich schließt dann, statt einen Faktor zu beginnen. */
    #openBars = 0;

    constructor(tokens: readonly Token[]) {
        this.#tokens = tokens;
    }

    parse(): Expression {
        const result = this.#sum();
        const rest = this.#peek();
        if (rest?.type === 'paren') throw syntaxError('Schließende Klammer ohne Gegenstück');
        if (rest?.type === 'separator') throw syntaxError('Semikolon nur zwischen Argumenten');
        if (rest !== undefined) throw syntaxError('Operator fehlt');
        return result;
    }

    #peek(): Token | undefined {
        return this.#tokens[this.#position];
    }

    #takeOperator(
        ...operators: readonly BinaryOperator[]
    ): (Token & { readonly type: 'operator' }) | null {
        const token = this.#peek();
        if (token?.type !== 'operator' || !operators.includes(token.operator)) return null;
        this.#position += 1;
        return token;
    }

    #nested<T>(parse: () => T): T {
        this.#depth += 1;
        if (this.#depth > MAX_NESTING_DEPTH) throw syntaxError('Ausdruck zu tief verschachtelt');
        const value = parse();
        this.#depth -= 1;
        return value;
    }

    #binary(token: Token & { readonly type: 'operator' }, left: Expression, right: Expression) {
        const { operator, isFraction } = token;
        return { type: 'binary', operator, left, right, isCompact: isFraction } as const;
    }

    #sum(): Expression {
        let left = this.#product();
        for (;;) {
            const token = this.#takeOperator('+', '-');
            if (token === null) return left;
            left = this.#binary(token, left, this.#product());
        }
    }

    #product(): Expression {
        let left = this.#signed();
        for (;;) {
            const token = this.#takeOperator('×', '÷', 'mod');
            if (token !== null) left = this.#binary(token, left, this.#signed());
            else if (this.#startsImplicitFactor()) {
                const right = this.#signed();
                left = { type: 'binary', operator: '×', left, right, isCompact: true };
            } else return left;
        }
    }

    #startsImplicitFactor(): boolean {
        const token = this.#peek();
        switch (token?.type) {
            case undefined:
            case 'operator':
            case 'postfix':
            case 'separator':
                return false;
            case 'number':
                // `1 000` ist mehrdeutig und wird abgelehnt, statt still 1 × 000 zu rechnen.
                return this.#tokens[this.#position - 1]?.type !== 'number';
            case 'paren':
                return token.value === '(';
            case 'bar':
                return this.#openBars === 0;
            case 'angle':
            case 'ans':
            case 'constant':
            case 'function':
            case 'variable':
                return true;
        }
    }

    #signed(): Expression {
        const token = this.#takeOperator('+', '-');
        if (token === null) return this.#choice();
        const operand = this.#nested(() => this.#signed());
        return token.operator === '-' ? { type: 'negate', operand } : operand;
    }

    #choice(): Expression {
        let left = this.#power();
        for (;;) {
            const token = this.#takeOperator('nCr', 'nPr');
            if (token === null) return left;
            left = this.#binary(token, left, this.#power());
        }
    }

    #power(): Expression {
        const base = this.#postfix();
        const token = this.#takeOperator('^');
        if (token === null) return base;
        return this.#binary(
            token,
            base,
            this.#nested(() => this.#signed()),
        );
    }

    #postfix(): Expression {
        let operand = this.#operand();
        for (;;) {
            const token = this.#peek();
            if (token?.type !== 'postfix') return operand;
            this.#position += 1;
            operand = { type: 'postfix', operator: token.operator, operand };
        }
    }

    #operand(): Expression {
        const token = this.#peek();
        if (token === undefined) throw incomplete();
        this.#position += 1;
        switch (token.type) {
            case 'angle':
            case 'number':
            case 'constant':
            case 'ans':
            case 'variable':
                return token;
            case 'function':
                return this.#nested(() => this.#call(token.name));
            case 'bar': {
                this.#openBars += 1;
                const body = this.#nested(() => this.#sum());
                const end = this.#peek();
                if (end === undefined) throw incomplete();
                if (end.type !== 'bar') throw syntaxError('Operator fehlt');
                this.#openBars -= 1;
                this.#position += 1;
                return { type: 'call', name: 'abs', values: [body] };
            }
            case 'paren':
                if (token.value === '(') {
                    const [body, ...others] = this.#list();
                    if (others.length > 0 || body === undefined) {
                        throw syntaxError('Semikolon nur zwischen Argumenten');
                    }
                    return { type: 'group', body };
                }
                throw syntaxError('Operand fehlt');
            case 'operator':
            case 'postfix':
            case 'separator':
                throw syntaxError('Operand fehlt');
        }
    }

    #call(name: FunctionName): Expression {
        const token = this.#peek();
        const isListed = token?.type === 'paren' && token.value === '(';
        if (isListed) this.#position += 1;
        const values = isListed ? this.#list() : [this.#plainArgument()];
        const [minimum, maximum] = name === 'log' ? [1, 2] : isPair(name) ? [2, 2] : [1, 1];
        if (values.length < minimum || values.length > maximum) {
            throw syntaxError(
                minimum === 2
                    ? `${name} braucht zwei Zahlen: ${name}(12; 18)`
                    : `${name} nimmt nur ein Argument`,
            );
        }
        return { type: 'call', name, values };
    }

    /** Ohne Klammern gilt eine Funktion nur für den nächsten Operanden: √16+9 = 13 */
    #plainArgument(): Expression {
        const token = this.#takeOperator('+', '-');
        if (token === null) return this.#operand();
        const operand = this.#nested(() => this.#plainArgument());
        return token.operator === '-' ? { type: 'negate', operand } : operand;
    }

    /** Liest nach der öffnenden Klammer bis einschließlich der schließenden. */
    #list(): Expression[] {
        const bars = this.#openBars;
        this.#openBars = 0;
        const values = [this.#nested(() => this.#sum())];
        for (;;) {
            const token = this.#peek();
            if (token === undefined) throw incomplete();
            this.#position += 1;
            if (token.type === 'separator') values.push(this.#nested(() => this.#sum()));
            else if (token.type === 'paren' && token.value === ')') break;
            else throw syntaxError('Operator fehlt');
        }
        this.#openBars = bars;
        return values;
    }
}

const isPair = (name: FunctionName): boolean => name === 'ggT' || name === 'kgV';

export function parseExpression(source: string): Expression {
    const tokens = tokenize(source);
    if (tokens.length === 0) throw incomplete();
    return new Parser(tokens).parse();
}

function childrenOf(expression: Expression): readonly Expression[] {
    switch (expression.type) {
        case 'group':
            return [expression.body];
        case 'negate':
        case 'postfix':
            return [expression.operand];
        case 'binary':
            return [expression.left, expression.right];
        case 'call':
            return expression.values;
        case 'angle':
        case 'ans':
        case 'constant':
        case 'number':
        case 'variable':
            return [];
    }
}

/** Der Ausdruck und alle Teile darin, von außen nach innen und von links nach rechts */
export const partsOf = (expression: Expression): readonly Expression[] => [
    expression,
    ...childrenOf(expression).flatMap(partsOf),
];

/** Namen der Variablen in der Reihenfolge ihres Auftretens */
export const variablesOf = (expression: Expression): string[] => [
    ...new Set(partsOf(expression).flatMap((part) => (part.type === 'variable' ? part.name : []))),
];
