import { row, text, writeTerm, type Notation } from '../calculus/notation.ts';
import { isFunction, mapChildren, subtermsOf, type Term } from '../calculus/term.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import { partsOf, type Expression } from '../expression/parser.ts';
import type { FunctionName } from '../expression/tokenizer.ts';
import { fromRadianTerm, toRadianTerm } from './exact.ts';

/** Was eine Rechnung und ihr Ergebnis mit dem eingestellten Winkelmaß zu tun haben */

const DIRECT: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'cos',
    'cot',
    'csc',
    'sec',
    'sin',
    'tan',
]);
const INVERSE: ReadonlySet<FunctionName> = new Set<FunctionName>(['acos', 'asin', 'atan']);
/** Runden, Auswählen und der Betrag machen aus einem Winkel wieder einen. */
const KEEPING: ReadonlySet<FunctionName> = new Set<FunctionName>([
    'abs',
    'ceil',
    'floor',
    'max',
    'min',
    'round',
]);

/** Auch 30° rechnet je nach Winkelmaß um: 30 in DEG, π/6 in RAD. */
const usesUnit = (part: Expression): boolean =>
    part.type === 'angle' ||
    (part.type === 'postfix' && part.operator === '°') ||
    (part.type === 'call' && (DIRECT.has(part.name) || INVERSE.has(part.name)));

/** Ob der Wert vom Winkelmaß abhängt */
export const dependsOnUnit = (expression: Expression): boolean =>
    partsOf(expression).some(usesUnit);

/** Ob der Wert selbst ein Winkel im eingestellten Maß ist, wie arctan(1) und 30° ÷ 2, nicht sin(30) */
export function isAngle(expression: Expression): boolean {
    switch (expression.type) {
        case 'angle':
            return true;
        case 'group':
            return isAngle(expression.body);
        case 'negate':
            return isAngle(expression.operand);
        case 'postfix':
            if (expression.operator === '°') return true;
            return expression.operator === '%' && isAngle(expression.operand);
        case 'call':
            if (INVERSE.has(expression.name)) return true;
            return KEEPING.has(expression.name) && expression.values.some(isAngle);
        case 'binary': {
            const [left, right] = [isAngle(expression.left), isAngle(expression.right)];
            // Addieren lässt sich nur Gleichartiges; in arctan(2) + 90 ist auch 90 ein Winkel.
            if (expression.operator === '+' || expression.operator === '-') return left || right;
            if (expression.operator === '×') return left !== right;
            if (expression.operator === '÷') return left && !right;
            return expression.operator === 'mod' && left;
        }
        case 'ans':
        case 'constant':
        case 'number':
        case 'variable':
            return false;
    }
}

type AngleFunction = 'acos' | 'asin' | 'atan' | 'cos' | 'sin' | 'tan';

/**
 * Funktion eines Winkels im eingestellten Maß. Die Computeralgebra kennt nur das Bogenmaß: Für sie
 * wäre sin(π) auch in Grad null und √(sin(41)) nicht erklärt. Damit sie den Term nur schreibt und
 * nichts daran ausrechnet, gilt er nicht als konstant.
 */
const opaque = (name: AngleFunction, argument: Term): Term => ({
    type: 'function',
    name,
    argument,
    key: `(${name}° ${argument.key})`,
    isConstant: false,
});

/** Rechnet einen Term vom Bogenmaß in das eingestellte Maß um; er ist nur noch zum Schreiben da. */
export function inUnit(term: Term, unit: AngleUnit): Term {
    // Die Kinder sind schon umgerechnet; entschieden wird deshalb am ursprünglichen Term.
    if (isFunction(term, 'sin', 'cos', 'tan')) {
        return opaque(term.name, inUnit(fromRadianTerm(term.argument, unit), unit));
    }
    if (isFunction(term, 'asin', 'acos', 'atan')) {
        return toRadianTerm(opaque(term.name, inUnit(term.argument, unit)), unit);
    }
    return mapChildren(term, (part) => inUnit(part, unit));
}

/**
 * Schreibt einen exakten Wert so, wie er im eingestellten Winkelmaß einzugeben wäre: In DEG heißt es
 * sin(41) (DEG) und nicht sin(41·π/180).
 */
export function writeInUnit(term: Term, unit: AngleUnit): Notation {
    const hasAngle = subtermsOf(term).some((part) =>
        isFunction(part, 'acos', 'asin', 'atan', 'cos', 'sin', 'tan'),
    );
    return hasAngle ? row(writeTerm(inUnit(term, unit)), text(` (${unit})`)) : writeTerm(term);
}
