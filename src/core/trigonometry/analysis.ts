import { operator, row, text, type Notation } from '../calculus/notation.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { unknownFunction, type AngleUnit } from '../expression/evaluator.ts';
import { unknownFunctionIn, variablesOf, type Expression } from '../expression/parser.ts';
import { remarksOn } from '../standard/domain.ts';
import { evaluateExactly, type Environment } from '../standard/exact.ts';
import { chain } from '../standard/result.ts';
import { parseStatement, solve, type Equation } from '../standard/solve.ts';
import { explain, type CalculationStep } from '../standard/steps.ts';
import { writeExpression } from '../standard/write.ts';
import {
    convertAngle,
    describeAngle,
    explainFunction,
    isWritable,
    presentFunction,
    withApproximation,
    writeAngle,
    writeAngleWithDecimal,
    writeWithDecimal,
    type AngleFunction,
    type AngleReport,
} from './angle.ts';
import { focusOf, isAngleUnknown } from './focus.ts';
import {
    explainSolution,
    nameOfSolution,
    shownSolution,
    summarizeSolutions,
    writeSolutions,
    type Answer,
} from './solutions.ts';

/** Alles, was die Ansicht zu einem Winkel, einem Ausdruck oder einer Gleichung zeigt */
export interface Analysis {
    readonly source: string;
    readonly unit: AngleUnit;
    /** Ergebniszeile; zwischen den Teilen darf sie umbrechen. */
    readonly headline: readonly Notation[];
    /** Rechnung und Ergebnis in einer Zeile, anders als in der Kopfzeile immer mit allen Lösungen */
    readonly line: Notation;
    /** Nur das Ergebnis, wie es im Verlauf steht: `30°`, `√(2)/2 ≈ 0.707` oder alle Lösungen */
    readonly result: Notation;
    /** Einzelne Zahl, mit der sich weiterrechnen lässt */
    readonly value: Value | null;
    readonly report: AngleReport | null;
    /** Erste Winkelfunktion der Eingabe */
    readonly name: AngleFunction | null;
    readonly answer: Answer | null;
    /** Gleichung, zu der die Lösungen einer Umkehrfunktion gehören: `sin(x) = 0.5` */
    readonly equation: Notation | null;
    /** Name der Lösung, zu der `report` gehört, wenn es mehrere gibt: `x₇` */
    readonly shownName: Notation | null;
    readonly steps: readonly CalculationStep[];
    /** Etwa an Polstellen: Der Winkel ist bekannt, der Funktionswert nicht. */
    readonly problem: string | null;
}

/** Was es nur zu manchen Eingaben gibt */
const NOTHING = {
    value: null,
    report: null,
    name: null,
    answer: null,
    equation: null,
    shownName: null,
    problem: null,
} as const;

type Findings = Omit<Analysis, 'source' | 'unit'>;

const X: Expression = { type: 'variable', name: 'x' };
const NO_VARIABLES: ReadonlySet<string> = new Set();

const writeEquation = ({ left, right }: Equation): Notation =>
    row(writeExpression(left), operator(' = '), writeExpression(right));

function analyseEquation(equation: Equation, environment: Environment): Findings {
    const { angleUnit: unit } = environment;
    const solution = solve(equation, environment);
    const answer: Answer = { solution, unit, isAngle: isAngleUnknown(equation) };
    const { values } = solution;
    const index = shownSolution(solution);
    const shown = values[index];
    const formula = writeEquation(equation);
    const result = writeSolutions(answer);
    return {
        ...NOTHING,
        headline: [
            row(formula, text(':')),
            ...summarizeSolutions(answer),
            ...remarksOn(solution, unit),
        ],
        line: row(formula, text(': '), result),
        result,
        value: values.length === 1 ? (shown ?? null) : null,
        report: shown === undefined || !answer.isAngle ? null : describeAngle(shown, unit),
        shownName: values.length > 1 ? nameOfSolution(solution, index) : null,
        answer,
        steps: explainSolution(answer),
    };
}

/** arcsin(0.5): Zum Hauptwert kommen alle Winkel mit demselben Sinus. */
function analyseInverse(
    expression: Expression,
    value: Value,
    [name, argument]: readonly [name: 'cos' | 'sin' | 'tan', argument: Expression],
    environment: Environment,
): Findings {
    const { angleUnit: unit } = environment;
    const left: Expression = { type: 'call', name, values: [X] };
    const equation: Equation = { type: 'equation', unknown: 'x', left, right: argument };
    const answer: Answer = { solution: solve(equation, environment), unit, isAngle: true };
    const written = writeEquation(equation);
    const result = writeAngleWithDecimal(value, unit);
    const formula = chain(writeExpression(expression), result);
    return {
        ...NOTHING,
        headline: [formula],
        line: formula,
        result,
        value,
        report: describeAngle(value, unit),
        answer,
        equation: written,
        steps: explainSolution(
            answer,
            { rule: 'Die Umkehrfunktion liefert den Hauptwert', formula },
            { rule: 'Alle Winkel mit diesem Funktionswert lösen die Gleichung', formula: written },
        ),
    };
}

