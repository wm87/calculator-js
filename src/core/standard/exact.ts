import { valueOf } from '../calculus/numeric.ts';
import { costOf, simplify } from '../calculus/simplify.ts';
import {
    call,
    constantValue,
    E,
    exp,
    expand,
    fraction,
    integer,
    isInteger,
    isNumber,
    isZero,
    mapChildren,
    negate,
    number,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    squareRoot,
    subtract,
    sum,
    TWO,
    type NumberTerm,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import {
    absolute,
    greatestCommonDivisor,
    leastCommonMultiple,
    parseRational,
    rational,
    type Rational,
} from '../exact/rational.ts';
import {
    evaluateExpression,
    missingAns,
    missingVariable,
    UNDEFINED_RESULT,
    type AngleUnit,
} from '../expression/evaluator.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from '../expression/tokenizer.ts';

export interface Environment {
    readonly angleUnit: AngleUnit;
    readonly ans: Value | null;
    readonly variables: ReadonlyMap<string, Value>;
}

/** Für den Ausdruck gibt es keine exakte Rechnung, etwa bei round(π·10⁹). */
class NotExact extends Error {}

const MAX_FACTORIAL = 1000n;
const MAX_CHOICE = 2000n;
/** Logarithmen werden bis zu diesem Nenner als Bruch erkannt: log(√1000) = 3/2 */
const MAX_LOGARITHM_DENOMINATOR = 6;
const MAX_TIDY_COST = 24;
/** Eine Einheit des Winkelmaßes im Bogenmaß */
const UNIT_ANGLE: Readonly<Record<AngleUnit, Term>> = {
    DEG: product(fraction(1, 180), PI),
    RAD: integer(1),
    GON: product(fraction(1, 200), PI),
};

export const toRadianTerm = (term: Term, unit: AngleUnit): Term => product(term, UNIT_ANGLE[unit]);
export const fromRadianTerm = (term: Term, unit: AngleUnit): Term =>
    quotient(term, UNIT_ANGLE[unit]);

/** Rundung nach unten für Brüche */
export function floorOf({ n, d }: Rational): bigint {
    const whole = n / d;
    return n < 0n && n % d !== 0n ? whole - 1n : whole;
}

function requireRational(term: Term): Rational {
    if (!isNumber(term)) throw new NotExact();
    return term.value;
}

function requireInteger(term: Term): bigint {
    const { n, d } = requireRational(term);
    if (d !== 1n) throw new NotExact();
    return n;
}

function factorial(n: bigint): bigint {
    if (n < 0n || n > MAX_FACTORIAL) throw new NotExact();
    let result = 1n;
    for (let factor = 2n; factor <= n; factor += 1n) result *= factor;
    return result;
}

function arrangements(operator: 'nCr' | 'nPr', n: bigint, k: bigint): bigint {
    if (n < 0n || k < 0n) throw new NotExact();
    if (k > n) return 0n;
    const count = operator === 'nCr' && n - k < k ? n - k : k;
    if (count > MAX_CHOICE) throw new NotExact();
    let result = 1n;
    for (let step = 1n; step <= count; step += 1n) {
        result *= n - count + step;
        if (operator === 'nCr') result /= step;
    }
    return result;
}

/** Rundet auch irrationale Werte, wenn sie nicht zu nah an einer Grenze liegen. */
function roundExactly(name: 'ceil' | 'floor' | 'round', term: Term): Term {
    const half: Rational = { n: 1n, d: 2n };
    if (isNumber(term)) {
        const { value } = term;
        if (name === 'floor') return integer(floorOf(value));
        if (name === 'ceil') return integer(-floorOf({ n: -value.n, d: value.d }));
        const magnitude = { n: absolute(value.n), d: value.d };
        const rounded = floorOf(
            rational(magnitude.n * half.d + half.n * magnitude.d, magnitude.d * half.d),
        );
        return integer(value.n < 0n ? -rounded : rounded);
    }
    const value = constantValue(term);
    const shifted = name === 'round' ? Math.abs(value) + 0.5 : value;
    const isSafe = Math.abs(value) < 1e9 && Math.abs(shifted - Math.round(shifted)) > 1e-6;
    if (!isSafe) throw new NotExact();
    if (name === 'round') return integer(Math.sign(value) * Math.floor(shifted));
    return integer(name === 'floor' ? Math.floor(value) : Math.ceil(value));
}

/** Logarithmus; Potenzen der Basis ergeben einen Bruch: log(1000) = 3, log(8; 4) = 3/2 */
function logarithm(value: Term, base: Term): Term {
    const size = constantValue(value);
    if (!(size > 0)) throw new NotExact();
    const estimate = Math.log(size) / Math.log(constantValue(base));
    if (isNumber(value) && isNumber(base) && Math.abs(estimate) < 1000) {
        for (let d = 1; d <= MAX_LOGARITHM_DENOMINATOR; d += 1) {
            const n = Math.round(estimate * d);
            if (Math.abs(estimate * d - n) > 1e-9 * Math.max(1, Math.abs(estimate))) continue;
            const isEqual = power(base, integer(n)).key === power(value, integer(d)).key;
            if (isEqual) return fraction(n, d);
        }
    }
    return quotient(call('ln', value), call('ln', base));
}

/** Kubikwurzel auch für negative Zahlen: ∛−8 = −2 */
function cubeRoot(term: Term): Term {
    const third = fraction(1, 3);
    return constantValue(term) < 0 ? negate(power(negate(term), third)) : power(term, third);
}

function applyFunction(name: FunctionName, values: readonly Term[], unit: AngleUnit): Term {
    const [value, second] = values;
    if (value === undefined) throw new NotExact();
    switch (name) {
        case 'sin':
        case 'cos':
        case 'tan':
            return call(name, toRadianTerm(value, unit));
        case 'cot': {
            const angle = toRadianTerm(value, unit);
            return quotient(call('cos', angle), call('sin', angle));
        }
        case 'sec':
            return reciprocal(call('cos', toRadianTerm(value, unit)));
        case 'csc':
            return reciprocal(call('sin', toRadianTerm(value, unit)));
        case 'asin':
        case 'acos':
        case 'atan':
            return fromRadianTerm(call(name, value), unit);
        case 'sinh':
        case 'cosh':
        case 'tanh':
        case 'abs':
            return call(name, value);
        case 'ln':
            return call('ln', value);
        case 'log':
            return logarithm(value, second ?? integer(10));
        case 'log2':
            return logarithm(value, TWO);
        case 'exp':
            return exp(value);
        case '√':
            return squareRoot(value);
        case '∛':
            return cubeRoot(value);
        case 'floor':
        case 'ceil':
        case 'round':
            return roundExactly(name, value);
        case 'ggT':
        case 'kgV': {
            const [a, b] = [requireInteger(value), requireInteger(second ?? value)];
            if (name === 'ggT') return integer(greatestCommonDivisor(a, b));
            return a === 0n || b === 0n ? integer(0) : integer(absolute(leastCommonMultiple(a, b)));
        }
        case 'asinh':
        case 'acosh':
        case 'atanh':
            throw new NotExact();
    }
}

function applyBinary(operator: BinaryOperator, left: Term, right: Term): Term {
    switch (operator) {
        case '+':
            return sum(left, right);
        case '-':
            return subtract(left, right);
        case '×':
            return product(left, right);
        case '÷':
            return quotient(left, right);
        case '^':
            return power(left, right);
        case 'mod': {
            const [a, b] = [requireRational(left), requireRational(right)];
            if (b.n === 0n) throw new NotExact();
            const count = floorOf(rational(a.n * b.d, a.d * b.n));
            return subtract(left, product(integer(count), right));
        }
        case 'nCr':
        case 'nPr':
            return integer(arrangements(operator, requireInteger(left), requireInteger(right)));
    }
}

const degreesIn = (degrees: Term, unit: AngleUnit): Term =>
    fromRadianTerm(toRadianTerm(degrees, 'DEG'), unit);

function applyPostfix(operator: PostfixOperator, operand: Term, unit: AngleUnit): Term {
    switch (operator) {
        case '°':
            return degreesIn(operand, unit);
        case '!':
            return integer(factorial(requireInteger(operand)));
        case '%':
            return product(operand, fraction(1, 100));
        case '²':
            return power(operand, TWO);
        case '³':
            return power(operand, integer(3));
    }
}

function requireExact(value: Value): Term {
    if (value.exact === null) throw new NotExact();
    return value.exact;
}

/** Baut den exakten Term; `lookUp` liefert schon bekannte Teile des Rechenwegs. */
export function toTerm(
    expression: Expression,
    environment: Environment,
    lookUp: (part: Expression) => Term | undefined = () => undefined,
): Term {
    const known = lookUp(expression);
    if (known !== undefined) return known;
    const convert = (part: Expression): Term => toTerm(part, environment, lookUp);
    switch (expression.type) {
        case 'number': {
            const value = parseRational(expression.text);
            if (value === null) throw new NotExact();
            return number(value);
        }
        case 'angle': {
            const parts = [expression.degrees, expression.minutes, expression.seconds];
            const degrees = parts.map((part, index) => {
                const value = parseRational(part);
                if (value === null) throw new NotExact();
                return number(rational(value.n, value.d * 60n ** BigInt(index)));
            });
            return degreesIn(sum(...degrees), environment.angleUnit);
        }
        case 'constant':
            return expression.name === 'e' ? E : PI;
        case 'ans':
            if (environment.ans === null) throw missingAns();
            return requireExact(environment.ans);
        case 'variable': {
            const value = environment.variables.get(expression.name);
            if (value === undefined) throw missingVariable(expression.name);
            return requireExact(value);
        }
        case 'group':
            return convert(expression.body);
        case 'negate':
            return negate(convert(expression.operand));
        case 'binary':
            return applyBinary(
                expression.operator,
                convert(expression.left),
                convert(expression.right),
            );
        case 'postfix':
            return applyPostfix(
                expression.operator,
                convert(expression.operand),
                environment.angleUnit,
            );
        case 'call':
            return applyFunction(
                expression.name,
                expression.values.map(convert),
                environment.angleUnit,
            );
    }
}

/** Macht Nenner mit Wurzeln rational: 1/(√2 + 1) = √2 − 1 */
function rationalizeDenominators(term: Term): Term {
    const inner = mapChildren(term, rationalizeDenominators);
    if (inner.type !== 'power' || !isInteger(inner.exponent) || inner.exponent.value.n >= 0n) {
        return inner;
    }
    const { base, exponent } = inner;
    if (base.type !== 'sum' || base.terms.length !== 2) return inner;
    const [a, b] = base.terms;
    if (a === undefined || b === undefined) return inner;
    const norm = subtract(power(a, TWO), power(b, TWO));
    if (!isNumber(norm) || isZero(norm)) return inner;
    return power(quotient(subtract(a, b), norm), negate(exponent));
}

/** Kürzeste Form eines konstanten Terms, auch ausmultipliziert: (√2 + 1)³ = 5·√2 + 7 */
export function tidy(term: Term): Term {
    const simple = simplify(term);
    if (isNumber(simple) || costOf(simple) > MAX_TIDY_COST) return simple;
    const candidates: Term[] = [simple];
    const rationalized = rationalizeDenominators(simple);
    for (const candidate of [rationalized, expand(rationalized)]) {
        candidates.push(simplify(candidate));
    }
    return candidates.reduce((best, candidate) =>
        costOf(candidate) <= costOf(best) ? candidate : best,
    );
}

const isUnavailable = (error: unknown): boolean =>
    error instanceof NotExact || error instanceof CalculatorError;

function exactOrNull(compute: () => Term): Term | null {
    try {
        return compute();
    } catch (error) {
        if (isUnavailable(error)) return null;
        throw error;
    }
}

function agrees(exact: number, numeric: number): boolean {
    return Math.abs(exact - numeric) <= 1e-9 * Math.max(1e-3, Math.abs(exact), Math.abs(numeric));
}

const isRational = (term: Term | null): term is NumberTerm => term !== null && isNumber(term);

/** Exakter Wert zu einem bekannten Zahlenwert, sofern er sich bilden lässt und dazu passt */
export function withExact(value: number, build: () => Term): Value {
    const exact = exactOrNull(() => tidy(build()));
    if (exact?.isConstant !== true) return { value, exact: null };
    const precise = valueOf(exact);
    return agrees(precise, value) ? { value: precise, exact } : { value, exact: null };
}

/**
 * Rechnet exakt und zur Kontrolle mit Gleitkommazahlen. Ein exaktes Ergebnis, das nicht zur
 * numerischen Rechnung passt, wird verworfen.
 */
export function evaluateExactly(
    expression: Expression,
    environment: Environment,
    lookUp?: (part: Expression) => Term | undefined,
): Value {
    const exact = exactOrNull(() => tidy(toTerm(expression, environment, lookUp)));
    let value: number;
    try {
        value = evaluateExpression(expression, {
            angleUnit: environment.angleUnit,
            ans: environment.ans?.value ?? null,
            variables: new Map(
                [...environment.variables].map(([name, stored]) => [name, stored.value]),
            ),
        });
    } catch (error) {
        // 200! und 200!÷198! sprengen die Gleitkommazahlen, exakt sind sie kein Problem.
        const isTooLarge =
            error instanceof CalculatorError &&
            (error.code === 'overflow' || error.message === UNDEFINED_RESULT);
        if (isTooLarge && isRational(exact)) return { value: valueOf(exact), exact };
        throw error;
    }
    if (exact === null) return { value, exact };
    const precise = valueOf(exact);
    return agrees(precise, value) ? { value: precise, exact } : { value, exact: null };
}
