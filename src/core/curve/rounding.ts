import { erf } from '../calculus/special-functions.ts';
import type { Value } from '../calculus/value.ts';
import { fromDecimal, fromNumber, SMALLEST_NORMAL } from '../exact/rational.ts';
import { hasVariable, type Expression } from '../expression/parser.ts';
import type { BinaryOperator, FunctionName, PostfixOperator } from '../expression/tokenizer.ts';
import {
    fixedValue,
    FUNCTIONS,
    LEAVES,
    OPERATORS,
    SUFFIXES,
    type Apply,
    type RealFunction,
} from './compile.ts';

/**
 * Fehlerschranken zur Gleitkommarechnung: Jeder Schritt gibt den Fehler seiner Teile weiter und
 * legt seinen eigenen dazu. So zeigt sich ohne genaue Rechnung, welchem Wert zu trauen ist. An
 * einer Stufe, einem Pol oder am Rand des Definitionsbereichs bleibt der Fehler offen.
 */
interface Reading {
    /** `NaN`, wo es keinen Wert gibt */
    readonly value: number;
    /**
     * So weit liegt der wahre Wert höchstens daneben; ∞, wenn offen ist, ob und welchen es gibt. Mit
     * dem Wert ∞ hat die Rechnung den Zahlenbereich verlassen.
     */
    readonly error: number;
}
type Rule = (...parts: readonly Reading[]) => Reading;

const NOWHERE: Reading = { value: NaN, error: 0 };
const OPEN: Reading = { value: NaN, error: Infinity };
const OVERFLOW: Reading = { value: Infinity, error: Infinity };
const ONE: Reading = { value: 1, error: 0 };

/** Rundung einer Grundrechenart und einer elementaren Funktion, relativ zum Ergebnis */
const HALF_UNIT = 2 ** -53;
const ELEMENTARY = 4 * Number.EPSILON;
/** Größter gemessener Fehler von erf mit reichlich Abstand */
const INTEGRAL = 2 ** -46;
/** Fakultäten und Binomialkoeffizienten bestehen aus höchstens einigen Hundert Produkten. */
const COUNTING = 2 ** -44;
/** Darunter verlieren Gleitkommazahlen ihre Ziffern. */
const TINY = 1e-290;

function bounded(value: number, passed: number, relative: number): Reading {
    const size = Math.abs(value);
    if (size === Infinity) return OVERFLOW;
    if (!(passed < Infinity) || Number.isNaN(value)) return OPEN;
    const lost = size > 0 && size < TINY ? TINY : 0;
    return { value, error: passed + relative * size + lost };
}

/** Aus einem Teil ohne Wert wird nie einer; ist ein Teil offen oder zu groß, gilt es fürs Ganze. */
const passing =
    (rule: Rule): Rule =>
    (...parts) => {
        if (parts.some(({ value, error }) => Number.isNaN(value) && error === 0)) return NOWHERE;
        if (parts.some(({ value }) => value === Infinity)) return OVERFLOW;
        return parts.some(({ error }) => error === Infinity) ? OPEN : rule(...parts);
    };
const unary = (rule: (part: Reading) => Reading): Rule => passing((part = OPEN) => rule(part));
const binary = (rule: (a: Reading, b: Reading) => Reading): Rule =>
    passing((a = OPEN, b = OPEN) => rule(a, b));

/** Kleinster und größter möglicher Wert; ein Fehler unter der letzten Stelle ginge sonst verloren. */
function endsOf({ value, error }: Reading): readonly [number, number] {
    const reach = error === 0 ? 0 : error + Number.EPSILON * Math.abs(value);
    return [value - reach, value + reach];
}

/** Ergebnis, dessen wahrer Wert zwischen denen an den Enden liegt */
function between(value: number, ends: readonly number[]): Reading {
    if (Number.isNaN(value) && ends.every(Number.isNaN)) return NOWHERE;
    return bounded(value, Math.max(...ends.map((end) => Math.abs(end - value))), ELEMENTARY);
}

const monotone = (apply: Apply): Rule =>
    unary((part) =>
        between(
            apply(part.value),
            endsOf(part).map((end) => apply(end)),
        ),
    );

const wave = (apply: RealFunction): Rule =>
    unary(({ value, error }) => bounded(apply(value), error, ELEMENTARY));

/** Eine Stufe steht nur fest, wenn beide Enden auf ihr liegen. */
const stepwise = (apply: Apply): Rule =>
    unary((part) => {
        const step = apply(part.value);
        const isSettled = endsOf(part).every((end) => apply(end) === step);
        return isSettled ? { value: step, error: 0 } : OPEN;
    });

/** Der Rundungsfehler einer Summe ist selbst eine Gleitkommazahl und lässt sich ausrechnen. */
const add = binary((a, b) => {
    const value = a.value + b.value;
    const second = value - a.value;
    const rounding = a.value - (value - second) + (b.value - second);
    return bounded(value, a.error + b.error + Math.abs(rounding), 0);
});
const negate = unary(({ value, error }) => ({ value: -value, error }));

