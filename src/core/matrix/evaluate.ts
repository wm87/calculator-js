import { CalculatorError } from '../errors.ts';
import { evaluateExpression, type AngleUnit } from '../expression/evaluator.ts';
import { parseExpression, variablesOf, type Expression } from '../expression/parser.ts';
import { withBudget } from '../budget.ts';
import { toRational } from '../calculus/value.ts';
import { evaluateExactly } from '../standard/exact.ts';
import { NotExact } from '../standard/formula.ts';
import { translatorOf } from '../standard/translate.ts';
import {
    decomposeLu,
    determinant,
    invert,
    kernelOf,
    reduce,
    solve,
    type Step,
} from './elimination.ts';
import {
    bitsOf,
    boundOf,
    entryToNumber,
    inCommonField,
    isExact,
    isExactZero,
    isRational,
    isZero,
    negateEntry,
    reveal,
    ROUNDED,
    rounded,
    settle,
    SMALLEST_SHOWN,
    toRounded,
    type Entry,
    type Field,
    type Matrix,
    type Rounded,
} from './field.ts';
import { certainDigits, formatBound, formatRange, typesetMinus } from './format.ts';
import { powerExactly } from './integer.ts';
import { decomposeQr } from './orthogonal.ts';
import { MAX_ENTRY_BITS, MAX_EXPONENT, powerOfEntry, reciprocal, rootOfEntry } from './power.ts';
import { enclose, resolveSteps, tooVague } from './propagate.ts';
import { conditionOf, normOf } from './singular.ts';
import {
    add,
    columnsOf,
    describeSize,
    entryAt,
    identity,
    multiply,
    power,
    requireSquare,
    scale,
    trace,
    transpose,
} from './matrix.ts';
import { parseRational, rational, ZERO } from '../exact/rational.ts';
import { clearDenominators, eigenvalues, type Eigenvalue } from './spectral.ts';
import {
    LATEX,
    namesIn,
    parse,
    parseRounded,
    print,
    PRODUCT,
    ROUNDED_NUMBER,
    type BinaryOperator,
    type FunctionName,
    type MatrixName,
    type Node,
} from './syntax.ts';

export type Value =
    | { readonly type: 'matrix'; readonly rows: Matrix }
    | { readonly type: 'scalar'; readonly value: Entry };

/** `E` ist ein Vielfaches der Einheitsmatrix, dessen Größe erst der Zusammenhang festlegt. */
type Operand = Value | { readonly type: 'identity'; readonly factor: Entry };

export interface Scope {
    readonly matrix: (name: MatrixName) => Matrix;
    readonly ans: Value | null;
}

/** Bezeichnung eines Teils; in LaTeX steht sie anders da als in der Anzeige. */
interface Named {
    readonly name?: string;
    readonly latex?: string;
}

export type Part =
    | { readonly type: 'eigenvalue'; readonly eigenvalue: Eigenvalue }
    | (Named & { readonly type: 'matrix'; readonly rows: Matrix })
    | (Named & { readonly type: 'scalar'; readonly value: Entry })
    /** Ein Satz; `latex` nur, wenn eine Formel darin steht */
    | { readonly type: 'text'; readonly text: string; readonly latex?: string };

/** Rechenweg; bei erweiterten Matrizen trennt `split` die linke von der rechten Seite. */
export interface Derivation {
    readonly start: Matrix;
    readonly steps: readonly Step[];
    readonly split: number;
}

export interface Report {
    readonly label: string;
    readonly parts: readonly Part[];
    /** Hauptergebnis, mit dem sich über ANS weiterrechnen lässt. */
    readonly value: Value | null;
    readonly derivation: Derivation | null;
}

/** Genügt für Zerlegungen von 8×8-Matrizen mit langen Brüchen; darüber wartete man Sekunden. */
const MAX_STEPS = 2_500_000;

const PERCENT = rational(1n, 100n);
const NUMERIC_NOTE = 'Numerisch bestimmt, denn die Einträge sind gerundet.';

/** Laufende Rechnung; sie merkt sich, worauf ihr Ergebnis außer auf den Matrizen beruht. */
interface Evaluation extends Scope {
    readonly notes: Set<string>;
}

/**
 * Gerundete Einträge können beweisen, dass ein Pivot nicht null ist, aber nicht, dass er es ist. Wo
 * ein Ergebnis darauf beruht, steht dieser Hinweis dabei, auch wenn es nur ein Zwischenschritt war.
 */
