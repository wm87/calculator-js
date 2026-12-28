import { withBudget } from '../budget.ts';
import { derivativeOf } from '../calculus/differentiate.ts';
import { toExtendedFunction } from '../calculus/numeric.ts';
import {
    buildFunction,
    isNumericallyReadable,
    type Condition,
    type ParsedFunction,
} from '../calculus/parse.ts';
import { certainSign, type Formula } from '../calculus/precise.ts';
import {
    factorsOf,
    isInteger,
    numberAt,
    product,
    splitPower,
    type Term,
} from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { parseFunctionTerm, type Expression, type FunctionTerm } from '../expression/parser.ts';
import { buildFormula, evaluateExactly } from '../standard/exact.ts';
import { NotExact, sumOf } from '../standard/formula.ts';
import { compileExpression, NO_SEAMS, seamsOf, type RealFunction, type Seams } from './compile.ts';
import { curvatureOf, slopeOf } from './difference.ts';
import { approximation } from './edges.ts';
import { lacksValueAt, preciseHeightOf } from './height.ts';
import { errorOf, lossOf } from './rounding.ts';

/** Exakt bekannter Term mit seinen Ableitungen */
export interface ExactFunction {
    readonly term: Term;
    readonly first: Term;
    readonly second: Term;
    readonly conditions: readonly Condition[];
}

export interface PlotFunction {
    /** Eingabe ohne vorangestelltes `f(x) =` */
    readonly source: string;
    /**
     * `NaN` außerhalb des Definitionsbereichs, ±Infinity für Werte über dem Zahlenbereich; ohne
     * exakten Term lässt sich beides nicht trennen, und es bleibt bei `NaN`.
     */
    readonly value: RealFunction;
    /** `NaN` auch an Knicken und Sprüngen; dort gibt es keine Ableitung. */
    readonly slope: RealFunction;
    readonly curvature: RealFunction;
    /** Wert an einer genau bekannten Stelle, ohne sie vorher zu runden */
    readonly valueAt: (x: Value) => Value;
    /** Derselbe Wert an einer Gleitkommazahl, nur hingeschrieben; `null`, wo das nicht geht */
    readonly formulaAt: (x: number) => Formula | null;
    /** Ob die Funktion an der Stelle bewiesen keinen Wert hat; ein `NaN` allein beweist das nicht. */
    readonly lacksValueAt: (x: Value) => boolean;
    /**
     * Schranke für den Rundungsfehler von `value`: ∞, wo sie offen ist, `NaN`, wo die Rechnung den
     * Zahlenbereich verlässt, und 0, wenn die Funktion dort sicher keinen Wert hat
     */
    readonly errorAt: RealFunction;
    /**
     * Ob x zum Definitionsbereich gehört, auch wenn der Wert zu groß für eine Zahl ist. Neben
     * einem Pol wie bei 1/x² zählt jeder noch so kleine Abstand; berechnete Stellen (`isRounded`)
     * dürfen die Lücke dagegen um einen Rundungsrest verfehlen.
     */
    readonly isAllowed: (x: number, isRounded?: boolean) => boolean;
    /** Wo die Funktion springen oder abknicken kann; leer, wenn es einen exakten Term gibt */
    readonly seams: Seams;
    /** `null`, wenn der Term Funktionen wie `floor` enthält oder seine Ableitungen ausufern */
    readonly exact: ExactFunction | null;
}

const MAX_PLOT_FUNCTIONS = 5;

/** Abstand vom Rand einer Bedingung, der an einer berechneten Stelle als Rundungsrest gilt */
const ROUNDING = 1e-12;

/** Trennt an Semikolon und Zeilenende, aber nicht innerhalb von Klammern wie in `max(x; 1)`. */
export function splitExpressions(source: string): string[] {
    const expressions: string[] = [];
    let depth = 0;
    let current = '';
    for (const character of source) {
        if (character === '(') depth += 1;
        if (character === ')') depth -= 1;
        if (character === '\n' || (character === ';' && depth <= 0)) {
            expressions.push(current);
            current = '';
            depth = 0;
        } else current += character;
    }
    const result = [...expressions, current]
        .map((part) => part.trim())
        .filter((part) => part !== '');
    if (result.length > MAX_PLOT_FUNCTIONS) {
        throw new CalculatorError('input', `Höchstens ${MAX_PLOT_FUNCTIONS} Funktionen möglich`);
    }
    return result;
}

