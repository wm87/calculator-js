import { CalculatorError } from '../errors.ts';
import {
    applyBinary,
    applyFunction,
    applyPostfix,
    fromDegrees,
    type AngleUnit,
} from './math-functions.ts';
import { parseExpression, type Expression } from './parser.ts';

export { ANGLE_UNITS, FULL_TURN, type AngleUnit } from './math-functions.ts';

export interface EvaluationOptions {
    readonly angleUnit?: AngleUnit;
    readonly ans?: number | null;
    readonly variables?: ReadonlyMap<string, number>;
}

export function missingVariable(name: string): CalculatorError {
    return new CalculatorError(
        'syntax',
        `${name} hat noch keinen Wert. Mit „${name} = 5“ zuweisen.`,
    );
}

export const missingAns = (): CalculatorError =>
    new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');

function compute(expression: Expression, options: EvaluationOptions): number {
    const { angleUnit = 'DEG', ans = null, variables } = options;
    switch (expression.type) {
        case 'number': {
            const value = Number(expression.text.replace(',', '.'));
            if (!Number.isFinite(value)) {
                throw new CalculatorError('overflow', 'Zahl außerhalb des Wertebereichs');
            }
            return value;
        }
        case 'angle': {
            const [degrees = 0, minutes = 0, seconds = 0] = [
                expression.degrees,
                expression.minutes,
                expression.seconds,
            ].map((part) => Number(part.replace(',', '.')));
            return fromDegrees(degrees + minutes / 60 + seconds / 3600, angleUnit);
        }
        case 'constant':
            return expression.name === 'e' ? Math.E : Math.PI;
        case 'ans':
            if (ans === null) throw missingAns();
            return ans;
        case 'variable': {
            const value = variables?.get(expression.name);
            if (value === undefined) throw missingVariable(expression.name);
            return value;
        }
        case 'group':
            return compute(expression.body, options);
        case 'negate':
            return -compute(expression.operand, options);
        case 'binary':
            return applyBinary(
                expression.operator,
                compute(expression.left, options),
                compute(expression.right, options),
            );
        case 'postfix':
            return applyPostfix(
                expression.operator,
                compute(expression.operand, options),
                angleUnit,
            );
        case 'call':
            return applyFunction(
                expression.name,
                expression.values.map((value) => compute(value, options)),
                angleUnit,
            );
    }
}

/** Meldung, wenn die Rechnung keine Zahl ergibt, auch bei ∞ ÷ ∞ nach einem Überlauf */
export const UNDEFINED_RESULT = 'Nicht definiert';

/** Gleitkommawert eines gelesenen Ausdrucks */
export function evaluateExpression(
    expression: Expression,
    options: EvaluationOptions = {},
): number {
    const value = compute(expression, options);
    if (Number.isNaN(value)) throw new CalculatorError('domain', UNDEFINED_RESULT);
    if (!Number.isFinite(value)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    return value === 0 ? 0 : value;
}

export function evaluate(source: string, options: EvaluationOptions = {}): number {
    return evaluateExpression(parseExpression(source), options);
}