function noteIf(isOpen: boolean, { notes }: Evaluation): void {
    if (isOpen) notes.add(NUMERIC_NOTE);
}

const integer = (value: number): Entry => rational(BigInt(value));

/** Ergebnis eines Rechenschritts; Reste sind 0, und zu Großes bricht ab, statt ∞ zu heißen. */
function checked(entry: Entry): Entry {
    if (isRational(entry)) return bitsOf(entry) > MAX_ENTRY_BITS ? toRounded(entry) : entry;
    if (!Number.isFinite(boundOf(entry))) {
        throw new CalculatorError('overflow', 'Ergebnis zu groß');
    }
    // 0·√2 und ganze Zahlen neben gerundeten sind genau.
    return entry.error === 0 ? reveal(entry) : settle(entry);
}

const scalar = (value: Entry): Value => ({ type: 'scalar', value: checked(value) });
const multiple = (factor: Entry): Operand => ({ type: 'identity', factor: checked(factor) });

function matrix(rows: Matrix): Extract<Value, { readonly type: 'matrix' }> {
    const isLong = rows.flat().some((entry) => bitsOf(entry) > MAX_ENTRY_BITS);
    return {
        type: 'matrix',
        rows: rows.map((row) => row.map((entry) => checked(isLong ? toRounded(entry) : entry))),
    };
}

function combine(
    a: Entry,
    b: Entry,
    operation: <T extends Entry>(field: Field<T>, a: T, b: T) => T,
): Entry {
    return inCommonField<Entry>([[[a]], [[b]]], (field, left, right) =>
        operation(field, entryAt(left, 0, 0), entryAt(right, 0, 0)),
    );
}

const product = (a: Entry, b: Entry): Entry => combine(a, b, (field, x, y) => field.multiply(x, y));
const sum = (a: Entry, b: Entry): Entry => combine(a, b, (field, x, y) => field.add(x, y));

function scaleBy(factor: Entry, rows: Matrix): Matrix {
    return inCommonField<Matrix>([[[factor]], rows], (field, single, target) =>
        scale(field, entryAt(single, 0, 0), target),
    );
}

function addMatrices(a: Matrix, b: Matrix): Matrix {
    return inCommonField<Matrix>([a, b], (field, x, y) => add(field, x, y));
}

function addOperands(left: Operand, right: Operand): Operand {
    if (left.type === 'scalar' && right.type === 'scalar') {
        return scalar(sum(left.value, right.value));
    }
    if (left.type === 'identity' && right.type === 'identity') {
        return multiple(sum(left.factor, right.factor));
    }
    if (left.type === 'matrix' && right.type === 'matrix') {
        return matrix(addMatrices(left.rows, right.rows));
    }
    if (left.type === 'scalar' || right.type === 'scalar') {
        throw new CalculatorError(
            'dimension',
            'Zahl und Matrix lassen sich nicht addieren. Gemeint ist vielleicht ein Vielfaches von E, etwa A + 2E.',
        );
    }
    const [known, other] = left.type === 'matrix' ? [left, right] : [right, left];
    if (known.type !== 'matrix' || other.type !== 'identity') throw new TypeError('Unerreichbar');
    requireSquare(known.rows, 'Addieren von E');
    const unit = inCommonField<Matrix>([known.rows], (field) => identity(field, known.rows.length));
    return matrix(addMatrices(known.rows, scaleBy(other.factor, unit)));
}

function multiplyOperands(left: Operand, right: Operand): Operand {
    if (left.type === 'matrix' && right.type === 'matrix') {
        return matrix(
            inCommonField<Matrix>([left.rows, right.rows], (field, a, b) => multiply(field, a, b)),
        );
    }
    const factorOf = (operand: Operand): Entry | null => {
        if (operand.type === 'scalar') return operand.value;
        return operand.type === 'identity' ? operand.factor : null;
    };
    const [a, b] = [factorOf(left), factorOf(right)];
    if (a !== null && right.type === 'matrix') return matrix(scaleBy(a, right.rows));
    if (b !== null && left.type === 'matrix') return matrix(scaleBy(b, left.rows));
    if (a === null || b === null) throw new TypeError('Unerreichbar');
    return left.type === 'identity' || right.type === 'identity'
        ? multiple(product(a, b))
        : scalar(product(a, b));
}

