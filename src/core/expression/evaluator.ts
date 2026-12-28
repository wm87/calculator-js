import { CalculatorError, shorten, syntaxError, undefinedValue } from '../errors.ts';
import {
    applyBinary,
    applyFunction,
    applyPostfix,
    fromDegrees,
    type AngleUnit,
} from './math-functions.ts';
import { unknownFunctionIn, type Expression } from './parser.ts';

export { ANGLE_UNITS, FULL_TURN, type AngleUnit } from './math-functions.ts';

export interface EvaluationOptions {
    readonly angleUnit?: AngleUnit;
    readonly ans?: number | null;
    readonly variables?: ReadonlyMap<string, number>;
}

/** `asProduct` sagt, was fehlt, falls das Wort doch ein Produkt sein sollte. */
export const unknownFunction = (word: string, asProduct = ''): CalculatorError =>
    syntaxError(`Unbekannte Funktion: ${shorten(word)}${asProduct}`);

export function missingVariable(
    variable: Extract<Expression, { readonly type: 'variable' }>,
    known: ReadonlyMap<string, unknown> = new Map(),
): CalculatorError {
    const { name } = variable;
    const word = unknownFunctionIn(variable, known);
    if (word !== null) {
        return unknownFunction(word, `. Für ein Produkt erst „${name} = 5“ zuweisen.`);
    }
    return syntaxError(`${name} hat noch keinen Wert. Mit „${name} = 5“ zuweisen.`);
}

export const missingAns = (): CalculatorError =>
    new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');

/** Nach einem Überlauf wären ∞ ÷ ∞ und ∞ − ∞ unbestimmt, obwohl der Ausdruck einen Wert hat. */
function computePart(expression: Expression, options: EvaluationOptions): number {
    const value = compute(expression, options);
    if (value === Infinity || value === -Infinity) {
        throw new CalculatorError('overflow', 'Zwischenergebnis zu groß');
    }
    return value;
}

function compute(expression: Expression, options: EvaluationOptions): number {
    const { angleUnit = 'DEG', ans = null, variables } = options;
    switch (expression.type) {
        case 'number': {
            const value = Number(expression.text);
            if (!Number.isFinite(value)) {
                throw new CalculatorError('overflow', 'Zahl zu groß');
            }
            return value;
        }
        case 'angle': {
            const [degrees = 0, minutes = 0, seconds = 0] = [
                expression.degrees,
                expression.minutes,
                expression.seconds,
            ].map(Number);
            return fromDegrees(degrees + minutes / 60 + seconds / 3600, angleUnit);
        }
        case 'constant':
            return expression.name === 'e' ? Math.E : Math.PI;
        case 'ans':
            if (ans === null) throw missingAns();
            return ans;
        case 'variable': {
            const value = variables?.get(expression.name);
            if (value === undefined) throw missingVariable(expression, variables);
            return value;
        }
        case 'group':
            return compute(expression.body, options);
        case 'negate':
            return -compute(expression.operand, options);
        case 'binary':
            return applyBinary(
                expression.operator,
                computePart(expression.left, options),
                computePart(expression.right, options),
            );
        case 'postfix':
            return applyPostfix(
                expression.operator,
                computePart(expression.operand, options),
                angleUnit,
            );
        case 'call':
            return applyFunction(
                expression.name,
                expression.values.map((value) => computePart(value, options)),
                angleUnit,
            );
    }
}

/** Meldung, wenn die Rechnung keine reelle Zahl ergibt */
export const UNDEFINED_RESULT = 'Nicht definiert';

/** Gleitkommawert eines gelesenen Ausdrucks */
export function evaluateExpression(
    expression: Expression,
    options: EvaluationOptions = {},
): number {
    const value = compute(expression, options);
    if (Number.isNaN(value)) throw undefinedValue(UNDEFINED_RESULT);
    if (!Number.isFinite(value)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    return value === 0 ? 0 : value;
}
