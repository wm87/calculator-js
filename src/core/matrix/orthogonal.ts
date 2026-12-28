import {
    besideOne,
    boundOf,
    dot,
    entryToNumber,
    fraction,
    isExact,
    isExactZero,
    isRational,
    MEASURED,
    negateEntry,
    powerOfTwoNear,
    rescale,
    ROUNDED,
    toRationals,
    toRounded,
    type Entry,
    type Matrix,
    type Rounded,
} from './field.ts';
import { integerIdentity, spendOnDeterminants, toIntegers } from './integer.ts';
import { entryAt, identity, takeColumns, transpose } from './matrix.ts';
import { rootOf } from './singular.ts';
import { rational, ZERO, type Rational } from '../exact/rational.ts';

export interface QrDecomposition {
    readonly q: Matrix;
    readonly r: Matrix;
    /** Ob eine Spalte nur im Rahmen der Rundung von den vorigen abhängt */
    readonly isOpen: boolean;
}

/** Vektor v, senkrecht auf allen vorigen, mit seinem Quadrat v·v */
interface Direction {
    readonly vector: readonly bigint[];
    readonly square: bigint;
    /** Nummer des Vektors, aus dem er entstand */
    readonly source: number;
}

const dotIntegers = (a: readonly bigint[], b: readonly bigint[]): bigint =>
    a.reduce((sum, value, index) => sum + value * (b[index] ?? 0n), 0n);

/**
 * Macht ganzzahlige Vektoren paarweise senkrecht (Gram und Schmidt); abhängige entfallen. Erweitert
 * mit der Gramschen Determinante der vorigen bleibt alles ganz, und jede Division geht auf.
 */
function orthogonalize(sources: Matrix<bigint>): Direction[] {
    const basis: (Direction & { readonly determinant: bigint })[] = [];
    for (const [source, direction] of sources.entries()) {
        let vector = direction;
        let previous = 1n;
        for (const { vector: known, determinant } of basis) {
            const product = dotIntegers(known, direction);
            const divisor = previous;
            vector = vector.map(
                (value, index) => (determinant * value - product * (known[index] ?? 0n)) / divisor,
            );
            previous = determinant;
        }
        const determinant = dotIntegers(vector, direction);
        if (determinant === 0n) continue;
        basis.push({ vector, determinant, square: previous * determinant, source });
    }
    return basis;
}

/** above/√square */
function exactQuotient(above: bigint, square: bigint): Entry {
    const magnitude = rootOf({ square: rational(above * above, square), isExact: true });
    return above < 0n ? negateEntry(magnitude) : magnitude;
}

const unitVectors = (basis: readonly Direction[]): Entry[][] =>
    basis.map(({ vector, square }) => vector.map((n) => exactQuotient(n, square)));

/** Einträge vᵢ·s/d zu den Einheitsvektoren vᵢ und den Spalten s einer Matrix mit dem Nenner d */
const projections = (
    basis: readonly Direction[],
    columns: Matrix<bigint>,
    denominator: bigint,
): Entry[][] =>
    basis.map(({ vector, square }) =>
        columns.map((column) =>
            exactQuotient(dotIntegers(vector, column), square * denominator ** 2n),
        ),
    );

/** Q in Spalten und R in Zeilen, dazu die Nummern der Spalten, aus denen Q entstand */
interface ExactBasis {
    readonly vectors: Entry[][];
    readonly projections: Entry[][];
    readonly pivots: readonly number[];
}

function orthonormalizeExactly(matrix: Matrix<Rational>): ExactBasis {
    const integers = toIntegers(matrix);
    const { rows, denominator } = integers;
    spendOnDeterminants(integers);
    const columns = transpose(rows);
    // Einheitsvektoren ergänzen die unabhängigen Spalten zu einer Basis.
    const basis = orthogonalize([...columns, ...integerIdentity(rows.length)]);
    return {
        vectors: unitVectors(basis),
        projections: projections(basis, columns, denominator),
        pivots: basis.map(({ source }) => source).filter((source) => source < columns.length),
    };
}

function decomposeExactly(matrix: Matrix<Rational>): QrDecomposition {
    const basis = orthonormalizeExactly(matrix);
    return { q: transpose(basis.vectors), r: basis.projections, isOpen: false };
}

// --- Gerundete Einträge --------------------------------------------------------------------------