function divideOperands(left: Operand, right: Operand): Operand {
    if (right.type !== 'scalar') {
        throw new CalculatorError(
            'dimension',
            'Durch eine Matrix lässt sich nicht teilen. Stattdessen mit der Inversen malnehmen, etwa A·B⁻¹.',
        );
    }
    return multiplyOperands(left, scalar(reciprocal(right.value)));
}

function singular(name: string, isKnown: boolean): CalculatorError {
    return new CalculatorError(
        'domain',
        isKnown
            ? `${name} ist singulär (det = 0) und hat keine Inverse.`
            : `${name} ist numerisch singulär (det ≈ 0). Ob es eine Inverse gibt, lassen die gerundeten Einträge offen.`,
    );
}

function inverseOf(rows: Matrix, name: string): { rows: Matrix; derivation: Derivation } {
    requireSquare(rows, 'Die Inverse');
    return inCommonField([rows], (field, source) => {
        const { inverse, steps } = invert(field, source);
        if (inverse === null) throw singular(name, isExact(source));
        const size = source.length;
        const start = source.map((row, index) => [...row, ...(identity(field, size)[index] ?? [])]);
        return { rows: inverse, derivation: { start, steps, split: size } };
    });
}

function powerOfMatrix(rows: Matrix, exponent: number): Matrix {
    const exact = isExact(rows) ? powerExactly(rows, exponent) : null;
    if (exact !== null) return exact;
    const inexact = rows.map((row) => row.map(toRounded));
    return power(inexact, exponent, identity(ROUNDED, rows.length), (a, b) =>
        multiply(ROUNDED, a, b),
    );
}

function raise(base: Operand, exponent: Operand, name: string): Operand {
    if (exponent.type !== 'scalar') {
        throw new CalculatorError('dimension', 'Der Exponent muss eine Zahl sein.');
    }
    const { value } = exponent;
    if (base.type === 'scalar') {
        // Bei Matrizen und Vielfachen von E ist A⁰ = E dagegen sinnvoll.
        if (isZero(base.value) && isZero(value)) {
            throw new CalculatorError('domain', '0⁰ ist nicht definiert');
        }
        return scalar(powerOfEntry(base.value, value));
    }
    const count = entryToNumber(value);
    if (!isRational(value) || value.d !== 1n || Math.abs(count) > MAX_EXPONENT) {
        throw new CalculatorError(
            'domain',
            `Matrizen lassen sich nur mit ganzen Zahlen bis ±${MAX_EXPONENT} potenzieren.`,
        );
    }
    if (base.type === 'identity') {
        return multiple(powerOfEntry(base.factor, value));
    }
    requireSquare(base.rows, 'Eine Potenz');
    const rows = count < 0 ? inverseOf(base.rows, name).rows : base.rows;
    return matrix(powerOfMatrix(rows, Math.abs(count)));
}

function negateOperand(operand: Operand): Operand {
    if (operand.type === 'scalar') return scalar(negateEntry(operand.value));
    if (operand.type === 'identity') return multiple(negateEntry(operand.factor));
    return { type: 'matrix', rows: operand.rows.map((row) => row.map(negateEntry)) };
}

function applyBinary(operator: BinaryOperator, left: Operand, right: Operand): Operand {
    switch (operator) {
        case '+':
            return addOperands(left, right);
        case '-':
            return addOperands(left, negateOperand(right));
        case '·':
            return multiplyOperands(left, right);
        case '÷':
            return divideOperands(left, right);
    }
}

function requireMatrix(operand: Operand): Matrix {
    if (operand.type === 'matrix') return operand.rows;
    throw new CalculatorError(
        'dimension',
        operand.type === 'scalar'
            ? 'Hier wird eine Matrix gebraucht, keine Zahl.'
            : 'Die Größe von E ist hier unklar.',
    );
}

function transposeOf(operand: Operand): Operand {
    return operand.type === 'matrix' ? { type: 'matrix', rows: transpose(operand.rows) } : operand;
}

function determinantOf(rows: Matrix): Entry {
    requireSquare(rows, 'Die Determinante');
    return inCommonField<Entry>([rows], (field, source) => determinant(field, source).value);
}

function rankOf(rows: Matrix, evaluation: Evaluation): number {
    return inCommonField([rows], (field, source) => {
        const { pivotColumns, isRankOpen } = reduce(field, source);
        noteIf(isRankOpen, evaluation);
        return pivotColumns.length;
    });
}

