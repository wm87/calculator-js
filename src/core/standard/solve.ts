import {
    equals as isSameTerm,
    isZero,
    replace,
    subtract,
    variable,
    X,
    type Term,
} from '../calculus/term.ts';
import { simplify } from '../calculus/simplify.ts';
import { periodOf } from '../calculus/period.ts';
import { fromTerm, recognize, type Value } from '../calculus/value.ts';
import { TooManyZeros, zerosIn, type Interval } from '../calculus/zeros.ts';
import { CalculatorError } from '../errors.ts';
import { evaluateExpression } from '../expression/evaluator.ts';
import { parseExpression, variablesOf, type Expression } from '../expression/parser.ts';
import { toTerm, type Environment } from './exact.ts';

export interface Assignment {
    readonly type: 'assignment';
    readonly name: string;
    readonly expression: Expression;
}
export interface Equation {
    readonly type: 'equation';
    readonly unknown: string;
    readonly left: Expression;
    readonly right: Expression;
}
export interface Calculation {
    readonly type: 'calculation';
    readonly expression: Expression;
}
export type Statement = Assignment | Calculation | Equation;

export interface Solution {
    readonly unknown: string;
    readonly values: readonly Value[];
    /** Bewiesene Periode: Zu jeder Lösung gehören alle um Vielfache davon verschobenen. */
    readonly period: Value | null;
    /** Die Gleichung gilt für jede Zahl, für die beide Seiten definiert sind. */
    readonly isIdentity: boolean;
}

const EVERYWHERE: Interval = { from: -1e6, to: 1e6 };
const SAME_SIDE = 1e-7;

const inputError = (message: string): CalculatorError => new CalculatorError('input', message);

/**
 * Unterscheidet Rechnung, Zuweisung und Gleichung: `r = 2.5` speichert, `x² = 5x − 6` wird nach x
 * aufgelöst.
 */
export function parseStatement(source: string, known: ReadonlySet<string>): Statement {
    const sides = source.split('=');
    const [first = '', second = ''] = sides;
    if (sides.length === 1) return { type: 'calculation', expression: parseExpression(source) };
    if (sides.length > 2) throw new CalculatorError('syntax', 'Nur ein Gleichheitszeichen erlaubt');
    const [left, right] = [parseExpression(first), parseExpression(second)];
    const names = variablesOf(right);
    if (
        left.type === 'variable' &&
        !names.includes(left.name) &&
        names.every((n) => known.has(n))
    ) {
        return { type: 'assignment', name: left.name, expression: right };
    }
    const all = [...new Set([...variablesOf(left), ...names])];
    // x ist die Unbekannte, auch wenn darin noch ein Wert gespeichert ist.
    const open = all.filter((name) => !known.has(name));
    const isAboutX = all.includes('x') && open.every((name) => name === 'x');
    const [candidate] = open.length > 0 ? open : all.length === 1 ? all : [];
    const unknown = isAboutX ? 'x' : candidate;
    if (unknown === undefined) throw inputError('Die Gleichung enthält keine Unbekannte wie x');
    if (open.length > 1) {
        throw inputError(`Nur eine Unbekannte möglich, hier sind es ${open.join(' und ')}`);
    }
    return { type: 'equation', unknown, left, right };
}

function findZeros(term: Term): readonly [Value[], Value | null] {
    const search = (interval: Interval): Value[] =>
        zerosIn(term, interval).map((zero) => recognize(term, zero));
    try {
        return [search(EVERYWHERE), null];
    } catch (error) {
        if (!(error instanceof TooManyZeros)) throw error;
    }
    const exact = periodOf(term);
    if (exact === null) throw inputError('Zu viele Lösungen, um sie zu zeigen');
    const period = fromTerm(exact);
    try {
        // Eine Periode genügt; ihr Ende gehört schon zur nächsten.
        const zeros = search({ from: 0, to: period.value });
        const isStart = ({ value }: Value): boolean =>
            Math.abs(value - period.value) > 1e-9 * Math.max(1, period.value);
        return [zeros.filter(isStart), period];
    } catch (error) {
        if (error instanceof TooManyZeros) throw inputError('Zu viele Lösungen, um sie zu zeigen');
        throw error;
    }
}

/** Löst eine Gleichung über den reellen Zahlen und macht mit jeder Lösung die Probe. */
export function solve(equation: Equation, environment: Environment): Solution {
    const { unknown, left, right } = equation;
    // Die Unbekannte wird durch das x der Computeralgebra ersetzt.
    const placeholder = variable('?');
    const variables = new Map(environment.variables);
    variables.set(unknown, { value: NaN, exact: placeholder });
    const symbolic = { ...environment, variables };
    let term: Term;
    try {
        const difference = subtract(toTerm(left, symbolic), toTerm(right, symbolic));
        term = simplify(replace(difference, placeholder, X));
    } catch (error) {
        if (error instanceof CalculatorError && error.code !== 'domain') throw error;
        throw inputError('Diese Gleichung lässt sich hier nicht auflösen');
    }
    const numeric = new Map([...environment.variables].map(([name, { value }]) => [name, value]));
    const sideAt = (side: Expression, x: number): number => {
        try {
            return evaluateExpression(side, {
                angleUnit: environment.angleUnit,
                ans: environment.ans?.value ?? null,
                variables: new Map(numeric).set(unknown, x),
            });
        } catch (error) {
            if (error instanceof CalculatorError) return NaN;
            throw error;
        }
    };
    if (isZero(term)) return { unknown, values: [], period: null, isIdentity: true };
    if (term.isConstant) return { unknown, values: [], period: null, isIdentity: false };

    const [zeros, period] = findZeros(term);
    const values = zeros.filter(({ value }) => {
        const [a, b] = [sideAt(left, value), sideAt(right, value)];
        return Math.abs(a - b) <= SAME_SIDE * Math.max(1, Math.abs(a), Math.abs(b));
    });
    const unique = values.filter(
        ({ exact }, index) =>
            exact === null ||
            values.findIndex((other) => other.exact !== null && isSameTerm(other.exact, exact)) ===
                index,
    );
    return { unknown, values: unique, period, isIdentity: false };
}