/** Zahl zwischen zwei Schranken, die selbst nur gerundet bekannt sind */
const between = (low: number, high: number): Rounded => ({
    value: (low + high) / 2,
    error:
        ((high - low) / 2 + 4 * Number.EPSILON * Math.max(Math.abs(low), Math.abs(high))) *
        MEASURED,
});

interface Unit {
    readonly vector: readonly Rounded[];
    readonly length: Rounded;
}

/**
 * Einheitsvektor in Richtung v; `null`, wenn v der Nullvektor sein kann. Der Eintrag vᵢ/|v| wächst
 * mit vᵢ, und wie er von den übrigen abhängt, entscheidet sein Vorzeichen. Zähler und Länge getrennt
 * abzuschätzen ergäbe viel weitere Schranken.
 */
function normalize(vector: readonly Rounded[]): Unit | null {
    const least = vector.map(({ value, error }) => Math.max(0, Math.abs(value) - error));
    const most = vector.map(boundOf);
    const low = Math.hypot(...least);
    if (low === 0) return null;
    const quotient = (value: number, others: readonly number[], index: number): number =>
        value === 0 ? 0 : value / Math.hypot(...others.with(index, value));
    const unit = vector.map((entry, index) => {
        if (isExactZero(entry)) return entry;
        const [from, to] = [entry.value - entry.error, entry.value + entry.error];
        return between(
            quotient(from, from < 0 ? least : most, index),
            quotient(to, to < 0 ? most : least, index),
        );
    });
    return { vector: unit, length: between(low, Math.hypot(...most)) };
}

/**
 * Verschärft Einträge eines Einheitsvektors nahe eⱼ: Auf dem vorigen nahe eᵢ steht er senkrecht, also
 * ist sein i-ter Eintrag so klein wie der j-te von jenem. Gerechnet weiß das die Schranke nicht.
 */
function sharpen(vector: Rounded[], previous: readonly Unit[]): void {
    for (const [index, { vector: known }] of previous.entries()) {
        const { value, error } = known[index] ?? ROUNDED.zero;
        const others = vector.reduce(
            (sum, entry, k) =>
                k === index ? sum : sum + boundOf(entry) * boundOf(known[k] ?? ROUNDED.zero),
            0,
        );
        const bound = (others / (Math.abs(value) - error)) * MEASURED + Number.MIN_VALUE;
        const entry = vector[index] ?? ROUNDED.zero;
        if (bound >= 0 && bound < entry.error) vector[index] = { value: 0, error: bound };
    }
}

/** Orthonormiert die Spalten; sonst die Nummer der ersten, die von den vorigen abhängen kann. */
function orthonormalize(columns: Matrix<Rounded>): Unit[] | number {
    const basis: Unit[] = [];
    for (const column of columns) {
        const rest = basis.reduce<readonly Rounded[]>((vector, { vector: known }) => {
            const factor = ROUNDED.negate(dot(known, vector));
            return vector.map((value, index) =>
                ROUNDED.add(value, ROUNDED.multiply(factor, known[index] ?? ROUNDED.zero)),
            );
        }, column);
        const unit = normalize(rest);
        if (unit === null) return basis.length;
        const vector = [...unit.vector];
        for (let round = 0; round < 2; round += 1) sharpen(vector, basis);
        basis.push({ vector, length: unit.length });
    }
    return basis;
}

/** Genäherte Inverse einer oberen Dreiecksmatrix mit positiver Diagonale */
function invertTriangle(rows: Matrix<number>): number[][] {
    const inverse = rows.map((row) => row.map(() => 0));
    for (const [column, target] of inverse.entries()) {
        target[column] = 1 / entryAt(rows, column, column);
        for (let row = column - 1; row >= 0; row -= 1) {
            const sum = (rows[row] ?? []).reduce(
                (total, value, k) =>
                    k > row && k <= column ? total + value * (inverse[k]?.[column] ?? 0) : total,
                0,
            );
            const values = inverse[row];
            if (values !== undefined) values[column] = -sum / entryAt(rows, row, row);
        }
    }
    return inverse;
}

/** Neben Spalten um 1 ist kleineres nicht mehr zu unterscheiden, und sein Kehrwert liefe über. */
const SMALLEST_PIVOT = 1e-100;