function requireCondition(rows: Matrix): Entry {
    const condition = conditionOf(rows);
    switch (condition.type) {
        case 'known':
            return condition.value;
        case 'infinite':
            throw new CalculatorError('domain', 'Voller Rang fehlt, die Kondition ist unendlich.');
        case 'open': {
            const least = formatBound(condition.least, 'down');
            throw new CalculatorError(
                'undecided',
                `Ob voller Rang vorliegt, bleibt im Rahmen der Rundung offen. Die Kondition ist mindestens ${least}.`,
            );
        }
    }
}

function callFunction(
    name: FunctionName,
    [first]: readonly Operand[],
    evaluation: Evaluation,
): Operand {
    if (first === undefined) throw new TypeError('Argument fehlt');
    if (name === 'root') {
        if (first.type !== 'scalar') {
            throw new CalculatorError('dimension', 'Die Wurzel gibt es hier nur für Zahlen.');
        }
        return scalar(rootOfEntry(first.value));
    }

    const rows = requireMatrix(first);
    switch (name) {
        case 'determinant':
            return scalar(determinantOf(rows));
        case 'trace':
            requireSquare(rows, 'Die Spur');
            return scalar(inCommonField<Entry>([rows], (field, source) => trace(field, source)));
        case 'rank':
            return scalar(integer(rankOf(rows, evaluation)));
        case 'norm':
            return scalar(normOf(rows));
        case 'condition':
            return scalar(requireCondition(rows));
        case 'rref':
            return inCommonField([rows], (field, source) => {
                const reduction = reduce(field, source);
                noteIf(reduction.isOpen, evaluation);
                return matrix(reduction.matrix);
            });
        case 'eigen':
        case 'kernel':
        case 'lu':
        case 'qr':
        case 'solve':
            throw new CalculatorError(
                'syntax',
                'Zerlegungen, Kern, Eigenwerte und solve können nur für sich allein stehen.',
            );
    }
}

function evaluateNode(node: Node, scope: Evaluation): Operand {
    switch (node.type) {
        case 'number':
            return scalar(node.value);
        case 'identity':
            return { type: 'identity', factor: integer(1) };
        case 'matrix':
            return { type: 'matrix', rows: scope.matrix(node.name) };
        case 'ans':
            if (scope.ans === null) {
                throw new CalculatorError('ans-unavailable', 'ANS ist noch nicht verfügbar');
            }
            return scope.ans;
        case 'negate':
            return negateOperand(evaluateNode(node.operand, scope));
        case 'percent':
            return multiplyOperands(scalar(PERCENT), evaluateNode(node.operand, scope));
        case 'transpose':
            return transposeOf(evaluateNode(node.operand, scope));
        case 'power':
            return raise(
                evaluateNode(node.base, scope),
                evaluateNode(node.exponent, scope),
                print(node.base),
            );
        case 'binary':
            return applyBinary(
                node.operator,
                evaluateNode(node.left, scope),
                evaluateNode(node.right, scope),
            );
        case 'call':
            return callFunction(
                node.name,
                node.args.map((argument) => evaluateNode(argument, scope)),
                scope,
            );
    }
}

/** Ergebnis samt Rechenweg, noch ohne die Hinweise aus der Rechnung */
function report(
    label: string,
    value: Value | null,
    parts: readonly Part[],
    derivation: Derivation | null = null,
): Report {
    if (derivation === null || derivation.steps.length === 0) {
        return { label, value, parts, derivation: null };
    }
    const steps = derivation.steps.map((step) => ({ ...step, matrix: step.matrix.map(tidyRow) }));
    return { label, value, parts, derivation: { ...derivation, steps } };
}

/** Reste stehen auch im Rechenweg als 0. */
const tidyRow = (row: readonly Entry[]): Entry[] =>
    row.map((entry) => (isRational(entry) ? entry : settle(entry)));

/** Eine Zahl ohne feststehende Ziffer wäre geraten; ihr Bereich ist dagegen bewiesen. */
function requireDigits(value: Entry): void {
    if (isRational(value) || certainDigits(value) > 0) return;
    const [low, high] = formatRange(value);
    const range = typesetMinus(`${low} und ${high}`);
    throw new CalculatorError(
        'undecided',
        `Die gerundeten Zahlen sind dafür nicht genau genug: Das Ergebnis liegt zwischen ${range}.`,
    );
}

