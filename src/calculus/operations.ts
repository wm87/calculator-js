import { text, toText } from '../core/calculus/notation.ts';
import { parseBound, parseConstant, parseFunction } from '../core/calculus/parse.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
    type DerivativeOrder,
} from '../core/calculus/reports.ts';
import type { Value } from '../core/calculus/value.ts';
import { CalculatorError } from '../core/errors.ts';
import { mentionsAns } from '../core/expression/ans.ts';
import { writeNamed } from '../core/standard/result.ts';

/** Was ANA rechnen kann, aus welchen Feldern, und wie eine Rechnung im Verlauf heißt */

type OperationId = 'antiderivative' | 'first' | 'integral' | 'second' | 'tangent' | 'third';

export interface Inputs {
    readonly expression: string;
    readonly position: string;
    readonly from: string;
    readonly to: string;
}
export type InputName = keyof Inputs;

export interface Operation {
    readonly id: OperationId;
    readonly label: string;
    readonly title: string;
    /** Felder, die in die Rechnung eingehen; so werden sie auch gelesen. */
    readonly fields: readonly InputName[];
    /** Das Ergebnis ist eine Zahl für ANS; Ableitungen und Stammfunktionen lassen ANS stehen. */
    readonly isNumeric?: boolean;
    readonly run: (inputs: Inputs, ans: Value | null) => CalculusReport;
    /** Grenzen oder Stelle für den Verlauf */
    readonly describe?: (inputs: Inputs) => string;
}

export interface HistoryEntry {
    readonly operation: Operation;
    readonly inputs: Inputs;
    /** ANS zum Zeitpunkt der Rechnung, wenn sie es benutzt */
    readonly ans: Value | null;
    readonly report: CalculusReport;
}

export const DEFAULTS: Inputs = { expression: '', position: '0', from: '0', to: '1' };

const derive =
    (order: DerivativeOrder): Operation['run'] =>
    ({ expression }, ans) =>
        reportDerivative(expression, order, ans);

export const OPERATIONS: readonly Operation[] = [
    { id: 'first', label: 'f′', title: 'Erste Ableitung', fields: ['expression'], run: derive(1) },
    {
        id: 'second',
        label: 'f″',
        title: 'Zweite Ableitung',
        fields: ['expression'],
        run: derive(2),
    },
    { id: 'third', label: 'f‴', title: 'Dritte Ableitung', fields: ['expression'], run: derive(3) },
    {
        id: 'tangent',
        label: 'Tang.',
        title: 'Tangente und Normale bei x₀',
        fields: ['expression', 'position'],
        isNumeric: true,
        run: ({ expression, position }, ans) => reportTangent(expression, position, ans),
        describe: ({ position }) => `bei ${position.trim()}`,
    },
    {
        id: 'antiderivative',
        label: '∫ dx',
        title: 'Stammfunktion',
        fields: ['expression'],
        run: ({ expression }, ans) => reportAntiderivative(expression, ans),
    },
    {
        id: 'integral',
        label: '∫ₐᵇ dx',
        title: 'Bestimmtes Integral von a bis b',
        fields: ['expression', 'from', 'to'],
        isNumeric: true,
        run: ({ expression, from, to }, ans) => reportIntegral(expression, from, to, ans),
        describe: ({ from, to }) => `von ${from.trim()} bis ${to.trim()}`,
    },
];

/** Einstieg für den leeren Zustand: je ein typischer Fall */
export const EXAMPLES: readonly {
    readonly inputs: Partial<Inputs> & Pick<Inputs, 'expression'>;
    readonly operation: OperationId;
    readonly note: string;
}[] = [
    { inputs: { expression: 'x²·sin(3x)' }, operation: 'first', note: 'ableiten' },
    { inputs: { expression: '1/(2+cos(x))' }, operation: 'antiderivative', note: 'integrieren' },
    {
        inputs: { expression: 'e^(-x²)', from: '-∞', to: '∞' },
        operation: 'integral',
        note: 'von −∞ bis ∞',
    },
    { inputs: { expression: '√x', position: '4' }, operation: 'tangent', note: 'Tangente bei 4' },
];

