import { isProvablyZero } from '../calculus/identity.ts';
import {
    areDistinct,
    certainFloor,
    certainSign,
    isUndefined,
    isUnreachable,
    preciseDecimal,
    preciseValue,
    undecidable,
    valueAt,
    type Formula,
} from '../calculus/precise.ts';
import { costOf, simplify } from '../calculus/simplify.ts';
import {
    call,
    E,
    exp,
    expand,
    factorsOf,
    fraction,
    HALF,
    integer,
    isFunction,
    isInteger,
    isNumber,
    isOne,
    isPositiveConstant,
    isZero,
    mapChildren,
    negate,
    number,
    ONE,
    PI,
    power,
    product,
    quotient,
    reciprocal,
    splitPower,
    squareRoot,
    subtermsOf,
    subtract,
    sum,
    TWO,
    ZERO,
    type Term,
} from '../calculus/term.ts';
import { fromTerm, type Value } from '../calculus/value.ts';
import { CalculatorError, undefinedValue } from '../errors.ts';
import { bitLength, parseRational, rational, type Rational } from '../exact/rational.ts';
import {
    evaluateExpression,
    missingAns,
    missingVariable,
    UNDEFINED_RESULT,
    type AngleUnit,
} from '../expression/evaluator.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from '../expression/tokenizer.ts';
import { arrangements, commonMeasure, factorial, needsIntegers } from './counting.ts';
import {
    floorOfFormula,
    formulaOf,
    formulaOfValue,
    NotExact,
    roundForStorage,
    UNIT_ANGLE,
    wholeOf,
    type Evaluation,
    type Rounding,
} from './formula.ts';

export interface Environment {
    readonly angleUnit: AngleUnit;
    readonly ans: Evaluation | null;
    readonly variables: ReadonlyMap<string, Evaluation>;
}

/** Schon bekannte Teile eines Ausdrucks */
type LookUp = (part: Expression) => Term | undefined;

const outOfRange = (message: string): CalculatorError => new CalculatorError('overflow', message);

/** Logarithmen werden bis zu diesem Nenner als Bruch erkannt: log(√1000) = 3/2 */
const MAX_LOGARITHM_DENOMINATOR = 6;
const MAX_TIDY_COST = 24;
/** Rund 60000 Ziffern; länger dauerte schon das Aufschreiben spürbar. */
const MAX_PRODUCT_BITS = 200_000;

export const toRadianTerm = (term: Term, unit: AngleUnit): Term => product(term, UNIT_ANGLE[unit]);
export const fromRadianTerm = (term: Term, unit: AngleUnit): Term =>
    quotient(term, UNIT_ANGLE[unit]);

/** Rundung nach unten für Brüche */
export function floorOf({ n, d }: Rational): bigint {
    const whole = n / d;
    return n < 0n && n % d !== 0n ? whole - 1n : whole;
}

/**
 * Ob eine Summe von Winkeln wie arctan 2 + arctan ½ − π/2 null ist. Dafür muss sie nah an null liegen
 * und ihr Sinus null sein.
 */
function isZeroAngle(term: Term): boolean {
    const hasInverse = subtermsOf(term).some((part) => isFunction(part, 'acos', 'asin', 'atan'));
    if (!hasInverse || valueAt(term, 0, 'quick') !== 0) return false;
    return factorsOf(simplify(term)).some(
        (factor) =>
            factor.type === 'sum' &&
            valueAt(factor, 0, 'quick') === 0 &&
            isProvablyZero(call('sin', factor)),
    );
}

/** Ob ein Term beweisbar null ist, ohne so auszusehen, wie ln 6 − ln 2 − ln 3 */
export function isHiddenZero(term: Term): boolean {
    if (!term.isConstant || isNumber(term)) return false;
    const sign = certainSign(term);
    if (sign !== null || isUndefined(term)) return sign === 0;
    return isProvablyZero(term) || isZeroAngle(term);
}

/**
 * Macht verborgene ganze Zahlen sichtbar: lg 2 + lg 5 ist 1. Wo davon abhängt, ob es ein Ergebnis
 * gibt, genügt keine Näherung, etwa bei √(lg 2 + lg 5 − 1) oder (−8)^(lg 2 + lg 5).
 */
