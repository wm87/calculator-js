import { derivativeOf } from '../calculus/differentiate.ts';
import { toFunction } from '../calculus/numeric.ts';
import { parseFunction, type Condition } from '../calculus/parse.ts';
import type { Term } from '../calculus/term.ts';
import { CalculatorError } from '../errors.ts';
import { compileFunction, NUMERIC_ONLY, type RealFunction } from './compile.ts';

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
    /** `NaN` außerhalb des Definitionsbereichs */
    readonly value: RealFunction;
    readonly slope: RealFunction;
    readonly curvature: RealFunction;
    /**
     * Ob x zum Definitionsbereich gehört, auch wenn der Wert zu groß für eine Zahl ist. Neben
     * einem Pol wie bei 1/x² zählt jeder noch so kleine Abstand; berechnete Stellen (`isRounded`)
     * dürfen die Lücke dagegen um einen Rundungsrest verfehlen.
     */
    readonly isAllowed: (x: number, isRounded?: boolean) => boolean;
    /** `null`, wenn der Term Funktionen wie `floor` enthält, die der exakte Kern nicht kennt */
    readonly exact: ExactFunction | null;
}

export const MAX_PLOT_FUNCTIONS = 5;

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

/** Ob x alle Bedingungen erfüllt, die der eingegebene Term stellt */
export function meetsConditions(
    conditions: readonly (Condition & { readonly evaluate: RealFunction })[],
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

function createExact(source: string, ans: number | null): PlotFunction {
    const { term, conditions } = parseFunction(source, ans);
    const first = derivativeOf(term);
    const second = derivativeOf(first);
    const checks = conditions.map((condition) => ({
        ...condition,
        evaluate: toFunction(condition.term),
    }));
    const guard = (derivative: Term): RealFunction => {
        const evaluate = toFunction(derivative);
        return (x) => (meetsConditions(checks, x) ? evaluate(x) : NaN);
    };
    return {
        source,
        value: guard(term),
        slope: guard(first),
        curvature: guard(second),
        isAllowed: (x, isRounded = false) => meetsConditions(checks, x, isRounded ? ROUNDING : 0),
        exact: { term, first, second, conditions },
    };
}

/** Mittlerer Differenzenquotient mit einer zur Stelle passenden Schrittweite */
function differenceQuotient(f: RealFunction): RealFunction {
    return (x) => {
        const step = 1e-5 * Math.max(1, Math.abs(x));
        return (f(x + step) - f(x - step)) / (2 * step);
    };
}

function secondDifference(f: RealFunction): RealFunction {
    return (x) => {
        const step = 1e-4 * Math.max(1, Math.abs(x));
        return (f(x + step) - 2 * f(x) + f(x - step)) / (step * step);
    };
}

function createNumeric(source: string, ans: number | null): PlotFunction {
    const evaluate = compileFunction(source, ans);
    const value: RealFunction = (x) => {
        const result = evaluate(x);
        return Number.isFinite(result) ? result : NaN;
    };
    return {
        source,
        value,
        slope: differenceQuotient(value),
        curvature: secondDifference(value),
        isAllowed: (x) => !Number.isNaN(value(x)),
        exact: null,
    };
}

/** Liest eine Funktion, wenn möglich exakt; Funktionen wie `floor` werden numerisch behandelt. */
export function createPlotFunction(input: string, ans: number | null = null): PlotFunction {
    const source = input.trim().replace(/^(?:[a-z]\w*\s*\(\s*x\s*\)|y)\s*=(?!=)\s*/i, '');
    if (NUMERIC_ONLY.test(source)) return createNumeric(source, ans);
    const plot = createExact(source, ans);
    return { ...plot, source };
}