const EMPTY_EXPRESSION = 'Bitte eine Funktion eingeben, z. B. x²·sin(x).';

// --- Rechnen -------------------------------------------------------------------------------------

/** Führt die Rechnung aus. Von ANS merkt sie sich den Wert, wenn eines ihrer Felder es nennt. */
export function calculate(operation: Operation, inputs: Inputs, ans: Value | null): HistoryEntry {
    if (inputs.expression.trim() === '') throw new CalculatorError('input', EMPTY_EXPRESSION);
    const report = operation.run(inputs, ans);
    const usesAns = operation.fields.some((name) => mentionsAns(inputs[name]));
    return { operation, inputs, ans: usesAns ? ans : null, report };
}

/**
 * Bezeichnung im Verlauf mit allem, wovon das Ergebnis abhängt: `∫ₐᵇ Ans·x² (von 0 bis 2, Ans = 7)`
 */
export function titleOf({ operation, inputs, ans, report }: HistoryEntry): string {
    const details = [
        ...(operation.describe === undefined ? [] : [operation.describe(inputs)]),
        ...(ans === null ? [] : [toText(writeNamed(text('Ans'), ans))]),
    ];
    const addition = details.length === 0 ? '' : ` (${details.join(', ')})`;
    return `${report.title}  ${inputs.expression.trim()}${addition}`;
}

/** Ergebnis im Verlauf; dort steht die Aufgabe schon davor, ein Gleichheitszeichen erübrigt sich. */
export const outcomeOf = ({ report }: HistoryEntry): string =>
    toText(report.summary).trim().replace(/^= /, '');

// --- Fehlerhafte Eingaben ------------------------------------------------------------------------

/** Liest ein Feld für sich; der Name steht in der Meldung, wenn dort ein x auftaucht. */
const READERS: Readonly<Record<InputName, (source: string, ans: Value | null) => unknown>> = {
    expression: parseFunction,
    position: (source, ans) => parseConstant(source, 'Die Stelle x₀', ans),
    from: (source, ans) => parseBound(source, 'Die untere Grenze', ans),
    to: (source, ans) => parseBound(source, 'Die obere Grenze', ans),
};

/**
 * Erstes Feld der Rechnung, das sich nicht lesen lässt; `null`, wenn der Fehler erst beim Rechnen
 * entsteht und deshalb zu keinem einzelnen Feld gehört
 */
export function findInvalidInput(
    { fields }: Operation,
    inputs: Inputs,
    ans: Value | null,
): InputName | null {
    const isUnreadable = (name: InputName): boolean => {
        try {
            READERS[name](inputs[name], ans);
            return name === 'expression' && inputs.expression.trim() === '';
        } catch (error) {
            if (error instanceof CalculatorError) return true;
            throw error;
        }
    };
    return fields.find(isUnreadable) ?? null;
}

const FIELD_NAMES: Readonly<Record<Exclude<InputName, 'expression'>, string>> = {
    position: 'Stelle x₀',
    from: 'Untere Grenze a',
    to: 'Obere Grenze b',
};
/** Dieser Rat gilt für f(x); wer ihm in einer Grenze folgte, bekäme die nächste Fehlermeldung. */
const HINT_FOR_FUNCTIONS = ' Die Variable heißt x.';

/** Nennt vor der Meldung das Feld, wenn es eine Stelle oder Grenze ist und noch nicht dasteht. */
export function describeInvalid(name: InputName | null, explanation: string): string {
    if (name === null || name === 'expression') return explanation;
    if (explanation.endsWith('darf kein x enthalten')) return explanation;
    return `${FIELD_NAMES[name]}: ${explanation.replace(HINT_FOR_FUNCTIONS, '')}`;
}