type CompiledCondition = Condition & { readonly evaluate: RealFunction };

/**
 * Ein Nenner mit denselben Nullstellen, aber ohne ganze Potenzen: x³⁶⁵ ist als Gleitkommazahl schon
 * bei 0,12 null, x nicht.
 */
const withoutPowers = (divisor: Term): Term =>
    product(
        ...factorsOf(divisor).map((factor) => {
            const [base, exponent] = splitPower(factor);
            return isInteger(exponent) ? base : factor;
        }),
    );

const compileConditions = (conditions: readonly Condition[]): CompiledCondition[] =>
    conditions.map((condition) => {
        const { kind, term } = condition;
        const measured = kind === 'nonzero' ? withoutPowers(term) : term;
        return { ...condition, evaluate: toExtendedFunction(measured, 'quick') };
    });

/** Ob x alle Bedingungen erfüllt, die der eingegebene Term stellt */
export function meetsConditions(
    conditions: readonly CompiledCondition[],
    x: number,
    tolerance = 0,
): boolean {
    return conditions.every(({ kind, evaluate }) => {
        const value = evaluate(x);
        if (Number.isNaN(value)) return kind === 'nonzero';
        switch (kind) {
            case 'nonzero':
                return Math.abs(value) > tolerance;
            case 'positive':
                return value > 0;
            case 'nonnegative':
                return value >= -ROUNDING;
            case 'unit':
                return Math.abs(value) <= 1 + ROUNDING;
        }
    });
}

/**
 * Genug für 30 Faktoren wie x² + k; übliche Terme brauchen höchstens ein Zwanzigstel. Bei
 * sin(sin(…)) wächst der Aufwand ohne Grenze, und längere Ableitungen zu untersuchen dauert länger,
 * als es ohne sie dauert.
 */
const DERIVATIVE_STEPS = 270_000;

/** `null`, wenn sie zu lang werden oder nirgends reell sind wie bei arcsin(x² + 1) */
const derivativesOf = (term: Term): readonly [first: Term, second: Term] | null =>
    withBudget(
        DERIVATIVE_STEPS,
        () => {
            try {
                const first = derivativeOf(term);
                return [first, derivativeOf(first)] as const;
            } catch (error) {
                // arctan(1E5000·x) hat zwar gewöhnliche Werte, auf einem Raster gesucht hieße es
                // neben der Stufe bei 0 aber „ist konstant“.
                const isTooLarge = error instanceof CalculatorError && error.code === 'overflow';
                if (error instanceof CalculatorError && !isTooLarge) return null;
                throw error;
            }
        },
        () => null,
    );

function createExact(
    { source, expression }: FunctionTerm,
    ans: Value | null,
    { term, conditions }: ParsedFunction,
): PlotFunction {
    const checks = compileConditions(conditions);
    const guard = (derivative: Term): RealFunction => {
        const evaluate = toExtendedFunction(derivative, 'quick');
        return (x) => (meetsConditions(checks, x) ? evaluate(x) : NaN);
    };
    const value = guard(term);
    const isAllowed: PlotFunction['isAllowed'] = (x, isRounded = false) =>
        meetsConditions(checks, x, isRounded ? ROUNDING : 0);
    const errorAt = errorOf(expression, ans, value);
    const derivatives = derivativesOf(term);
    if (derivatives === null) {
        // Einsetzen lässt sich der Term auch ohne seine Ableitungen.
        const known = { term, first: term, second: term, conditions };
        const heights = {
            valueAt: (x: Value) => preciseHeightOf(known, x),
            lacksValueAt: (x: Value) => lacksValueAt(known, x),
            formulaAt: formulasOf(expression, ans),
        };
        const numeric = createNumeric(source, value, errorAt, heights, seamsOf(expression, ans));
        return { ...numeric, value, isAllowed };
    }
    const [first, second] = derivatives;
    const exact = { term, first, second, conditions };
    return {
        source,
        value,
        slope: guard(first),
        curvature: guard(second),
        valueAt: (x) => preciseHeightOf(exact, x),
        lacksValueAt: (x) => lacksValueAt(exact, x),
        formulaAt: formulasOf(expression, ans),
        errorAt,
        seams: NO_SEAMS,
        isAllowed,
        exact,
    };
}