function reportValue(label: string, operand: Operand, derivation?: Derivation): Report {
    if (operand.type === 'identity') requireMatrix(operand);
    const value = operand as Value;
    if (value.type === 'scalar') requireDigits(value.value);
    return report(label, value, [value], derivation);
}

/** Ausdruck in beiden Schreibweisen */
type Name = Required<Named>;

const nameOf = (node: Node, context?: number): Name => ({
    name: print(node, context),
    latex: print(node, context, LATEX),
});

function reportLu(label: string, { name, latex }: Name, rows: Matrix, notes: Evaluation): Report {
    return inCommonField([rows], (field, start) => {
        const { permutation, lower, upper, swaps, isOpen, steps } = decomposeLu(field, start);
        noteIf(isOpen, notes);
        const factors: Part[] = [
            { ...matrix(lower), name: 'L' },
            { ...matrix(upper), name: 'U' },
        ];
        const heading: Part =
            swaps === 0
                ? {
                      type: 'text',
                      text: `${name} = L·U`,
                      latex: `\\text{$${latex} = L \\cdot U$}`,
                  }
                : {
                      type: 'text',
                      text: `P·${name} = L·U mit Zeilentausch P`,
                      latex: `\\text{$P \\cdot ${latex} = L \\cdot U$ mit Zeilentausch P}`,
                  };
        const parts: Part[] =
            swaps === 0 ? factors : [{ type: 'matrix', name: 'P', rows: permutation }, ...factors];
        return report(label, null, [heading, ...parts], { start, steps, split: 0 });
    });
}

function reportQr(label: string, { name, latex }: Name, rows: Matrix, notes: Evaluation): Report {
    const { q, r, isOpen } = decomposeQr(rows);
    noteIf(isOpen, notes);
    return report(label, null, [
        {
            type: 'text',
            text: `${name} = Q·R mit orthogonalem Q`,
            latex: `\\text{$${latex} = Q \\cdot R$ mit orthogonalem Q}`,
        },
        { ...matrix(q), name: 'Q' },
        { ...matrix(r), name: 'R' },
    ]);
}

const DIAGONALIZABLE = 'Diagonalisierbar';

/**
 * Ob die Matrix symmetrisch ist. Zwei gleiche gerundete Einträge sind nicht unbedingt gleich, zwei
 * Brüche schon.
 */
function symmetryOf(rows: Matrix): 'exact' | 'none' | 'rounded' {
    const pairs = rows.flatMap((row, r) =>
        row.slice(0, r).map((entry, c) => [entry, entryAt(rows, c, r)] as const),
    );
    const isEqual = pairs.every(([a, b]) => {
        const [x, y] = [toRounded(a), toRounded(b)];
        return x.value === y.value && x.error === y.error;
    });
    if (!isEqual) return 'none';
    const isProven = pairs.every(
        ([a, b]) => isRational(a) && isRational(b) && a.n === b.n && a.d === b.d,
    );
    return isProven ? 'exact' : 'rounded';
}

/** Was sich über die Diagonalisierbarkeit beweisen lässt */
function judge(values: readonly Eigenvalue[], rows: Matrix): string {
    const isReal = values.every(({ im }) => isExactZero(im));
    if (!isReal) return 'Nicht über den reellen Zahlen diagonalisierbar';
    if (values.every(({ isGroup }) => isGroup !== true)) {
        const independent = values.reduce(
            (count, { vectors, multiplicity }) =>
                // Zu einem einfachen Eigenwert gehört immer genau ein Eigenvektor.
                count + (multiplicity === 1 || vectors === null ? 1 : columnsOf(vectors)),
            0,
        );
        return independent === rows.length
            ? DIAGONALIZABLE
            : 'Nicht diagonalisierbar: Es fehlen unabhängige Eigenvektoren.';
    }
    switch (symmetryOf(rows)) {
        case 'exact':
            return DIAGONALIZABLE;
        case 'rounded':
            return `${DIAGONALIZABLE}, falls die Matrix genau symmetrisch ist.`;
        case 'none':
            return 'Ob sie diagonalisierbar ist, lassen die gerundeten Einträge offen.';
    }
}

function reportEigenvalues(label: string, rows: Matrix, notes: Evaluation): Report {
    requireSquare(rows, 'Eigenwerte');
    const values = eigenvalues(rows).map((value) => ({
        ...value,
        re: checked(value.re),
        im: checked(value.im),
        vectors: value.vectors === null ? null : matrix(value.vectors).rows,
    }));
    noteIf(
        values.some(({ isGroup }) => isGroup === true),
        notes,
    );
    return report(label, null, [
        ...values.map((eigenvalue): Part => ({ type: 'eigenvalue', eigenvalue })),
        { type: 'text', text: judge(values, rows) },
    ]);
}