export function revealWhole(term: Term): Term {
    if (!term.isConstant || isNumber(term)) return term;
    if (isHiddenZero(term)) return ZERO;
    const { value } = preciseValue(term);
    if (!Number.isSafeInteger(value)) return term;
    const whole = integer(value);
    return isHiddenZero(subtract(term, whole)) ? whole : term;
}

/** Ob feststeht, dass die Zahl ganz ist oder dass sie es nicht ist */
export function isKnownWholeOrNot(term: Term): boolean {
    const revealed = revealWhole(term);
    if (isNumber(revealed)) return true;
    const floor = certainFloor(revealed);
    return floor !== null && certainSign(subtract(revealed, integer(floor))) === 1;
}

/** Ob das Vorzeichen feststeht, notfalls an den Teilen: e^(−10^400) ist auch ohne Zahlenwert positiv. */
export function hasKnownSign(term: Term): boolean {
    if (certainSign(term) !== null) return true;
    if (term.type === 'product') return term.factors.every(hasKnownSign);
    return term.type === 'power' && isPositiveConstant(term.base);
}

/**
 * Zahl, von deren Vorzeichen abhängt, ob es ein Ergebnis gibt. Bleibt es offen, darf auch nichts sie
 * verdecken: 0/(ln(cosh 1 + sinh 1) − 1) ist nicht 0, denn der Nenner ist in Wahrheit null.
 */
function requireSign(term: Term): Term {
    const revealed = revealWhole(term);
    if (!revealed.isConstant || hasKnownSign(revealed)) return revealed;
    // Was keinen Wert hat oder zu groß ist, bekommt später seine eigene Meldung.
    if (isUndefined(revealed) || isUnreachable(revealed)) return revealed;
    throw undecidable();
}

/** Potenz, von der jede Wurzel einen Wert hat; |u| hat immer eine, und so steht hier auch √(u²). */
function requireRoots(root: Term): Term {
    for (const [base, exponent] of factorsOf(root).map(splitPower)) {
        if (!isInteger(exponent) && !isFunction(base, 'abs')) requireSign(base);
    }
    return root;
}

/** Vielfache von π/24 lassen sich lesen und kommen als Summe von Arkuswerten vor. */
const ANGLE_PARTS = 24;

/** Macht im Bogenmaß besondere Winkel sichtbar: arctan 2 + arctan ½ ist π/2. */
function revealAngle(term: Term): Term {
    if (!term.isConstant || isNumber(term)) return term;
    const { value } = preciseValue(quotient(product(integer(ANGLE_PARTS), term), PI));
    if (!Number.isSafeInteger(value)) return term;
    const angle = product(fraction(value, ANGLE_PARTS), PI);
    return isZeroAngle(subtract(term, angle)) ? angle : term;
}

/** Ganze Zahl; was beweisbar keine passende ist, bekommt die Meldung. */
function requireInteger(term: Term, message: string, minimum?: bigint): bigint {
    if (!term.isConstant) throw new NotExact();
    return wholeOf(revealWhole(term), message, minimum);
}

function floorOfTerm(term: Term): bigint {
    if (!term.isConstant) throw new NotExact();
    return floorOfFormula(revealWhole(term));
}

function roundExactly(name: Rounding, term: Term): Term {
    if (name === 'floor') return integer(floorOfTerm(term));
    if (name === 'ceil') return integer(-floorOfTerm(negate(term)));
    // Kaufmännisch, also symmetrisch zur Null: −2,5 wird zu −3.
    return certainSign(term) === -1
        ? integer(-floorOfTerm(subtract(HALF, term)))
        : integer(floorOfTerm(sum(term, HALF)));
}