const multiply = binary((a, b) => {
    const value = OPERATORS['×'](a.value, b.value);
    const isWhole = [a.value, b.value, value].every(Number.isSafeInteger);
    const passed = Math.abs(a.value) * b.error + Math.abs(b.value) * a.error + a.error * b.error;
    return bounded(value, passed, isWhole ? 0 : HALF_UNIT);
});

const divide = binary((a, b) => {
    if (b.value === 0 && b.error === 0) return NOWHERE;
    const least = Math.abs(b.value) - b.error;
    if (!(least > 0)) return OPEN;
    const value = OPERATORS['÷'](a.value, b.value);
    return bounded(value, (a.error + Math.abs(value) * b.error) / least, HALF_UNIT);
});

const raise = binary((a, b) => {
    const value = OPERATORS['^'](a.value, b.value);
    const [low, high] = endsOf(a);
    const isWhole = b.error === 0 && Number.isInteger(b.value);
    if (a.error > 0 && low <= 0 && high >= 0) {
        // Um null ist nur eine ganze Potenz sicher erklärt und beschränkt.
        const largest = Math.max(-low, high) ** b.value + Math.abs(value);
        return isWhole && b.value > 0 ? bounded(value, largest, ELEMENTARY) : OPEN;
    }
    if (low <= 0 && b.error > 0) return OPEN;
    const exponents = endsOf(b);
    return between(
        value,
        [low, high].flatMap((base) => exponents.map((exponent) => OPERATORS['^'](base, exponent))),
    );
});

const floor = stepwise(FUNCTIONS.floor);
const modulo = binary((a, b) => add(a, negate(multiply(b, floor(divide(a, b))))));

/** Von mehreren Werten zählen nur die, die der größte oder kleinste sein können. */
const extreme = (sign: -1 | 1): Rule =>
    passing((...parts) => {
        const least = Math.max(...parts.map(({ value, error }) => sign * value - error));
        const possible = parts.filter(({ value, error }) => sign * value + error >= least);
        return {
            value: sign * Math.max(...parts.map(({ value }) => sign * value)),
            error: Math.max(...possible.map(({ error }) => error)),
        };
    });

/** Zählende Funktionen gibt es nur für ganze Zahlen; ein ungenaues Argument sagt nichts. */
const counting = (apply: (...values: number[]) => number): Rule =>
    passing((...parts) => {
        if (parts.some(({ error }) => error > 0)) return OPEN;
        const value = apply(...parts.map((part) => part.value));
        if (Number.isNaN(value)) return NOWHERE;
        return bounded(value, 0, Number.isSafeInteger(value) ? 0 : COUNTING);
    });

const sine = wave(Math.sin);
const cosine = wave(Math.cos);
const naturalLogarithm = monotone(FUNCTIONS.ln);

const logarithm: Rule = (value = OPEN, base = { value: 10, error: 0 }) =>
    base.error === 0 && (base.value === 10 || base.value === 2)
        ? monotone((u) => FUNCTIONS.log(u, base.value))(value)
        : divide(naturalLogarithm(value), naturalLogarithm(base));

/** Der hyperbolische Kosinus fällt bis null und steigt dann. */
const hyperbolicCosine = unary(({ value, error }) => {
    const size = Math.abs(value);
    const [low, high] = endsOf({ value: size, error });
    return between(Math.cosh(size), [Math.cosh(Math.max(0, low)), Math.cosh(high)]);
});

/** Ab 6 rechnet erf mit ±1, dort fehlt weniger als e^(−x²). Steiler als 2/√π steigt es nirgends. */
const errorFunction = unary(({ value, error }) => {
    const nearest = Math.abs(value) - error;
    if (nearest < 6) return bounded(erf(value), 1.2 * error, INTEGRAL);
    return { value: erf(value), error: Math.exp(-(nearest ** 2)) + TINY };
});

/** Für die übrigen Integralfunktionen gibt es keine Schranke; sie fehlen hier. */
const RULES: Readonly<Partial<Record<FunctionName, Rule>>> = {
    abs: unary(({ value, error }) => ({ value: Math.abs(value), error })),
    acos: monotone(FUNCTIONS.acos),
    acosh: monotone(FUNCTIONS.acosh),
    asin: monotone(FUNCTIONS.asin),
    asinh: monotone(FUNCTIONS.asinh),
    atan: monotone(FUNCTIONS.atan),
    atanh: monotone(FUNCTIONS.atanh),
    ceil: stepwise(FUNCTIONS.ceil),
    cos: cosine,
    cosh: hyperbolicCosine,
    cot: (angle = OPEN) => divide(cosine(angle), sine(angle)),
    csc: (angle = OPEN) => divide(ONE, sine(angle)),
    erf: errorFunction,
    exp: monotone(FUNCTIONS.exp),
    floor,
    ggT: counting(FUNCTIONS.ggT),
    kgV: counting(FUNCTIONS.kgV),
    ln: naturalLogarithm,
    log: logarithm,
    max: extreme(1),
    min: extreme(-1),
    round: stepwise(FUNCTIONS.round),
    sec: (angle = OPEN) => divide(ONE, cosine(angle)),
    sign: stepwise(FUNCTIONS.sign),
    sin: sine,
    sinh: monotone(FUNCTIONS.sinh),
    tan: (angle = OPEN) => divide(sine(angle), cosine(angle)),
    tanh: monotone(FUNCTIONS.tanh),
    '√': monotone(FUNCTIONS['√']),
    '∛': monotone(FUNCTIONS['∛']),
};
const BINARY: Readonly<Record<BinaryOperator, Rule>> = {
    '+': add,
    '-': (a = OPEN, b = OPEN) => add(a, negate(b)),
    '×': multiply,
    '÷': divide,
    '^': raise,
    mod: modulo,
    nCr: counting(OPERATORS.nCr),
    nPr: counting(OPERATORS.nPr),
};
const POSTFIX: Readonly<Record<PostfixOperator, Rule>> = {
    '!': counting(SUFFIXES['!']),
    '%': monotone(SUFFIXES['%']),
    '°': monotone(SUFFIXES['°']),
};