/**
 * Zerlegt W = Q·R für jede Matrix W innerhalb der Schranken. Zur gespeicherten Mitte M = Q₀·R₀ liegt
 * Q₀ᵀ·W·R₀⁻¹ nahe der Einheitsmatrix. Deren Zerlegung ist gut bekannt, und mit Q₀ und R₀ folgt die
 * von W. Bei W selbst schaukelten sich die Schranken von Spalte zu Spalte auf.
 */
function encloseBasis(
    columns: Matrix<Rounded>,
    center: Matrix<Rounded>,
    triangle: Matrix<number>,
): Unit[] | number {
    const weak = triangle.findIndex((row, index) => !((row[index] ?? 0) > SMALLEST_PIVOT));
    if (weak !== -1) return weak;
    const inverse = invertTriangle(triangle);
    const images = columns.map((column) => center.map((direction) => dot(direction, column)));
    const near = columns.map((_, column) =>
        center.map((__, row) =>
            dot(
                images.map((image) => entryAt([image], 0, row)),
                inverse.map((values) => fraction(values[column] ?? 0)),
            ),
        ),
    );
    const basis = orthonormalize(near);
    if (typeof basis === 'number') return basis;
    return basis.map(({ vector, length }, index) => ({
        vector: center.map((_, row) =>
            dot(
                vector,
                center.map((direction) => entryAt([direction], 0, row)),
            ),
        ),
        // R = R₁·R₀ mit der Diagonale von R₁ aus den Längen
        length: ROUNDED.divide(length, fraction(inverse[index]?.[index] ?? 1)),
    }));
}

/** Zeilen, in denen ein Vektor nicht bewiesen null ist, als Bits */
const supportOf = (vector: readonly Rounded[]): number =>
    vector.reduce((rows, entry, row) => (isExactZero(entry) ? rows : rows | (1 << row)), 0);

/**
 * Setzt in Q ein, was genaue Nullen der Spalten schon beweisen; gerechnet bliebe dort ein Rest. Zu
 * einer Spalte kommen nur Vielfache der Einheitsvektoren hinzu, auf denen sie nicht senkrecht steht.
 * Und wo k von ihnen nur k Zeilen belegen, bleibt für einen weiteren, der auf allen senkrecht steht,
 * dort nur die Null.
 */
function insertZeros(basis: readonly Unit[], columns: Matrix<Rounded>): Rounded[][] {
    const supports: number[] = [];
    return basis.map(({ vector }, index) => {
        const column = supportOf(columns[index] ?? []);
        let support = supports.reduce(
            (rows, known) => ((known & column) === 0 ? rows : rows | known),
            column,
        );
        for (let rows = 1; rows < 1 << vector.length; rows += 1) {
            const inside = supports.filter((known) => (known & ~rows) === 0).length;
            const size = vector.filter((_, row) => (rows & (1 << row)) !== 0).length;
            if (inside === size) support &= ~rows;
        }
        supports.push(support);
        return vector.map((entry, row) => {
            if ((support & (1 << row)) === 0) return ROUNDED.zero;
            // Als einziger Eintrag eines Einheitsvektors ist er 1 oder -1.
            return support === 1 << row ? { value: Math.sign(entry.value), error: 0 } : entry;
        });
    });
}

/** Eine Richtung mit gröberen Einträgen wäre geraten. */
const COARSE = 0.5;

/** Vektor, aus dem ein Einheitsvektor von Q entstehen soll */
interface Source {
    /** Spalte der Matrix; `null` bei den Einheitsvektoren, die sie zu einer Basis ergänzen */
    readonly column: number | null;
    readonly center: readonly bigint[];
    readonly vector: readonly Rounded[];
}

/**
 * Zu jeder Matrix A innerhalb der Schranken gibt es Q und R in den angegebenen Grenzen mit A = Q·R.
 * Spalten, deren Unabhängigkeit offen ist, bestimmen Q nicht mit. Unter der Diagonale von R steht bei
 * ihnen dann keine genaue Null.
 */