/** Logarithmus; Potenzen der Basis ergeben einen Bruch: log(1000) = 3, log(8; 4) = 3/2 */
function logarithm(value: Term, base: Term): Term {
    if (certainSign(value) === null) throw new NotExact();
    if (isOne(base)) throw undefinedValue('Logarithmus zur Basis 1 ist nicht definiert');
    const result = quotient(call('ln', value), requireSign(call('ln', base)));
    if (!isNumber(value) || !isNumber(base) || isNumber(result)) return result;
    const { value: estimate } = preciseValue(result);
    // Auch `NaN`: Der Logarithmus einer Basis dicht bei 1 kann offen bleiben.
    if (!(Math.abs(estimate) < 1000)) return result;
    for (let d = 1; d <= MAX_LOGARITHM_DENOMINATOR; d += 1) {
        const n = Math.round(estimate * d);
        if (Math.abs(estimate * d - n) > 1e-9 * Math.max(1, Math.abs(estimate))) continue;
        if (power(base, integer(n)).key === power(value, integer(d)).key) return fraction(n, d);
    }
    return result;
}

/** Kubikwurzel auch für negative Zahlen: ∛−8 = −2 */
function cubeRoot(term: Term): Term {
    const third = fraction(1, 3);
    return certainSign(term) === -1 ? negate(power(negate(term), third)) : power(term, third);
}

/** Größter oder kleinster Wert; eine Reihenfolge gilt nur, wenn sie bewiesen ist. */
function extremeOf(name: 'max' | 'min', values: readonly Term[]): Term {
    return values.reduce((best, value) => {
        const difference = subtract(value, best);
        const order = difference.isConstant ? certainSign(revealWhole(difference)) : null;
        if (order === null) throw new NotExact();
        return order === (name === 'max' ? 1 : -1) ? value : best;
    });
}

function signOf(value: Term): Term {
    const sign = value.isConstant ? certainSign(revealWhole(value)) : null;
    if (sign === null) throw new NotExact();
    return integer(sign);
}

/** Eine negative Basis braucht einen ganzen Exponenten; ob er das ist, zeigt erst sein Wert. */
function raise(base: Term, exponent: Term): Term {
    const isOpen = exponent.isConstant && !isNumber(exponent);
    if (isOpen && certainSign(base) === -1) throw new NotExact();
    // Nur mit einer natürlichen Zahl im Exponenten hat jede Basis eine Potenz.
    if (!exponent.isConstant || (isInteger(exponent) && isPositiveConstant(exponent))) {
        return power(base, exponent);
    }
    if (isPositiveConstant(exponent)) return requireRoots(power(base, exponent));
    return power(requireSign(base), exponent);
}

export function applyFunction(name: FunctionName, values: readonly Term[], unit: AngleUnit): Term {
    const [value, second] = values;
    if (value === undefined) throw new NotExact();
    const angle = (): Term => toRadianTerm(revealWhole(value), unit);
    switch (name) {
        case 'sin':
        case 'cos':
            return call(name, angle());
        case 'tan': {
            const cosine = call('cos', angle());
            // arctan 2 + arctan ½ ist ein rechter Winkel, sieht aber nicht so aus.
            if (isHiddenZero(cosine)) throw undefinedValue(UNDEFINED_RESULT);
            requireSign(cosine);
            return call(name, angle());
        }
        case 'cot':
            return quotient(call('cos', angle()), requireSign(call('sin', angle())));
        case 'sec':
            return reciprocal(requireSign(call('cos', angle())));
        case 'csc':
            return reciprocal(requireSign(call('sin', angle())));
        case 'asin':
        case 'acos': {
            const ratio = revealWhole(value);
            for (const distance of [subtract(ONE, ratio), sum(ONE, ratio)]) requireSign(distance);
            return fromRadianTerm(call(name, ratio), unit);
        }
        case 'atan':
            return fromRadianTerm(call(name, value), unit);
        case 'sinh':
        case 'cosh':
        case 'tanh':
        case 'abs':
            return call(name, value);
        case 'erf':
        case 'erfi':
        case 'Si':
        case 'Ci':
        case 'Ei':
        case 'S':
        case 'C':
            return call(name, value);
        case 'ln':
            return call('ln', requireSign(value));
        case 'log':
            return logarithm(revealWhole(value), revealWhole(second ?? integer(10)));
        case 'exp':
            return exp(value);
        case '√':
            return requireRoots(squareRoot(revealWhole(value)));
        case '∛':
            return cubeRoot(revealWhole(value));
        case 'floor':
        case 'ceil':
        case 'round':
            return roundExactly(name, value);
        case 'sign':
            return signOf(value);
        case 'max':
        case 'min':
            return extremeOf(name, values);
        case 'ggT':
        case 'kgV': {
            const message = needsIntegers(name, true);
            const [a, b] = [value, second ?? value].map((term) => requireInteger(term, message));
            if (a === undefined || b === undefined) throw new NotExact();
            return integer(commonMeasure(name, a, b));
        }
        case 'asinh':
        case 'acosh':
        case 'atanh':
            throw new NotExact();
    }
}

