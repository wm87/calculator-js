import { CalculatorError } from '../errors.ts';
import { evaluate as evaluateScalar, type AngleUnit } from '../expression/evaluator.ts';
import {
    decomposeLu,
    determinant,
    invert,
    kernel,
    reduce,
    solve,
    type Step,
} from './elimination.ts';
import {
    entryToNumber,
    inCommonField,
    isExact,
    isRational,
    maximumMagnitude,
    realField,
    toNumbers,
    type Entry,
    type Field,
    type Matrix,
} from './field.ts';
import { powerExactly } from './integer.ts';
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
import { fromNumber, parseRational, rational, squareRoot, ZERO } from '../exact/rational.ts';
import {
    clearDenominators,
    decomposeQr,
    eigenvalues,
    singularValues,
    type Eigenvalue,
} from './spectral.ts';
import {
    parse,
    print,
    PRODUCT,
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

export type Part =
    | { readonly type: 'eigenvalue'; readonly eigenvalue: Eigenvalue }
    | { readonly type: 'matrix'; readonly name?: string; readonly rows: Matrix }
    | { readonly type: 'scalar'; readonly name?: string; readonly value: Entry }
    | { readonly type: 'text'; readonly text: string };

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

const MAX_EXPONENT = 100;
const ROUNDING_NOISE = 1e-14;

const scalar = (value: Entry): Value => ({ type: 'scalar', value });
const integer = (value: number): Entry => rational(BigInt(value));

/** Entfernt Rundungsreste gerundeter Ergebnisse und meldet Überläufe. */
function matrix(rows: Matrix): Value {
    if (isExact(rows)) return { type: 'matrix', rows };
    const numbers = toNumbers(rows);
    if (!numbers.flat().every(Number.isFinite)) {
        throw new CalculatorError('overflow', 'Ergebnis zu groß');
    }
    const noise = maximumMagnitude(numbers) * ROUNDING_NOISE;
    return {
        type: 'matrix',
        rows: numbers.map((row) => row.map((value) => (Math.abs(value) <= noise ? 0 : value))),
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
const isZero = (value: Entry): boolean => (isRational(value) ? value.n === 0n : value === 0);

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
        return { type: 'identity', factor: sum(left.factor, right.factor) };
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
    const [known, multiple] = left.type === 'matrix' ? [left, right] : [right, left];
    if (known.type !== 'matrix' || multiple.type !== 'identity')
        throw new TypeError('Unerreichbar');
    requireSquare(known.rows, 'Addieren von E');
    const unit = inCommonField<Matrix>([known.rows], (field) => identity(field, known.rows.length));
    return matrix(addMatrices(known.rows, scaleBy(multiple.factor, unit)));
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
        ? { type: 'identity', factor: product(a, b) }
        : scalar(product(a, b));
}

function reciprocal(value: Entry): Entry {
    if (isZero(value)) throw new CalculatorError('domain', 'Division durch null');
    return combine(value, value, (field, x) => field.divide(field.one, x));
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

function powerOfEntry(base: Entry, exponent: Entry): Entry {
    if (isRational(base) && isRational(exponent) && exponent.d === 1n) {
        const magnitude = exponent.n < 0n ? -exponent.n : exponent.n;
        if (magnitude <= MAX_EXPONENT) {
            const result = rational(base.n ** magnitude, base.d ** magnitude);
            return exponent.n < 0n ? reciprocal(result) : result;
        }
    }
    const result = entryToNumber(base) ** entryToNumber(exponent);
    if (Number.isNaN(result)) throw new CalculatorError('domain', 'Nicht definiert');
    if (!Number.isFinite(result)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    return result;
}

function singular(name: string): CalculatorError {
    return new CalculatorError('domain', `${name} ist singulär (det = 0) und hat keine Inverse.`);
}

function inverseOf(rows: Matrix, name: string): { rows: Matrix; derivation: Derivation } {
    requireSquare(rows, 'Die Inverse');
    return inCommonField([rows], (field, source) => {
        const { inverse, steps } = invert(field, source);
        if (inverse === null) throw singular(name);
        const size = source.length;
        const start = source.map((row, index) => [...row, ...(identity(field, size)[index] ?? [])]);
        return { rows: inverse, derivation: { start, steps, split: size } };
    });
}

function powerOfMatrix(rows: Matrix, exponent: number): Matrix {
    const exact = isExact(rows) ? powerExactly(rows, exponent) : null;
    if (exact !== null) return exact;
    const numbers = toNumbers(rows);
    const field = realField(0);
    return power(numbers, exponent, identity(field, rows.length), (a, b) => multiply(field, a, b));
}

function raise(base: Operand, exponent: Operand, name: string): Operand {
    if (exponent.type !== 'scalar') {
        throw new CalculatorError('dimension', 'Der Exponent muss eine Zahl sein.');
    }
    if (base.type === 'scalar') return scalar(powerOfEntry(base.value, exponent.value));
    const { value } = exponent;
    const count = entryToNumber(value);
    if (!Number.isInteger(count) || Math.abs(count) > MAX_EXPONENT) {
        throw new CalculatorError(
            'domain',
            `Matrizen lassen sich nur mit ganzen Zahlen bis ±${MAX_EXPONENT} potenzieren.`,
        );
    }
    if (base.type === 'identity') {
        return { type: 'identity', factor: powerOfEntry(base.factor, value) };
    }
    requireSquare(base.rows, 'Eine Potenz');
    const rows = count < 0 ? inverseOf(base.rows, name).rows : base.rows;
    return matrix(powerOfMatrix(rows, Math.abs(count)));
}

function applyBinary(operator: BinaryOperator, left: Operand, right: Operand): Operand {
    switch (operator) {
        case '+':
            return addOperands(left, right);
        case '-':
            return addOperands(left, multiplyOperands(scalar(integer(-1)), right));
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

function rankOf(rows: Matrix): number {
    return inCommonField([rows], (field, source) => reduce(field, source).pivotColumns.length);
}

function conditionOf(rows: Matrix): number {
    const values = singularValues(rows);
    if (rankOf(rows) < Math.min(rows.length, columnsOf(rows))) {
        throw new CalculatorError('domain', 'Voller Rang fehlt, die Kondition ist unendlich.');
    }
    return (values[0] ?? 0) / (values.at(-1) ?? 1);
}

function callFunction(name: FunctionName, [first]: readonly Operand[]): Operand {
    if (first === undefined) throw new TypeError('Argument fehlt');
    if (name === 'root') {
        if (first.type !== 'scalar') {
            throw new CalculatorError('dimension', 'Die Wurzel gibt es hier nur für Zahlen.');
        }
        const { value } = first;
        return scalar((isRational(value) ? squareRoot(value) : null) ?? powerOfEntry(value, 0.5));
    }

    const rows = requireMatrix(first);
    switch (name) {
        case 'determinant':
            return scalar(determinantOf(rows));
        case 'trace':
            requireSquare(rows, 'Die Spur');
            return scalar(inCommonField<Entry>([rows], (field, source) => trace(field, source)));
        case 'rank':
            return scalar(integer(rankOf(rows)));
        case 'norm':
            return scalar(singularValues(rows)[0] ?? 0);
        case 'condition':
            return scalar(conditionOf(rows));
        case 'rref':
            return matrix(
                inCommonField<Matrix>([rows], (field, source) => reduce(field, source).matrix),
            );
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

function evaluateNode(node: Node, scope: Scope): Operand {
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
            return multiplyOperands(scalar(integer(-1)), evaluateNode(node.operand, scope));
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
            );
    }
}

function report(
    label: string,
    value: Value | null,
    parts: readonly Part[],
    derivation: Derivation | null = null,
): Report {
    const hasSteps = derivation !== null && derivation.steps.length > 0;
    return { label, value, parts, derivation: hasSteps ? derivation : null };
}

function reportValue(label: string, operand: Operand, derivation?: Derivation): Report {
    if (operand.type === 'identity') requireMatrix(operand);
    const value = operand as Value;
    return report(label, value, [value], derivation);
}

function reportLu(label: string, name: string, rows: Matrix): Report {
    return inCommonField([rows], (field, start) => {
        const { permutation, lower, upper, swaps, steps } = decomposeLu(field, start);
        const factors: Part[] = [
            { type: 'matrix', name: 'L', rows: lower },
            { type: 'matrix', name: 'U', rows: upper },
        ];
        const text = swaps === 0 ? `${name} = L·U` : `P·${name} = L·U mit Zeilentausch P`;
        const parts: Part[] =
            swaps === 0 ? factors : [{ type: 'matrix', name: 'P', rows: permutation }, ...factors];
        return report(label, null, [{ type: 'text', text }, ...parts], { start, steps, split: 0 });
    });
}

function reportQr(label: string, name: string, rows: Matrix): Report {
    const { q, r } = decomposeQr(toNumbers(rows));
    return report(label, null, [
        { type: 'text', text: `${name} = Q·R mit orthogonalem Q` },
        { ...(matrix(q) as Extract<Part, { type: 'matrix' }>), name: 'Q' },
        { ...(matrix(r) as Extract<Part, { type: 'matrix' }>), name: 'R' },
    ]);
}

function reportEigenvalues(label: string, rows: Matrix): Report {
    requireSquare(rows, 'Eigenwerte');
    const values = eigenvalues(rows);
    const independent = values.reduce(
        (count, { vectors }) => count + (vectors === null ? 0 : columnsOf(vectors)),
        0,
    );
    const isReal = values.every(({ im }) => im === 0);
    const text = isReal
        ? independent === rows.length
            ? 'Diagonalisierbar'
            : 'Nicht diagonalisierbar: Es fehlen unabhängige Eigenvektoren.'
        : 'Nicht über den reellen Zahlen diagonalisierbar';
    return report(label, null, [
        ...values.map((eigenvalue): Part => ({ type: 'eigenvalue', eigenvalue })),
        { type: 'text', text },
    ]);
}

function tidyKernel(rows: Matrix): Matrix {
    return isExact(rows) ? clearDenominators(rows) : rows;
}

function reportKernel(label: string, rows: Matrix): Report {
    const basis = tidyKernel(inCommonField<Matrix>([rows], (field, a) => kernel(field, a)));
    if (columnsOf(basis) === 0) {
        return report(label, null, [{ type: 'text', text: 'Nur der Nullvektor' }]);
    }
    const value: Value = { type: 'matrix', rows: basis };
    return report(label, value, [{ type: 'text', text: 'Basis des Kerns in Spalten' }, value]);
}

function reportSolution(label: string, a: Matrix, b: Matrix): Report {
    if (a.length !== b.length) {
        throw new CalculatorError(
            'dimension',
            `Beide Seiten brauchen gleich viele Zeilen, hier ${describeSize(a)} und ${describeSize(b)}.`,
        );
    }
    return inCommonField([a, b], (field, left, right) => {
        const { particular, kernel: directions, steps } = solve(field, left, right);
        const start = left.map((row, index) => [...row, ...(right[index] ?? [])]);
        const derivation = { start, steps, split: columnsOf(left) };
        if (particular === null) {
            const text = 'Keine Lösung: Das Gleichungssystem ist widersprüchlich.';
            return report(label, null, [{ type: 'text', text }], derivation);
        }
        const value: Value = { type: 'matrix', rows: particular };
        if (columnsOf(directions) === 0) {
            return report(label, value, [{ ...value, name: 'x' }], derivation);
        }
        return report(
            label,
            value,
            [
                { type: 'text', text: 'Unendlich viele Lösungen: x = x₀ + K·t mit beliebigem t' },
                { ...value, name: 'x₀' },
                { type: 'matrix', name: 'K', rows: tidyKernel(directions) },
            ],
            derivation,
        );
    });
}

function isMinusOne(node: Node): boolean {
    return node.type === 'negate'
        ? node.operand.type === 'number' && node.operand.text === '1'
        : node.type === 'number' && node.text === '-1';
}

/** Wertet einen Ausdruck aus und ergänzt je nach Rechenart Rechenweg und Erläuterung. */
export function evaluate(source: string, scope: Scope): Report {
    const node = parse(source);
    const label = print(node);

    if (node.type === 'call' && node.name !== 'root') {
        const [first = [], second = []] = node.args.map((argument) =>
            requireMatrix(evaluateNode(argument, scope)),
        );
        const name = node.args.map((argument) => print(argument, PRODUCT)).join();
        switch (node.name) {
            case 'lu':
                return reportLu(label, name, first);
            case 'qr':
                return reportQr(label, name, first);
            case 'eigen':
                return reportEigenvalues(label, first);
            case 'kernel':
                return reportKernel(label, first);
            case 'solve':
                return reportSolution(label, first, second);
            case 'determinant':
                requireSquare(first, 'Die Determinante');
                return inCommonField([first], (field, start) => {
                    const { value, steps } = determinant(field, start);
                    return reportValue(label, scalar(value), { start, steps, split: 0 });
                });
            case 'rref':
            case 'rank':
                return inCommonField([first], (field, start) => {
                    const { matrix: reduced, pivotColumns, steps } = reduce(field, start);
                    const value =
                        node.name === 'rank'
                            ? scalar(integer(pivotColumns.length))
                            : matrix(reduced);
                    return reportValue(label, value, { start, steps, split: 0 });
                });
            case 'condition':
            case 'norm':
            case 'trace':
                break;
        }
    }

    if (node.type === 'power' && isMinusOne(node.exponent)) {
        const base = evaluateNode(node.base, scope);
        if (base.type === 'matrix') {
            const name = print(node.base);
            const { rows, derivation } = inverseOf(base.rows, name);
            const result = matrix(rows);
            const note: Part = {
                type: 'scalar',
                name: `det(${name})`,
                value: determinantOf(base.rows),
            };
            return report(label, result, [result, note], derivation);
        }
    }
    return reportValue(label, evaluateNode(node, scope));
}

/**
 * Liest den Inhalt einer Zelle: leer ist 0, sonst eine Zahl, ein Bruch oder ein Rechenausdruck.
 * Was sich exakt berechnen lässt, bleibt exakt.
 */
export function parseEntry(source: string, angleUnit: AngleUnit): Entry {
    if (source.trim() === '') return ZERO;
    const decimal = parseRational(source.replaceAll('−', '-'));
    if (decimal !== null) return decimal;
    try {
        const scope: Scope = {
            ans: null,
            matrix: () => {
                throw new CalculatorError('input', 'Matrizen sind in Zellen nicht erlaubt');
            },
        };
        const result = evaluateNode(parse(source), scope);
        if (result.type === 'scalar') return result.value;
    } catch (error) {
        if (!(error instanceof CalculatorError)) throw error;
    }
    // Winkelfunktionen und Logarithmen kennt nur der Rechner des STD-Modus.
    const value = evaluateScalar(source, { angleUnit });
    return Number.isSafeInteger(value) ? fromNumber(value) : value;
}