/** Werte an genau bekannten Stellen */
type Heights = Pick<PlotFunction, 'formulaAt' | 'lacksValueAt' | 'valueAt'>;

function createNumeric(
    source: string,
    evaluate: RealFunction,
    errorAt: RealFunction,
    heights: Heights,
    seams = NO_SEAMS,
): PlotFunction {
    const value: RealFunction = (x) => {
        const result = evaluate(x);
        return Number.isFinite(result) ? result : NaN;
    };
    const lossAt = lossOf(value, errorAt);
    return {
        source,
        value,
        slope: slopeOf(value, lossAt),
        curvature: curvatureOf(value, lossAt),
        ...heights,
        errorAt,
        seams,
        isAllowed: (x) => !Number.isNaN(value(x)),
        exact: null,
    };
}

/**
 * Als Formel lassen sich zwei Werte schnell vergleichen. Ausgerechnet hätte 1/(1 + x³⁶⁵) an einer
 * Gleitkommazahl 40 000 Bits, und jeder solche Bruch dauert einige Hundertstelsekunden.
 */
const formulasOf =
    (expression: Expression, ans: Value | null): PlotFunction['formulaAt'] =>
    (x) => {
        // Eine bloße Zahl setzte die Übersetzung sofort in jede Potenz ein, eine Summe bleibt stehen.
        const place = { value: x, exact: null, formula: sumOf(numberAt(x)) };
        const environment = { angleUnit: 'RAD', ans, variables: new Map([['x', place]]) } as const;
        const convert = (part: Expression): Formula => buildFormula(part, environment, convert);
        try {
            return convert(expression);
        } catch (error) {
            if (error instanceof CalculatorError || error instanceof NotExact) return null;
            throw error;
        }
    };

/**
 * Ob der Wert nur als Gleitkommazahl null ist und auch kein Term sagt, wie groß er ist: 0,9^16920 ist
 * als Bruch zu lang.
 */
const isLost = ({ value, exact, formula }: ReturnType<typeof evaluateExactly>): boolean =>
    value === 0 && exact === null && formula !== undefined && certainSign(formula) !== 0;

/**
 * Setzt eine genau bekannte Stelle in den eingegebenen Ausdruck ein und rechnet ihn exakt aus: Mit
 * Gleitkommazahlen wäre floor(100x) bei 0,29 nur 28.
 */
function heightsOf(expression: Expression, ans: Value | null, estimate: RealFunction): Heights {
    const evaluate = (x: Value): Value | 'open' | 'undefined' => {
        if (x.exact === null) return 'open';
        try {
            return evaluateExactly(expression, {
                angleUnit: 'RAD',
                ans,
                variables: new Map([['x', x]]),
            });
        } catch (error) {
            if (!(error instanceof CalculatorError)) throw error;
            // Nur dass es keinen Wert gibt, ist damit bewiesen; sonst reichte der Aufwand nicht.
            return error.code === 'domain' ? 'undefined' : 'open';
        }
    };
    return {
        valueAt: (x) => {
            const result = evaluate(x);
            if (typeof result === 'object') return isLost(result) ? approximation(0) : result;
            return { value: result === 'undefined' ? NaN : estimate(x.value), exact: null };
        },
        lacksValueAt: (x) => evaluate(x) === 'undefined',
        formulaAt: formulasOf(expression, ans),
    };
}

/**
 * Liest eine Funktion, wenn möglich exakt. Mit Funktionen wie `floor` zählt nur der Zahlenwert; das
 * gilt dann für den ganzen Term, sonst hinge es von der Reihenfolge der Summanden ab, ob
 * (−2)^x + floor(x) lesbar ist.
 */
export function createPlotFunction(input: string, ans: Value | null = null): PlotFunction {
    const parsed = parseFunctionTerm(input);
    const { source, expression } = parsed;
    try {
        return createExact(parsed, ans, buildFunction(expression, ans));
    } catch (error) {
        if (!(error instanceof CalculatorError && isNumericallyReadable(expression))) throw error;
        const estimate = compileExpression(expression, ans);
        const errorAt = errorOf(expression, ans, estimate);
        const heights = heightsOf(expression, ans, estimate);
        return createNumeric(source, estimate, errorAt, heights, seamsOf(expression, ans));
    }
}