/** Ohne Grenze verdoppelte jedes weitere Ans×Ans die Zahl der Ziffern. */
function multiply(left: Term, right: Term): Term {
    const bits = [left, right].map((term) =>
        isNumber(term) ? bitLength(term.value.n) + bitLength(term.value.d) : 0,
    );
    if (bits.reduce((a, b) => a + b) > MAX_PRODUCT_BITS) throw outOfRange('Ergebnis zu groß');
    return product(left, right);
}

export function applyBinary(operator: BinaryOperator, left: Term, right: Term): Term {
    switch (operator) {
        case '+':
            return sum(left, right);
        case '-':
            return subtract(left, right);
        case '×':
            return multiply(left, right);
        case '÷':
            return quotient(left, requireSign(right));
        case '^':
            return raise(revealWhole(left), revealWhole(right));
        case 'mod':
            if (isZero(revealWhole(right))) throw undefinedValue('Modulo durch null');
            // Der Rest hat das Vorzeichen des Teilers: −7 mod 3 = 2.
            return subtract(left, product(integer(floorOfTerm(quotient(left, right))), right));
        case 'nCr':
        case 'nPr': {
            const message = needsIntegers(operator);
            const [n, k] = [requireInteger(left, message, 0n), requireInteger(right, message, 0n)];
            return integer(arrangements(operator, n, k));
        }
    }
}

const degreesIn = (degrees: Term, unit: AngleUnit): Term =>
    fromRadianTerm(toRadianTerm(degrees, 'DEG'), unit);

export function applyPostfix(operator: PostfixOperator, operand: Term, unit: AngleUnit): Term {
    switch (operator) {
        case '°':
            return degreesIn(operand, unit);
        case '!':
            return integer(factorial(requireInteger(operand, needsIntegers('Fakultät'), 0n)));
        case '%':
            return product(operand, fraction(1, 100));
    }
}

function lookUpValue(
    expression: Extract<Expression, { readonly type: 'ans' | 'variable' }>,
    { ans, variables }: Environment,
): Evaluation {
    if (expression.type === 'ans') {
        if (ans === null) throw missingAns();
        return ans;
    }
    const value = variables.get(expression.name);
    if (value === undefined) throw missingVariable(expression, variables);
    return value;
}

/** Liest eine Zahl; Exponenten mit mehr als drei Ziffern begrenzt erst deren Größe. */
export function termOfNumber(text: string): Term {
    const value = parseRational(text);
    if (value !== null) return number(value);
    const [mantissa = '', exponent = '0'] = text.split('E');
    const digits = parseRational(mantissa);
    if (digits === null) throw new NotExact();
    if (digits.n === 0n) return ZERO;
    const scale = valueOrNull(() => power(integer(10), integer(BigInt(exponent))));
    if (scale === null) {
        throw outOfRange(exponent.startsWith('-') ? 'Zahl zu klein' : 'Zahl zu groß');
    }
    return product(number(digits), scale);
}

