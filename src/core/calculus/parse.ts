import { CalculatorError, inputError, undefinedValue } from '../errors.ts';
import { rational } from '../exact/rational.ts';
import type { AngleLiteral, BinaryOperator, FunctionName } from '../expression/tokenizer.ts';
import { hasVariable, parseFunctionTerm, partsOf, type Expression } from '../expression/parser.ts';
import {
    applyBinary,
    applyFunction,
    applyPostfix,
    revealWhole,
    termOfNumber,
    toRadianTerm,
} from '../standard/exact.ts';
import { NotExact } from '../standard/formula.ts';
import { undecidable } from './precise.ts';
import {
    call,
    E,
    exp,
    fraction,
    HALF,
    integer,
    isInteger,
    isNonNegative,
    isOne,
    isPositive,
    isPositiveConstant,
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
    type Term,
} from './term.ts';
import { storedTerm, type Value } from './value.ts';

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

const ANGLE_UNIT = 'RAD';
const DECIMAL_BASE = integer(10);
const THIRD = fraction(1, 3);

function termOfAngle({ degrees, minutes, seconds }: AngleLiteral): Term {
    const parts = [degrees, minutes, seconds].map((text, index) =>
        product(termOfNumber(text), number(rational(1n, 60n ** BigInt(index)))),
    );
    return toRadianTerm(sum(...parts), 'DEG');
}

function termOfAns(ans: Value | null): Term {
    const term = ans === null ? null : storedTerm(ans);
    if (term !== null) return term;
    throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
}

/** Umkehrfunktionen der Hyperbelfunktionen als Logarithmus */
function areaFunction(name: 'acosh' | 'asinh' | 'atanh', u: Term): Term {
    const square = power(u, TWO);
    switch (name) {
        case 'asinh':
            return call('ln', sum(u, squareRoot(sum(square, ONE))));
        case 'acosh':
            return call('ln', sum(u, squareRoot(subtract(square, ONE))));
        case 'atanh':
            return product(HALF, call('ln', quotient(sum(ONE, u), subtract(ONE, u))));
    }
}

/** Baut aus dem gelesenen Ausdruck einen Term in x und sammelt dabei seine Bedingungen. */
class Builder {
    readonly #ans: Value | null;
    readonly #conditions = new Map<string, Condition>();

    constructor(ans: Value | null) {
        this.#ans = ans;
    }

    get conditions(): readonly Condition[] {
        return [...this.#conditions.values()];
    }

    #require(kind: Condition['kind'], term: Term): void {
        // Ein positives Argument des Arkussinus kann immer noch größer als 1 sein.
        if (term.isConstant || (kind !== 'unit' && isPositive(term))) return;
        this.#conditions.set(`${kind} ${term.key}`, { kind, term });
    }

    build(expression: Expression): Term {
        switch (expression.type) {
            case 'number':
                return termOfNumber(expression.text);
            case 'angle':
                return termOfAngle(expression);
            case 'constant':
                return expression.name === 'e' ? E : PI;
            case 'variable':
                return X;
            case 'ans':
                return termOfAns(this.#ans);
            case 'group':
                return this.build(expression.body);
            case 'negate':
                return negate(this.build(expression.operand));
            case 'binary':
                return this.#combine(expression);
            case 'postfix':
                return this.#appendix(expression);
            case 'call':
                return this.#call(
                    expression.name,
                    expression.values.map((value) => this.build(value)),
                );
        }
    }