function tidyKernel(rows: Matrix): Matrix {
    return isExact(rows) ? clearDenominators(rows) : rows;
}

function reportKernel(label: string, rows: Matrix, notes: Evaluation): Report {
    const basis = inCommonField<Matrix>([rows], (field, source) => {
        const reduction = reduce(field, source);
        noteIf(reduction.isRankOpen, notes);
        return kernelOf(field, reduction, columnsOf(source));
    });
    if (columnsOf(basis) === 0) {
        return report(label, null, [{ type: 'text', text: 'Nur der Nullvektor' }]);
    }
    const value = matrix(tidyKernel(basis));
    return report(label, value, [{ type: 'text', text: 'Basis des Kerns in Spalten' }, value]);
}

function reportSolution(label: string, a: Matrix, b: Matrix, notes: Evaluation): Report {
    if (a.length !== b.length) {
        throw new CalculatorError(
            'dimension',
            `Beide Seiten brauchen gleich viele Zeilen, hier ${describeSize(a)} und ${describeSize(b)}.`,
        );
    }
    return inCommonField([a, b], (field, left, right) => {
        const { particular, kernel: directions, isOpen, steps } = solve(field, left, right);
        noteIf(isOpen, notes);
        const start = left.map((row, index) => [...row, ...(right[index] ?? [])]);
        const derivation = { start, steps, split: columnsOf(left) };
        if (particular === null) {
            const text = 'Keine Lösung: Das Gleichungssystem ist widersprüchlich.';
            return report(label, null, [{ type: 'text', text }], derivation);
        }
        const value = matrix(particular);
        if (columnsOf(directions) === 0) {
            return report(label, value, [{ ...value, name: 'x' }], derivation);
        }
        return report(
            label,
            value,
            [
                {
                    type: 'text',
                    text: 'Unendlich viele Lösungen: x = x₀ + K·t mit beliebigem t',
                    latex: '\\text{Unendlich viele Lösungen: $x = x_{0} + K \\cdot t$ mit beliebigem t}',
                },
                { ...value, name: 'x₀', latex: 'x_{0}' },
                { ...matrix(tidyKernel(directions)), name: 'K' },
            ],
            derivation,
        );
    });
}

/** Die Determinante als Zugabe zur Inversen; an ihr soll das Ergebnis nicht scheitern. */
function describeDeterminant(rows: Matrix, { name, latex }: Name): Part {
    const named = { name: `det(${name})`, latex: `\\det(${latex})` };
    const explain = (text: string): Part => ({
        type: 'text',
        text: `${named.name} ${text}`,
        latex: `\\text{$${named.latex}$ ${text}}`,
    });
    let value: Entry;
    try {
        value = checked(determinantOf(rows));
    } catch (error) {
        if (!(error instanceof CalculatorError) || error.code !== 'overflow') throw error;
        return explain('ist zu groß für die Anzeige.');
    }
    if (!isZero(value)) return { type: 'scalar', ...named, value };
    // Zur bewiesenen Inversen gehört eine Determinante, die nicht null ist.
    const isTiny = boundOf(toRounded(value)) < SMALLEST_SHOWN;
    return explain(
        `ist nicht null, aber ${isTiny ? 'zu klein für die Anzeige' : 'nicht genauer bekannt'}.`,
    );
}

function isMinusOne(node: Node): boolean {
    return node.type === 'negate'
        ? node.operand.type === 'number' && node.operand.text === '1'
        : node.type === 'number' && node.text === '-1';
}