/** Rechenschritte der Standardrechnung, jeder als neue Zeile nach dem Gleichheitszeichen */
const explainCalculation = (expression: Expression, environment: Environment): CalculationStep[] =>
    explain(expression, environment).map((step) => ({
        ...step,
        formula: chain(row(), step.formula),
    }));

/** Wert eines Ausdrucks mit bekanntem Winkel; dann ist auch „nicht definiert“ eine Antwort. */
function evaluateAtAngle(
    expression: Expression,
    environment: Environment,
): Pick<Analysis, 'problem' | 'value'> {
    try {
        return { value: evaluateExactly(expression, environment), problem: null };
    } catch (error) {
        // Zu große Zahlen oder ein fehlendes ANS machen die Rechnung nicht undefiniert.
        if (!(error instanceof CalculatorError) || error.code !== 'domain') throw error;
        return { value: null, problem: error.message };
    }
}

/** Ausdruck mit einer Winkelfunktion; an einer Polstelle hat er keinen Wert. */
function analyseFunction(
    expression: Expression,
    [name, angle]: readonly [name: AngleFunction, angle: Expression],
    environment: Environment,
): Findings {
    const shown = evaluateExactly(angle, environment);
    const { value, problem } = evaluateAtAngle(expression, environment);
    const report = describeAngle(shown, environment.angleUnit);
    const formula = writeExpression(expression);
    const written = value === null ? null : presentFunction(value);
    const line =
        written === null
            ? row(formula, text(' ist nicht definiert'))
            : withApproximation(chain(formula, written.main), written);
    return {
        ...NOTHING,
        headline: [line],
        line,
        result:
            written === null ? text('nicht definiert') : withApproximation(written.main, written),
        value,
        report,
        name,
        problem,
        steps: [
            ...explainFunction(report, name),
            ...(expression.type === 'call' || value === null
                ? []
                : explainCalculation(expression, environment)),
        ],
    };
}

/** Ausdruck ohne Winkelfunktion, dessen Ergebnis selbst der Winkel ist */
function analyseAngle(value: Value, unit: AngleUnit): Findings {
    const report = describeAngle(value, unit);
    const other: AngleUnit = unit === 'DEG' ? 'RAD' : 'DEG';
    const converted = convertAngle(value, unit, other);
    const result = writeAngleWithDecimal(value, unit);
    const line = isWritable(converted)
        ? chain(writeAngle(value, unit), writeAngleWithDecimal(converted, other))
        : result;
    return {
        ...NOTHING,
        headline: [line],
        line,
        result,
        value,
        report,
        steps: (['sin', 'cos', 'tan'] as const).flatMap((name, index) => {
            const steps = explainFunction(report, name);
            // Umdrehungen und Bezugswinkel gelten für alle Funktionen gemeinsam.
            return index === 0 ? steps : steps.slice(-1);
        }),
    };
}

function requireKnownNames(expression: Expression): void {
    const word = unknownFunctionIn(expression);
    if (word !== null) throw unknownFunction(word);
    const [unknown] = variablesOf(expression);
    if (unknown === undefined) return;
    const hint = `Mit = wird daraus eine Gleichung, etwa sin(${unknown}) = 1/2.`;
    throw new CalculatorError('input', `${unknown} ist unbekannt. ${hint}`);
}

function analyseExpression(expression: Expression, environment: Environment): Findings {
    requireKnownNames(expression);
    const { name, angle, inverse, argument, isAngle } = focusOf(expression);
    if (name !== null && angle !== null) {
        return analyseFunction(expression, [name, angle], environment);
    }
    const value = evaluateExactly(expression, environment);
    if (inverse !== null && argument !== null) {
        return analyseInverse(expression, value, [inverse, argument], environment);
    }
    if (isAngle) return analyseAngle(value, environment.angleUnit);
    const result = writeWithDecimal(value);
    const line = chain(writeExpression(expression), result);
    return {
        ...NOTHING,
        headline: [line],
        line,
        result,
        value,
        steps: explainCalculation(expression, environment),
    };
}

/** Rechnet eine Eingabe im Winkelmaß und mit dem ANS der Umgebung. */
export function analyse(source: string, environment: Environment): Analysis {
    const statement = parseStatement(source, NO_VARIABLES);
    const findings =
        statement.type === 'equation'
            ? analyseEquation(statement, environment)
            : analyseExpression(statement.expression, environment);
    return { source, unit: environment.angleUnit, ...findings };
}
