import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { parseExpression, variablesOf } from '../expression/parser.ts';
import { evaluateExactly, type Environment } from '../standard/exact.ts';
import { PartError, solveTriangle, type Part, type TriangleResult } from './triangle.ts';

function readPart(source: string, environment: Environment): Value {
    const expression = parseExpression(source);
    // Variablen gibt es hier nicht; aus „3 cm“ würde sonst ein Rat zum Zuweisen von c.
    if (variablesOf(expression).length > 0) {
        throw new CalculatorError('input', 'bitte nur Zahlen ohne Einheit');
    }
    return evaluateExactly(expression, environment);
}

/** Löst ein Dreieck aus dem Text seiner Felder; leere zählen nicht. Ein `PartError` nennt das Feld. */
export function readTriangle(
    fields: Iterable<readonly [part: Part, source: string]>,
    environment: Environment,
): TriangleResult {
    const given = new Map<Part, Value>();
    for (const [part, source] of fields) {
        if (source.trim() === '') continue;
        try {
            given.set(part, readPart(source, environment));
        } catch (error) {
            if (error instanceof CalculatorError) throw new PartError(part, error);
            throw error;
        }
    }
    return solveTriangle(given, environment.angleUnit);
}