/** Baut den exakten Term; `lookUp` liefert schon bekannte Teile des Rechenwegs. */
export function toTerm(
    expression: Expression,
    environment: Environment,
    lookUp: LookUp = () => undefined,
): Term {
    const known = lookUp(expression);
    if (known !== undefined) return known;
    const convert = (part: Expression): Term => toTerm(part, environment, lookUp);
    switch (expression.type) {
        case 'number':
            return termOfNumber(expression.text);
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
        case 'variable': {
            const { exact } = lookUpValue(expression, environment);
            if (exact === null) throw new NotExact();
            return exact;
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
    // Jeder Bruch für sich, bevor ein gemeinsamer Nenner entsteht: So hebt sich in
    // 1/(1 + √2) + 1/(√2 + √3) die Wurzel aus 2 weg.
    const separate = simplify(rationalizeDenominators(term));
    const whole = simplify(term);
    const simple = costOf(separate) < costOf(whole) ? separate : whole;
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

// --- Ungekürzte Formel ---------------------------------------------------------------------------

/** Rechnungen mit ganzzahligem Ergebnis oder ganzzahligen Argumenten */
const COUNTING: ReadonlySet<string> = new Set<BinaryOperator | FunctionName>([
    'ceil',
    'floor',
    'ggT',
    'kgV',
    'mod',
    'nCr',
    'nPr',
    'round',
    'sign',
]);

function isCounting(expression: Expression): boolean {
    if (expression.type === 'postfix') return expression.operator === '!';
    if (expression.type === 'binary') return COUNTING.has(expression.operator);
    return expression.type === 'call' && COUNTING.has(expression.name);
}

/** Probe auf den exakten Term; nur 3 mod 0.1 und Ähnliches ließe sich ungekürzt nicht entscheiden. */
function toRawFormula(expression: Expression, environment: Environment): Formula {
    if (isCounting(expression)) return toTerm(expression, environment);
    return buildFormula(expression, environment, (part) => toRawFormula(part, environment));
}

/** Formel für einen Ausdruck ohne exakten Term; seine Teile gehen exakt ein, soweit das geht. */
function toFormula(expression: Expression, environment: Environment): Formula {
    return buildFormula(expression, environment, (part) => {
        const exact = attempt(() => tidy(toTerm(part, environment)));
        if (exact instanceof CalculatorError && exact.code !== 'overflow') throw exact;
        return exact === null || exact instanceof CalculatorError
            ? toFormula(part, environment)
            : exact;
    });
}

/** Formel aus den Formeln der Teile; was keine Rechnung ist, geht als Term oder Speicherwert ein. */
export function buildFormula(
    expression: Expression,
    environment: Environment,
    convert: (part: Expression) => Formula,
): Formula {
    switch (expression.type) {
        case 'number':
        case 'angle':
        case 'constant':
            return toTerm(expression, environment);
        case 'ans':
        case 'variable':
            return formulaOfValue(lookUpValue(expression, environment));
        case 'binary':
        case 'call':
        case 'group':
        case 'negate':
        case 'postfix':
            return formulaOf(expression, environment.angleUnit, convert);
    }
}

// --- Auswerten -----------------------------------------------------------------------------------

/** Ergebnis einer Rechnung, die auch erwartet scheitern darf; `null` steht für „nicht exakt“. */
function attempt<T>(compute: () => T): CalculatorError | T | null {
    try {
        return compute();
    } catch (error) {
        if (error instanceof NotExact) return null;
        if (error instanceof CalculatorError) return error;
        throw error;
    }
}

function valueOrNull<T>(compute: () => T): T | null {
    const result = attempt(compute);
    return result instanceof CalculatorError ? null : result;
}

/** Exakter Wert zu einem bekannten Zahlenwert, sofern er sich bilden lässt */
export function withExact(value: number, build: () => Term): Value {
    const raw = valueOrNull(build);
    const exact = raw === null ? null : valueOrNull(() => tidy(raw));
    if (raw === null || exact?.isConstant !== true || areDistinct(raw, exact)) {
        return { value, exact: null };
    }
    const { value: precise } = preciseValue(exact);
    return Number.isFinite(precise) ? { value: precise, exact } : { value, exact: null };
}

function evaluateNumerically(expression: Expression, environment: Environment): number {
    return evaluateExpression(expression, {
        angleUnit: environment.angleUnit,
        ans: environment.ans?.value ?? null,
        variables: new Map(
            [...environment.variables].map(([name, stored]) => [name, stored.value]),
        ),
    });
}

/** Die Gleitkommarechnung kennt höchstens den Grund genauer: Was offen bleibt, ist manchmal zu groß. */
function explainError(
    proven: CalculatorError,
    expression: Expression,
    environment: Environment,
): CalculatorError {
    const numeric = attempt(() => evaluateNumerically(expression, environment));
    if (!(numeric instanceof CalculatorError)) return proven;
    const isTooLarge = proven.code === 'undecided' && numeric.code === 'overflow';
    return isTooLarge || numeric.code === proven.code ? numeric : proven;
}

/** So viele Ziffern müssen sich von einem Wert jenseits der Gleitkommazahlen angeben lassen. */
const WRITTEN_DIGITS = 15;

/**
 * Wert aus der ersten Formel, die einen hat; ohne exakten Term lässt sich zu Großes nicht zeigen.
 * Hat keine einen, gilt nur ein Beweis als Definitionsfehler: In Gleitkomma ist auch
 * 1 − tanh(750) null.
 */
function evaluateFormulas(
    formulas: readonly Formula[],
    exact: Term | null,
    expression: Expression,
    environment: Environment,
): Evaluation {
    const values = formulas.map((formula) => preciseValue(formula).value);
    const index = values.findIndex((candidate) => !Number.isNaN(candidate));
    const [value = NaN, formula] = [values[index], formulas[index]];
    if (Number.isFinite(value)) {
        return exact === null && formula !== undefined
            ? { value, exact, formula }
            : { value, exact };
    }
    if (!Number.isNaN(value)) {
        const isWritable = exact !== null && preciseDecimal(exact, WRITTEN_DIGITS) !== null;
        if (isWritable) return { value, exact };
        throw outOfRange('Ergebnis zu groß');
    }
    if (formulas.some(isUndefined)) {
        throw explainError(undefinedValue(UNDEFINED_RESULT), expression, environment);
    }
    throw explainError(undecidable(), expression, environment);
}

/**
 * Rechnet exakt. Ein exaktes Ergebnis gilt, auch wenn Gleitkommazahlen daran scheitern: 2^100 mod 7
 * ist 2. Zur Probe wird die Eingabe ungekürzt und mit Fehlerschranken ausgewertet; dieselbe Rechnung
 * liefert den Zahlenwert, wo es keinen exakten Term gibt.
 */
export function evaluateExactly(
    expression: Expression,
    environment: Environment,
    lookUp?: LookUp,
): Evaluation {
    const exact = attempt(() => {
        const term = revealWhole(tidy(toTerm(expression, environment, lookUp)));
        return environment.angleUnit === 'RAD' ? revealAngle(term) : term;
    });
    if (exact instanceof CalculatorError && exact.code !== 'overflow') {
        throw explainError(exact, expression, environment);
    }
    if (exact !== null && !(exact instanceof CalculatorError)) {
        const formula = valueOrNull(() => toRawFormula(expression, environment));
        if (formula !== null && areDistinct(exact, formula)) {
            return evaluateFormulas([formula], null, expression, environment);
        }
        if (isNumber(exact)) return fromTerm(exact);
        const formulas = formula === null ? [exact] : [exact, formula];
        return evaluateFormulas(formulas, exact, expression, environment);
    }
    const formula = attempt(() => toFormula(expression, environment));
    if (formula === null) throw undecidable();
    if (formula instanceof CalculatorError) throw explainError(formula, expression, environment);
    return evaluateFormulas([formula], null, expression, environment);
}

/**
 * Ergebnis, mit dem weitergerechnet wird. Hätte es nur als Gleitkommazahl null einen Wert, ist es
 * zu klein, so wie andere zu groß sind: Mit der Null wäre 1/Ans eine Division durch null.
 */
export function evaluateResult(
    expression: Expression,
    environment: Environment,
    lookUp?: LookUp,
): Evaluation {
    const result = evaluateExactly(expression, environment, lookUp);
    const { value, exact, formula } = result;
    if (exact !== null || formula === undefined) return result;
    // Nur ein bewiesenes Vorzeichen zählt; bleibt es offen, ist „≈ 0“ richtig.
    if (value === 0 && certainSign(formula)) throw outOfRange('Ergebnis zu klein');
    const stored = roundForStorage(formula);
    return stored === null ? { value, exact } : { value, exact, formula: stored };
}
