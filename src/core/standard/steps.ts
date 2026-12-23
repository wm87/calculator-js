import { parentheses, type Notation } from '../calculus/notation.ts';
import { isNegative, type Term } from '../calculus/term.ts';
import type { Value } from '../calculus/value.ts';
import type { Expression } from '../expression/parser.ts';
import type { BinaryOperator } from '../expression/tokenizer.ts';
import { evaluateExactly, type Environment } from './exact.ts';
import { present } from './result.ts';
import { writeExpression } from './write.ts';

export interface CalculationStep {
    readonly rule: string;
    /** Der ganze Ausdruck nach diesem Schritt */
    readonly formula: Notation;
}

const MAX_STEPS = 30;

const RULES: Readonly<Record<BinaryOperator, string>> = {
    '+': 'Addieren',
    '-': 'Subtrahieren',
    '×': 'Multiplizieren',
    '÷': 'Dividieren',
    '^': 'Potenzieren',
    mod: 'Rest bestimmen',
    nCr: 'Kombinationen zählen',
    nPr: 'Anordnungen zählen',
};
const POSTFIX_RULES = {
    '!': 'Fakultät',
    '%': 'Prozent: durch 100',
    '°': 'Grad umrechnen',
    '²': 'Quadrieren',
    '³': 'Hoch drei',
} as const;

/** Rechenoperationen in der Reihenfolge, in der sie nach den Vorrangregeln an die Reihe kommen */
function operationsOf(expression: Expression): Expression[] {
    switch (expression.type) {
        case 'angle':
        case 'number':
        case 'constant':
            return [];
        case 'ans':
        case 'variable':
            return [expression];
        case 'group':
            return operationsOf(expression.body);
        case 'negate':
            return operationsOf(expression.operand);
        case 'postfix':
            return [...operationsOf(expression.operand), expression];
        case 'binary':
            return [
                ...operationsOf(expression.left),
                ...operationsOf(expression.right),
                expression,
            ];
        case 'call':
            return [...expression.values.flatMap(operationsOf), expression];
    }
}

function ruleOf(expression: Expression): string {
    switch (expression.type) {
        case 'binary':
            return RULES[expression.operator];
        case 'postfix':
            return POSTFIX_RULES[expression.operator];
        case 'call':
            if (expression.name === '√' || expression.name === '∛') return 'Wurzel ziehen';
            if (expression.name === 'abs') return 'Betrag';
            return `${expression.name} berechnen`;
        case 'ans':
        case 'variable':
            return 'Wert einsetzen';
        case 'angle':
        case 'constant':
        case 'group':
        case 'negate':
        case 'number':
            return '';
    }
}

/** Negative Werte und Summen brauchen in ihrer neuen Umgebung Klammern. */
function needsParentheses({ value, exact }: Value): boolean {
    return exact === null ? value < 0 : isNegative(exact) || exact.type === 'sum';
}

/** Rechnet Schritt für Schritt und zeigt jeweils den verbleibenden Ausdruck. */
export function explain(expression: Expression, environment: Environment): CalculationStep[] {
    const values = new Map<Expression, Value>();
    const operations = operationsOf(expression);
    if (operations.length > MAX_STEPS) return [];
    const terms = (part: Expression): Term | undefined => values.get(part)?.exact ?? undefined;
    return operations.map((operation, index) => {
        values.set(operation, evaluateExactly(operation, environment, terms));
        const isLast = index === operations.length - 1;
        const written = writeExpression(expression, (part) => {
            // Klammern um einen fertigen Wert fallen weg.
            const inner = part.type === 'group' ? part.body : part;
            const value = values.get(inner);
            if (value === undefined) return undefined;
            const { main } = present(value);
            return needsParentheses(value) && !isLast ? parentheses(main) : main;
        });
        return { rule: ruleOf(operation), formula: written };
    });
}