/** Eine längere Zahl gibt der eingelesene Wert vielleicht nicht genau wieder. */
const EXACT_LENGTH = 15;

function readNumber(text: string): Reading {
    const value = Number(text);
    if (!Number.isFinite(value) || text.length > EXACT_LENGTH) return bounded(value, 0, HALF_UNIT);
    const [meant, stored] = [fromDecimal(value), fromNumber(value)];
    const isExact = meant.n === stored.n && meant.d === stored.d;
    return bounded(value, 0, isExact ? 0 : HALF_UNIT);
}

type Measure = (x: number) => Reading;
const always =
    (reading: Reading): Measure =>
    () =>
        reading;

/** Teile ohne x rechnet der exakte Kern aus, wenn sie in Gleitkomma nicht genau bleiben. */
function translate(expression: Expression, ans: Value | null, isFixed = false): Measure {
    if (!isFixed && !LEAVES.has(expression.type) && !hasVariable(expression)) {
        const own = translate(expression, ans, true)(NaN);
        const value = own.error === 0 ? null : fixedValue(expression, ans);
        if (value === null) return always(own);
        return always(Number.isNaN(value) ? NOWHERE : bounded(value, 0, HALF_UNIT));
    }
    const apply = (rule: Rule, ...parts: readonly Expression[]): Measure => {
        const measures = parts.map((part) => translate(part, ans, isFixed));
        return (x) => rule(...measures.map((measure) => measure(x)));
    };
    switch (expression.type) {
        case 'variable':
            return (x) => ({ value: x, error: 0 });
        case 'number':
            return always(readNumber(expression.text));
        case 'constant':
            return always(bounded(expression.name === 'e' ? Math.E : Math.PI, 0, HALF_UNIT));
        case 'ans':
            return always(bounded(ans?.value ?? NaN, 0, HALF_UNIT));
        case 'angle':
            return always(OPEN);
        case 'group':
            return translate(expression.body, ans, isFixed);
        case 'negate':
            return apply(negate, expression.operand);
        case 'binary':
            return apply(BINARY[expression.operator], expression.left, expression.right);
        case 'postfix':
            return apply(POSTFIX[expression.operator], expression.operand);
        case 'call':
            return apply(RULES[expression.name] ?? (() => OPEN), ...expression.values);
    }
}

/**
 * Schranke für den Fehler von `value` gegenüber dem genauen Wert des Ausdrucks: ∞, wo sie offen
 * bleibt, `NaN`, wo die Rechnung den Zahlenbereich verlässt, und 0, wo es sicher keinen Wert gibt.
 * `value` darf den Ausdruck auch auf einem anderen Weg ausrechnen.
 */
export function errorOf(
    expression: Expression,
    ans: Value | null,
    value: RealFunction,
): RealFunction {
    let measure: Measure | null = null;
    return (x) => {
        // So nah an null steht eine Zahl in der Übersetzung auch für „unterschritten, aber nicht null“.
        if (x !== 0 && Math.abs(x) < SMALLEST_NORMAL) return Infinity;
        measure ??= translate(expression, ans);
        const { value: own, error } = measure(x);
        const actual = value(x);
        if (Math.abs(own) === Infinity || Math.abs(actual) === Infinity) return NaN;
        if (Number.isNaN(own) || Number.isNaN(actual)) {
            return Number.isNaN(own) && Number.isNaN(actual) ? error : Infinity;
        }
        return error + Math.abs(actual - own);
    };
}

/** Mit einem kleineren Fehler, relativ zum Wert, ist die Gleitkommarechnung genau genug. */
export const RELIABLE = 1e-13;

/** Fehler von `value`, wo Auslöschung ihn über das Übliche hebt; 0, wo er klein oder offen ist */
export const lossOf =
    (value: RealFunction, errorAt: RealFunction): RealFunction =>
    (x) => {
        const error = errorAt(x);
        return error > RELIABLE * Math.abs(value(x)) && error < Infinity ? error : 0;
    };