function describeCall(
    node: Extract<Node, { readonly type: 'call' }>,
    scope: Evaluation,
): Report | null {
    const label = print(node);
    const { name, args } = node;
    if (name === 'root' || name === 'condition' || name === 'norm' || name === 'trace') return null;
    const [first = [], second = []] = args.map((part) => requireMatrix(evaluateNode(part, scope)));
    const [source] = args.map((part) => nameOf(part, PRODUCT));
    if (source === undefined) throw new TypeError('Argument fehlt');
    switch (name) {
        case 'lu':
            return reportLu(label, source, first, scope);
        case 'qr':
            return reportQr(label, source, first, scope);
        case 'eigen':
            return reportEigenvalues(label, first, scope);
        case 'kernel':
            return reportKernel(label, first, scope);
        case 'solve':
            return reportSolution(label, first, second, scope);
        case 'determinant':
            requireSquare(first, 'Die Determinante');
            return inCommonField([first], (field, start) => {
                const { value, steps } = determinant(field, start);
                return reportValue(label, scalar(value), { start, steps, split: 0 });
            });
        case 'rref':
        case 'rank':
            return inCommonField([first], (field, start) => {
                const reduction = reduce(field, start);
                const isRank = name === 'rank';
                noteIf(isRank ? reduction.isRankOpen : reduction.isOpen, scope);
                const value = isRank
                    ? scalar(integer(reduction.pivotColumns.length))
                    : matrix(reduction.matrix);
                const { steps } = reduction;
                return report(label, value, [value], { start, steps, split: 0 });
            });
    }
}

function describe(node: Node, scope: Evaluation): Report {
    const special = node.type === 'call' ? describeCall(node, scope) : null;
    if (special !== null) return special;
    if (node.type === 'power' && isMinusOne(node.exponent)) {
        const base = evaluateNode(node.base, scope);
        if (base.type === 'matrix') {
            const name = nameOf(node.base);
            const { rows, derivation } = inverseOf(base.rows, name.name);
            const result = matrix(rows);
            const parts = [result, describeDeterminant(base.rows, name)];
            return report(print(node), result, parts, derivation);
        }
    }
    return reportValue(print(node), evaluateNode(node, scope));
}

/** Wertet einen Ausdruck aus und ergänzt je nach Rechenart Rechenweg und Erläuterung. */
export function evaluate(source: string, scope: Scope): Report {
    const node = parse(source);
    // Das Lesen der Zellen soll nicht vom Aufwand der eigentlichen Rechnung abgehen.
    const matrices = new Map(namesIn(node).map((name) => [name, scope.matrix(name)]));
    const matrixOf = (name: MatrixName): Matrix => matrices.get(name) ?? scope.matrix(name);
    return withBudget(
        MAX_STEPS,
        () => {
            const notes = new Set<string>();
            const result = describe(node, { ans: scope.ans, matrix: matrixOf, notes });
            const remarks = [...notes].map((text): Part => ({ type: 'text', text }));
            return { ...result, parts: [...result.parts, ...remarks] };
        },
        () => {
            throw new CalculatorError('overflow', 'Die Brüche werden für diese Rechnung zu lang.');
        },
    );
}

const invalidCell = (message: string): CalculatorError => new CalculatorError('syntax', message);

/** Wert eines Ausdrucks wie in STD */
function evaluateCell(expression: Expression, angleUnit: AngleUnit): Entry {
    const value = evaluateExactly(expression, { angleUnit, ans: null, variables: new Map() });
    const exact = toRational(value);
    if (exact !== null) return exact;
    if (!Number.isFinite(value.value)) throw new CalculatorError('overflow', 'Zahl zu groß');
    return rounded(value.value);
}

/** Eine ganze gerundete Zahl; hinter ihr geht sie nicht weiter wie in ≈1.5.2. */
const ROUNDED_ALONE = new RegExp(`${ROUNDED_NUMBER.source}(?![\\d.,E])`);
/** Eine Zahl vor dem ≈ wäre ein vergessenes Zeichen: 1≈2 */
const MISPLACED_SIGN = /[\d.,)]\s*≈/;
/** Kein Funktionsname enthält einen dieser Buchstaben; wer sie tippt, meint eine Variable. */
const PLACEHOLDERS = ['y', 'z', 'w', 'j'] as const;

/**
 * Mitte und Ränder sind oft runde Zahlen. Was nur dort zutrifft, etwa dass 7 mod x null ist, sagt
 * nichts über die übrigen Stellen.
 */
const SHARES = [0, -1, 1, -0.618, -0.382, 0.382, 0.618];

/** Stellen im Rahmen der Zahl, zuerst sie selbst */
const placesIn = ({ value, error }: Rounded): readonly number[] =>
    SHARES.map((share) => value + share * error);

/** Meldung, mit der eine Rechnung scheitert; `null`, wenn sie gelingt */
function failureOf(compute: () => unknown): CalculatorError | null {
    try {
        compute();
        return null;
    } catch (error) {
        if (error instanceof CalculatorError) return error;
        throw error;
    }
}

