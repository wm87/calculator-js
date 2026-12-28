import { partsOf, variablesOf, type Expression } from '../expression/parser.ts';
import type { FunctionName } from '../expression/tokenizer.ts';
import type { Equation } from '../standard/solve.ts';
import { ANGLE_FUNCTIONS, type AngleFunction } from './angle.ts';

// --- Winkel oder Zahl ---------------------------------------------------------------------------

/** Winkel tragen das eingestellte Winkelmaß; `null`, wo beides gemeint sein kann, etwa bei 45 */
type Kind = 'angle' | 'number' | null;

const TAKING_ANGLES: ReadonlySet<FunctionName> = new Set(ANGLE_FUNCTIONS);
const GIVING_ANGLES: ReadonlySet<FunctionName> = new Set(['acos', 'asin', 'atan']);
/** Diese Funktionen lassen einen Winkel einen Winkel sein. */
const KEEPING_KIND: ReadonlySet<FunctionName> = new Set([
    'abs',
    'ceil',
    'floor',
    'max',
    'min',
    'round',
]);
const HYPERBOLIC: ReadonlySet<FunctionName> = new Set([
    'acosh',
    'asinh',
    'atanh',
    'cosh',
    'sinh',
    'tanh',
]);

/** Aus Winkeln wird durch Potenzen, Wurzeln oder Logarithmen eine Zahl. */
const numberUnlessOpen = (kind: Kind): Kind => (kind === null ? null : 'number');

function kindOfCall(name: FunctionName, argument: Kind): Kind {
    if (GIVING_ANGLES.has(name)) return 'angle';
    if (TAKING_ANGLES.has(name) || HYPERBOLIC.has(name)) return 'number';
    return KEEPING_KIND.has(name) ? argument : numberUnlessOpen(argument);
}

function kindOfProduct(left: Kind, right: Kind): Kind {
    if (left === 'angle' && right === 'angle') return 'number';
    return left === 'angle' || right === 'angle' ? 'angle' : (left ?? right);
}

function kindOf(expression: Expression): Kind {
    switch (expression.type) {
        case 'angle':
            return 'angle';
        case 'ans':
        case 'constant':
        case 'number':
        case 'variable':
            return null;
        case 'group':
            return kindOf(expression.body);
        case 'negate':
            return kindOf(expression.operand);
        case 'postfix': {
            if (expression.operator === '°') return 'angle';
            const kind = kindOf(expression.operand);
            return expression.operator === '%' ? kind : numberUnlessOpen(kind);
        }
        case 'call': {
            const [argument] = expression.values;
            return kindOfCall(expression.name, argument === undefined ? null : kindOf(argument));
        }
        case 'binary': {
            const [left, right] = [kindOf(expression.left), kindOf(expression.right)];
            switch (expression.operator) {
                case '+':
                case '-':
                case 'mod':
                    return left ?? right;
                case '×':
                    return kindOfProduct(left, right);
                case '÷':
                    return right === 'angle' ? 'number' : kindOfProduct(left, right);
                default:
                    return numberUnlessOpen(left);
            }
        }
    }
}

/** Was die Unbekannte an jeder Stelle bedeutet, wenn der ganze Ausdruck die Art `expected` hat */
function kindsIn(expression: Expression, unknown: string, expected: Kind): readonly Kind[] {
    const inside = (part: Expression, kind: Kind): readonly Kind[] => kindsIn(part, unknown, kind);
    /** Neben einem Faktor oder über einem Nenner */
    const beside = (part: Expression, other: Expression, isDivisor: boolean): readonly Kind[] => {
        if (variablesOf(other).includes(unknown)) return inside(part, 'number');
        const kind = kindOf(other);
        if (kind === null) return inside(part, expected);
        if (kind === 'number') return inside(part, expected ?? 'number');
        return inside(part, isDivisor && expected !== 'angle' ? 'angle' : 'number');
    };
    switch (expression.type) {
        case 'variable':
            return expression.name === unknown ? [expected] : [];
        case 'angle':
        case 'ans':
        case 'constant':
        case 'number':
            return [];
        case 'group':
            return inside(expression.body, expected);
        case 'negate':
            return inside(expression.operand, expected);
        case 'postfix':
            return inside(expression.operand, expression.operator === '%' ? expected : 'number');
        case 'call': {
            const isKept = KEEPING_KIND.has(expression.name);
            const kind = TAKING_ANGLES.has(expression.name) ? 'angle' : 'number';
            return expression.values.flatMap((value) => inside(value, isKept ? expected : kind));
        }
        case 'binary': {
            const { operator, left, right } = expression;
            switch (operator) {
                case '+':
                case '-':
                case 'mod':
                    return [
                        ...inside(left, kindOf(right) ?? expected),
                        ...inside(right, kindOf(left) ?? expected),
                    ];
                case '×':
                    return [...beside(left, right, false), ...beside(right, left, false)];
                case '÷':
                    return [...beside(left, right, true), ...inside(right, 'number')];
                default:
                    return [...inside(left, 'number'), ...inside(right, 'number')];
            }
        }
    }
}

/**
 * Ob die Lösungen einer Gleichung Winkel sind. In sin(x) = 1/2 und x + 30° = 90° ist x ein Winkel, in
 * arctan(x) = 45 oder x² = 4 eine Zahl. Lässt die Gleichung beides zu, ist hier ein Winkel gemeint.
 */
export function isAngleUnknown({ unknown, left, right }: Equation): boolean {
    const kinds = [
        ...kindsIn(left, unknown, kindOf(right)),
        ...kindsIn(right, unknown, kindOf(left)),
    ];
    return kinds.includes('angle') || !kinds.includes('number');
}

// --- Worum es im Ausdruck geht -------------------------------------------------------------------

export interface Focus {
    /** Winkel, den der Einheitskreis zeigt; `null`, wenn das Ergebnis selbst der Winkel ist */
    readonly angle: Expression | null;
    readonly name: AngleFunction | null;
    /** Umkehrfunktion an oberster Stelle: arcsin(0.5) */
    readonly inverse: 'cos' | 'sin' | 'tan' | null;
    readonly argument: Expression | null;
    /** Hyperbelfunktionen und Verhältnisse von Winkeln liefern Zahlen, keine Winkel. */
    readonly isAngle: boolean;
}

const INVERSES: Readonly<Partial<Record<FunctionName, 'cos' | 'sin' | 'tan'>>> = {
    asin: 'sin',
    acos: 'cos',
    atan: 'tan',
};

const isAngleFunction = (name: FunctionName): name is AngleFunction =>
    (ANGLE_FUNCTIONS as readonly string[]).includes(name);

/** Findet den Winkel, um den es geht: das Argument der ersten Winkelfunktion oder das Ergebnis. */
export function focusOf(expression: Expression): Focus {
    const nothing: Focus = {
        angle: null,
        name: null,
        inverse: null,
        argument: null,
        isAngle: true,
    };
    if (expression.type === 'call') {
        const inverse = INVERSES[expression.name] ?? null;
        const [argument] = expression.values;
        if (inverse !== null && argument !== undefined) return { ...nothing, inverse, argument };
    }
    const calls = partsOf(expression).filter((part) => part.type === 'call');
    for (const { name, values } of calls) {
        const [argument] = values;
        if (argument === undefined || !isAngleFunction(name)) continue;
        return { ...nothing, angle: argument, name, argument };
    }
    return { ...nothing, isAngle: kindOf(expression) !== 'number' };
}