function decomposeRounded(matrix: Matrix<Rounded>, lead: ExactBasis | null): QrDecomposition {
    const units = transpose(matrix).map((column) =>
        powerOfTwoNear(Math.max(...column.map(boundOf))),
    );
    const scaled = matrix.map((row) =>
        row.map((entry, column) => rescale(entry, 1 / (units[column] ?? 1))),
    );
    const integers = toIntegers(toRationals(scaled));
    spendOnDeterminants(integers);
    const [vectors, centers] = [transpose(scaled), transpose(integers.rows)];
    const axes = identity(ROUNDED, matrix.length).map((vector, row): Source => {
        const center = vector.map((_, index) => (index === row ? integers.denominator : 0n));
        return { column: null, center, vector };
    });
    let columns = vectors.map((vector, column): Source => {
        return { column, center: centers[column] ?? [], vector };
    });
    let completion = axes;
    for (;;) {
        const basis = encloseSources([...columns, ...completion], integers.denominator);
        if (Array.isArray(basis)) return arrange(basis, transpose(matrix), units, lead);
        // Fehlen Einheitsvektoren, war schon die letzte Spalte zu ungenau.
        const failed = basis ?? columns.at(-1);
        if (failed?.column === null) completion = completion.filter((axis) => axis !== failed);
        else {
            columns = columns.filter((column) => column !== failed);
            completion = axes;
        }
    }
}

type Pivot = Unit & Pick<Source, 'column'>;

/**
 * Orthonormale Basis aus den ersten unabhängigen Vektoren, sonst der Vektor, bei dem das misslingt;
 * `null`, wenn es zu wenige sind.
 */
function encloseSources(sources: readonly Source[], denominator: bigint): Pivot[] | Source | null {
    const directions = orthogonalize(sources.map(({ center }) => center));
    const chosen = directions.flatMap(({ source }) => sources[source] ?? []);
    const [first] = chosen;
    if (first === undefined || chosen.length < first.vector.length) return null;
    const triangle = projections(
        directions,
        chosen.map(({ center }) => center),
        denominator,
    );
    const columns = chosen.map(({ vector }) => vector);
    const basis = encloseBasis(
        columns,
        unitVectors(directions).map((row) => row.map(toRounded)),
        triangle.map((row) => row.map(entryToNumber)),
    );
    const failure =
        typeof basis === 'number'
            ? basis
            : basis.findIndex(({ vector }) => vector.some(({ error }) => error > COARSE));
    if (typeof basis === 'number' || failure !== -1) return chosen[failure] ?? null;
    const vectors = insertZeros(basis, columns);
    return basis.map(({ length }, index) => ({
        length,
        vector: (vectors[index] ?? []).map(besideOne),
        column: chosen[index]?.column ?? null,
    }));
}

function arrange(
    basis: readonly Pivot[],
    columns: Matrix<Rounded>,
    units: readonly number[],
    lead: ExactBasis | null,
): QrDecomposition {
    const levelOf = (index: number): number => basis.findIndex(({ column }) => column === index);
    const isKnown = lead?.pivots.every((pivot, row) => basis[row]?.column === pivot) === true;
    const known = isKnown ? lead : null;
    const rank = known?.pivots.length ?? 0;
    const vectors = basis.map(({ vector }, row) =>
        row < rank ? (known?.vectors[row] ?? vector) : vector,
    );
    const r = basis.map(({ length }, row) =>
        columns.map((column, index): Entry => {
            const exact = known?.projections[row]?.[index];
            if (exact !== undefined) return exact;
            const level = levelOf(index);
            if (level !== -1 && level < row) return ZERO;
            const product = dot((vectors[row] ?? []).map(toRounded), column);
            const own = level === row ? rescale(length, units[index] ?? 1) : product;
            return own.error < product.error ? own : product;
        }),
    );
    const isOpen = columns.some((_, index) => {
        if (levelOf(index) !== -1) return false;
        const level = basis.filter(({ column }) => column !== null && column < index).length;
        return r.slice(level).some((row) => !isExactZero(row[index] ?? ZERO));
    });
    return { q: transpose(vectors), r, isOpen };
}

/**
 * A = Q · R mit orthogonalem Q und nichtnegativer Diagonale von R. Orthogonalisiert wird mit ganzen
 * Zahlen, erst die Längen werden gerundet.
 */
export function decomposeQr(matrix: Matrix): QrDecomposition {
    if (isExact(matrix)) return decomposeExactly(matrix);
    // An den ersten Spalten von Q und R ändern die folgenden nichts mehr.
    const count = transpose(matrix).findIndex((column) => !column.every(isRational));
    const start = takeColumns(matrix, 0, count);
    return decomposeRounded(
        matrix.map((row) => row.map(toRounded)),
        count > 0 && isExact(start) ? orthonormalizeExactly(start) : null,
    );
}