/**
 * Funktion einer gerundeten Zahl wie sin(≈0.5236). Deren Unsicherheit geht durch die Funktion
 * hindurch. Mit mehreren solchen Zahlen ließe sich das so nicht mehr abschätzen.
 */
function evaluateAround(source: string, angleUnit: AngleUnit): Entry {
    const [text = ''] = ROUNDED_ALONE.exec(source) ?? [];
    const argument = parseRounded(text);
    const isAlone = !MISPLACED_SIGN.test(source) && !source.replace(text, '').includes('≈');
    if (argument === null || !isAlone) {
        throw invalidCell('Hier ist nur eine gerundete Zahl wie ≈1.41 erlaubt');
    }
    // Ein Buchstabe, der sonst nirgends steht, hält ihren Platz frei.
    const letters = source.toLowerCase();
    const name = PLACEHOLDERS.find((letter) => !letters.includes(letter));
    if (name === undefined) throw invalidCell('Variablen sind in Zellen nicht erlaubt');
    const known = toRounded(argument);
    const { translate } = translatorOf(name, { angleUnit, ans: null, variables: new Map() });
    const failureAt = (x: number): CalculatorError | null => {
        const literal = `(${String(x).replace('e', 'E')})`;
        return failureOf(() =>
            evaluateCell(parseExpression(source.replace(text, literal)), angleUnit),
        );
    };
    /** Die schnelle Rechnung entscheidet nur, wo sie einen Wert hat; exp(-2000) ist ihr schon 0. */
    const isUndefinedAt = (expression: Expression, x: number): boolean => {
        const options = { angleUnit, variables: new Map([[name, x]]) };
        const failure = failureOf(() => evaluateExpression(expression, options));
        return failure?.code === 'domain' && failureAt(x)?.code === 'domain';
    };
    try {
        const expression = parseExpression(source.replace(text, `(${name})`));
        const resolved = resolveSteps(expression, name, known, translate);
        // floor(≈2.3) ist 2, was auch immer hinter der letzten Ziffer kommt.
        const result = variablesOf(resolved).includes(name)
            ? enclose(translate(resolved), known)
            : evaluateCell(resolved, angleUnit);
        // Dem Term sieht man das nicht mehr an, wenn sich darin etwas weghebt: e^ln(u) ist dort u.
        if (placesIn(known).some((x) => isUndefinedAt(expression, x))) throw tooVague();
        return result;
    } catch (error) {
        // Ohne Term, etwa bei der Fakultät, müsste die Zahl ganz sein, und das ist nicht bekannt.
        if (error instanceof NotExact) throw tooVague();
        // Scheitert es überall, hülfe auch die genaue Zahl nicht, etwa in ln(≈-2).
        if (placesIn(known).every((x) => failureAt(x) !== null)) {
            throw failureAt(known.value) ?? error;
        }
        throw error instanceof CalculatorError && error.code === 'domain' ? tooVague() : error;
    }
}

/** Ausdruck mit gerundeten Zahlen wie 2·(≈1.4142); ihre Schranken laufen mit. */
function parseWithRounded(source: string, angleUnit: AngleUnit): Entry {
    const scope: Evaluation = {
        ans: null,
        notes: new Set(),
        matrix: () => {
            throw new CalculatorError('input', 'Matrizen sind in Zellen nicht erlaubt');
        },
    };
    try {
        const result = evaluateNode(parse(source), scope);
        if (result.type === 'scalar') return result.value;
    } catch (error) {
        if (!(error instanceof CalculatorError) || error.code !== 'syntax') throw error;
    }
    return evaluateAround(source, angleUnit);
}

/**
 * Liest den Inhalt einer Zelle: leer ist 0, sonst eine Zahl, ein Bruch oder ein Rechenausdruck wie
 * in STD. Was sich exakt berechnen lässt, bleibt exakt.
 */
export function parseEntry(source: string, angleUnit: AngleUnit): Entry {
    const text = source.trim();
    if (text === '') return ZERO;
    // Das kleine e ist die Eulersche Zahl: 2e+3 heißt 2·e + 3.
    const decimal = text.includes('e') ? null : parseRational(text.replaceAll('−', '-'));
    const known = decimal ?? parseRounded(text);
    if (known !== null) return known;
    return text.includes('≈')
        ? parseWithRounded(text, angleUnit)
        : evaluateCell(parseExpression(text), angleUnit);
}