    #combine(expression: Extract<Expression, { readonly type: 'binary' }>): Term {
        const { operator, left, right } = expression;
        switch (operator) {
            case '+':
            case '-':
                return this.#sum(expression);
            case '×':
                return product(this.build(left), this.build(right));
            case '÷': {
                const [dividend, divisor] = [this.build(left), this.build(right)];
                this.#require('nonzero', divisor);
                return quotient(dividend, divisor);
            }
            case '^':
                return this.#raise(this.build(left), this.build(right));
            case 'mod':
            case 'nCr':
            case 'nPr':
                return this.#count(operator, this.build(left), this.build(right));
        }
    }

    /** Addiert die ganze Kette auf einmal, statt sie nach jedem Summanden neu zu ordnen. */
    #sum(expression: Expression): Term {
        const summands: (readonly [part: Expression, isNegative: boolean])[] = [];
        let rest = expression;
        while (rest.type === 'binary' && (rest.operator === '+' || rest.operator === '-')) {
            summands.push([rest.right, rest.operator === '-']);
            rest = rest.left;
        }
        summands.push([rest, false]);
        return sum(
            ...summands.reverse().map(([part, isNegative]) => {
                const term = this.build(part);
                return isNegative ? negate(term) : term;
            }),
        );
    }

    #raise(base: Term, given: Term): Term {
        // lg 2 + lg 5 + 4 ist 5, und x⁵ hat auch für x < 0 einen Wert.
        const exponent = base.isConstant ? given : revealWhole(given);
        const isPlus = isPositiveConstant(exponent);
        if (isInteger(exponent)) {
            if (!isPlus) this.#require('nonzero', base);
        } else {
            this.#require(isPlus ? 'nonnegative' : 'positive', base);
        }
        return power(base, exponent);
    }

    /** Teilerrest und Auswahlen gibt es nur für feste Zahlen, sonst fehlt eine Ableitung. */
    #count(operator: BinaryOperator & ('mod' | 'nCr' | 'nPr'), left: Term, right: Term): Term {
        if (left.isConstant && right.isConstant) {
            const message = `${operator} nur für ganze Zahlen ≥ 0`;
            return decide(
                () => applyBinary(operator, left, right),
                operator === 'mod' ? null : message,
            );
        }
        if (operator === 'mod') throw notDifferentiable(operator);
        throw undefinedValue(`${operator} nur für ganze Zahlen ≥ 0`);
    }

    #appendix(expression: Extract<Expression, { readonly type: 'postfix' }>): Term {
        const operand = this.build(expression.operand);
        const { operator } = expression;
        if (operator !== '!') return applyPostfix(operator, operand, ANGLE_UNIT);
        const message = 'Fakultät nur für ganze Zahlen ≥ 0';
        if (!operand.isConstant) throw undefinedValue(message);
        return decide(() => applyPostfix(operator, operand, ANGLE_UNIT), message);
    }

    #call(name: FunctionName, values: readonly Term[]): Term {
        const [u = ONE, base = DECIMAL_BASE] = values;
        switch (name) {
            case 'C':
            case 'S':
            case 'Si':
            case 'abs':
            case 'atan':
            case 'cos':
            case 'cosh':
            case 'erf':
            case 'erfi':
            case 'sin':
            case 'sinh':
            case 'tanh':
                return call(name, u);
            case 'Ci':
            case 'ln':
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
            case '√':
                this.#require('nonnegative', u);
                return squareRoot(u);
            case 'log':
                return this.#logarithm(u, base);
            case 'asinh':
                return areaFunction(name, u);
            case 'acosh':
                this.#require('nonnegative', subtract(u, ONE));
                return areaFunction(name, u);
            case 'atanh':
                this.#require('positive', subtract(ONE, power(u, TWO)));
                return areaFunction(name, u);
            case '∛':
                // Für negative Werte wäre x^(1/3) nicht definiert, die Kubikwurzel aber schon.
                if (!u.isConstant && isNonNegative(u)) return this.#raise(u, THIRD);
                return this.#constantCall(name, values);
            case 'ceil':
            case 'floor':
            case 'ggT':
            case 'kgV':
            case 'max':
            case 'min':
            case 'round':
            case 'sign':
                return this.#constantCall(name, values);
        }
    }

    #logarithm(u: Term, base: Term): Term {
        if (isOne(base)) {
            throw undefinedValue('Logarithmus zur Basis 1 ist nicht definiert');
        }
        this.#require('positive', u);
        this.#require('positive', base);
        const divisor = call('ln', base);
        this.#require('nonzero', divisor);
        return quotient(call('ln', u), divisor);
    }

    /** Funktionen ohne Ableitungsregel; feste Zahlen setzen sie trotzdem exakt um. */
    #constantCall(name: FunctionName, values: readonly Term[]): Term {
        const message = `${name} nur für ganze Zahlen`;
        const isWhole = name === 'ggT' || name === 'kgV';
        if (values.every(({ isConstant }) => isConstant)) {
            return decide(() => applyFunction(name, values, ANGLE_UNIT), isWhole ? message : null);
        }
        if (isWhole) throw undefinedValue(message);
        if (name === '∛') {
            const hint = 'für x ≥ 0 etwa als x^(1/3)';
            throw inputError(`∛ steht hier nur für Werte ≥ 0, ${hint}`);
        }
        throw notDifferentiable(name);
    }
}

const notDifferentiable = (name: string): CalculatorError =>
    inputError(`${name} ist nicht differenzierbar und hier nicht erlaubt`);

/** Rechnung mit festen Zahlen; irrationale Werte sind beweisbar nicht ganz. */
function decide(compute: () => Term, notWhole: string | null): Term {
    try {
        return compute();
    } catch (error) {
        if (!(error instanceof NotExact)) throw error;
        throw notWhole === null ? undecidable() : undefinedValue(notWhole);
    }
}

/** Funktionen ohne Ableitungsregel, soweit sie von x abhängen */
const WITHOUT_DERIVATIVE: ReadonlySet<BinaryOperator | FunctionName> = new Set<
    BinaryOperator | FunctionName
>(['ceil', 'floor', 'max', 'min', 'mod', 'round', 'sign', '∛']);

/** Ob der Ausdruck lesbar bleibt, wenn es keinen exakten Term gibt: Für floor(x) genügen Zahlen. */
export const isNumericallyReadable = (expression: Expression): boolean =>
    partsOf(expression).some((part) => {
        const isStep =
            (part.type === 'call' && WITHOUT_DERIVATIVE.has(part.name)) ||
            (part.type === 'binary' && WITHOUT_DERIVATIVE.has(part.operator));
        return isStep && hasVariable(part);
    });

/** Baut den exakten Term; wirft, wenn es für die Funktion keine Ableitung gibt. */
export function buildFunction(expression: Expression, ans: Value | null = null): ParsedFunction {
    const builder = new Builder(ans);
    const term = builder.build(expression);
    return { term, conditions: builder.conditions };
}

/** Liest einen Funktionsterm in x. */
export function parseFunction(source: string, ans: Value | null = null): ParsedFunction {
    return buildFunction(parseFunctionTerm(source).expression, ans);
}

/** Liest eine Zahl wie `π/2` oder `√2`. */
export function parseConstant(source: string, name: string, ans: Value | null = null): Term {
    const { term } = parseFunction(source, ans);
    if (!term.isConstant) throw inputError(`${name} darf kein x enthalten`);
    return term;
}

/** Liest eine Integrationsgrenze; auch `∞`, `inf` und `unendlich` sind erlaubt. */
export function parseBound(source: string, name: string, ans: Value | null = null): Bound {
    const match = /^\s*([+\-−–]?)\s*(?:∞|inf(?:inity)?|unendlich|oo)\s*$/i.exec(source);
    if (match !== null) return match[1] === '' || match[1] === '+' ? '∞' : '-∞';
    return parseConstant(source, name, ans);
}
