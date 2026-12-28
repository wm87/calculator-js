import { roundedEigenvalues } from './clusters.ts';
import { kernel, reduce } from './elimination.ts';
import {
    entryToNumber,
    isExact,
    negateEntry,
    RATIONALS,
    reveal,
    ROUNDED,
    toApproximate,
    toRounded,
    type Entry,
    type Matrix,
    type Rounded,
} from './field.ts';
import {
    addToDiagonal,
    characteristicPolynomial,
    multiplyIntegers,
    toIntegers,
    type IntegerMatrix,
} from './integer.ts';
import { build, transpose } from './matrix.ts';
import {
    factorRoots,
    formatRadicals,
    scaleBy,
    type Polynomial,
    type RootGroup,
} from '../exact/polynomial.ts';
import {
    absolute,
    greatestCommonDivisor,
    leastCommonMultiple,
    rational,
    squareRoot,
    ZERO,
    type Rational,
} from '../exact/rational.ts';
import { evaluateAtRoot, type IsolatedRoot } from '../exact/roots.ts';

export interface Eigenvalue {
    readonly re: Entry;
    readonly im: Entry;
    /** Exakte Darstellung mit Wurzel, falls der Eigenwert zu einem quadratischen Faktor gehört. */
    readonly radical?: string;
    /** Vielfachheit; bei einer Gruppe die Zahl ihrer Eigenwerte */
    readonly multiplicity: number;
    /**
     * Mehrere Eigenwerte, die sich im Rahmen der Rundung nicht trennen lassen. Sie liegen alle in
     * den Schranken; ob sie gleich sind und ob sie reell sind, bleibt offen.
     */
    readonly isGroup?: boolean;
    /**
     * Basis des Eigenraums als Spalten; `null` bei nicht reellen Eigenwerten und wo die Einträge der
     * Matrix dafür nicht genau genug sind
     */
    readonly vectors: Matrix | null;
}

/** Erweitert jede Spalte auf teilerfremde ganze Zahlen, zum Beispiel (1/2, 1) auf (1, 2). */
export function clearDenominators(vectors: Matrix<Rational>): Matrix<Rational> {
    return transpose(
        transpose(vectors).map((vector) => {
            const factor = vector.reduce((lcm, { d }) => leastCommonMultiple(lcm, d), 1n);
            const integers = vector.map(({ n, d }) => (n * factor) / d);
            const divisor = integers.reduce(greatestCommonDivisor, 0n);
            return integers.map((value) => rational(value / divisor));
        }),
    );
}

/** D^m · f(A) für ein Polynom vom Grad m und A = rows/D */
function insertMatrix(polynomial: Polynomial, { rows, denominator }: IntegerMatrix): bigint[][] {
    let result = build(rows.length, rows.length, () => 0n);
    let weight = 1n;
    for (const coefficient of polynomial.toReversed()) {
        result = addToDiagonal(multiplyIntegers(result, rows), coefficient * weight);
        weight *= denominator;
    }
    return result;
}

/** w, (D·A)·w, (D·A)²·w, … */
function iterate(rows: Matrix<bigint>, vector: readonly bigint[], count: number): bigint[][] {
    const images = [[...vector]];
    while (images.length < count) {
        const last = images.at(-1) ?? [];
        images.push(
            rows.map((row) => row.reduce((sum, value, k) => sum + value * (last[k] ?? 0n), 0n)),
        );
    }
    return images;
}

/** Vektoren, deren Bilder unter A zusammen den ganzen invarianten Raum aufspannen */
function selectGenerators(
    rows: Matrix<bigint>,
    space: Matrix<bigint>,
    degree: number,
): bigint[][][] {
    const selected: bigint[][][] = [];
    const rankOf = (vectors: Matrix<bigint>): number =>
        reduce(
            RATIONALS,
            vectors.map((vector) => vector.map((value) => rational(value))),
        ).pivotColumns.length;
    for (const vector of space) {
        if (selected.length * degree === space.length) break;
        const images = iterate(rows, vector, degree);
        const candidate = [...selected, images];
        if (selected.length === 0 || rankOf(candidate.flat()) === candidate.length * degree) {
            selected.push(images);
        }
    }
    return selected;
}

/**
 * Verhältnis zweier Einträge. Sie sind selbst nur genähert, auch 1 ist es also nur ungefähr; ob ein
 * Eintrag null ist, steht dagegen fest.
 */
const ratioOf = (n: bigint, d: bigint): Rounded =>
    n === 0n ? ROUNDED.zero : toRounded(d < 0n ? { n: -n, d: -d } : { n, d });

/** Basis als Spalten in Stufenform: Der letzte Eintrag ungleich 0 jeder Spalte ist 1. */
function normalize(vectors: Matrix<bigint>): Matrix<Rounded> {
    const [single = []] = vectors;
    if (vectors.length === 1) {
        // Ohne Elimination rundet jeder Eintrag nur einmal, und alle 15 Ziffern stehen fest.
        const pivot = single.findLastIndex((value) => value !== 0n);
        const last = single[pivot] ?? 1n;
        return single.map((value, row) => [row === pivot ? ROUNDED.one : ratioOf(value, last)]);
    }
    const rows = vectors.map((vector) => {
        const largest = vector.map(absolute).reduce((a, b) => (a > b ? a : b));
        return vector.map((value) => ratioOf(value, largest)).reverse();
    });
    const { matrix } = reduce(ROUNDED, rows);
    return transpose(matrix.toReversed().map((row) => row.toReversed()));
}

/** Reelle Nullstellen, die größte zuerst; innerhalb eines Faktors haben alle denselben Exponenten. */
const realRootsOf = ({ roots }: RootGroup): IsolatedRoot[] =>
    roots.filter(({ im }) => im === 0n).sort((a, b) => (a.re < b.re ? 1 : -1));

/**
 * Eigenräume zu den reellen Nullstellen λ eines unzerlegbaren Faktors f vom Grad m. Im Kern von
 * f(A) ist q(A)·w mit q(x) = f(x)/(x − λ) ein Eigenvektor. Seine Einträge sind Polynome in λ vom
 * Grad unter m mit rationalen Koeffizienten; ob einer null ist, steht damit ohne Rundung fest, und
 * der Kern ist genau m-mal so groß wie jeder der Eigenräume.
 */
function eigenspaces(matrix: IntegerMatrix, group: RootGroup): Matrix[] {
    const { polynomial } = group;
    const degree = polynomial.length - 1;
    const { rows, denominator } = matrix;
    const image = insertMatrix(polynomial, matrix).map((row) => row.map((n) => rational(n)));
    const space = clearDenominators(kernel(RATIONALS, image));
    if (degree === 1) return [space];

    const vectors = transpose(space).map((vector) => vector.map(({ n }) => n));
    const generators = selectGenerators(rows, vectors, degree);
    // Koeffizient von λⁱ: Σ f_{i+k+1}·Aᵏ·w, mit D^(m−1) erweitert
    const entriesOf = (images: Matrix<bigint>): Polynomial[] =>
        rows.map((_, row) =>
            Array.from({ length: degree }, (__, i) =>
                images.slice(0, degree - i).reduce((sum, vector, k) => {
                    const weight = denominator ** BigInt(degree - 1 - k);
                    return sum + (polynomial[i + k + 1] ?? 0n) * weight * (vector[row] ?? 0n);
                }, 0n),
            ),
        );
    const entries = generators.map(entriesOf);
    return realRootsOf(group).map((root) =>
        normalize(entries.map((row) => evaluateAtRoot(polynomial, root, row))),
    );
}

const approximate = (value: bigint, { exponent }: IsolatedRoot): Entry =>
    value === 0n ? ZERO : toApproximate(scaleBy(value, exponent));

/** Eigenwerte eines unzerlegbaren Faktors; Quadratwurzeln stehen auch in exakter Schreibweise da. */
function valuesOf(group: RootGroup, spaces: readonly Matrix[]): Eigenvalue[] {
    const { polynomial, roots, multiplicity } = group;
    const [c = 0n, b = 0n, a = 1n] = polynomial;
    if (polynomial.length === 2) {
        return [{ re: rational(-c, b), im: ZERO, multiplicity, vectors: spaces[0] ?? null }];
    }
    const isQuadratic = polynomial.length === 3;
    const [plus, minus] = isQuadratic
        ? formatRadicals(polynomial).map((radical) => ({ multiplicity, radical }))
        : [];
    const real = realRootsOf(group).map((root, index): Eigenvalue => {
        const re = approximate(root.re, root);
        const shared = (index === 0 ? plus : minus) ?? { multiplicity };
        return { ...shared, re, im: ZERO, vectors: spaces[index] ?? null };
    });
    const complex = roots
        .filter(({ im }) => im !== 0n)
        .flatMap((root): Eigenvalue[] => {
            const re = isQuadratic ? rational(-b, 2n * a) : approximate(root.re, root);
            const exact = isQuadratic ? squareRoot(rational(4n * a * c - b * b, 4n * a * a)) : null;
            const im = exact ?? approximate(absolute(root.im), root);
            return [
                { ...(plus ?? { multiplicity }), re, im, vectors: null },
                { ...(minus ?? { multiplicity }), re, im: negateEntry(im), vectors: null },
            ];
        });
    return [...real, ...complex];
}

function exactEigenvalues(matrix: Matrix<Rational>): Eigenvalue[] {
    const integers = toIntegers(matrix);
    return factorRoots(characteristicPolynomial(matrix)).flatMap((group) =>
        valuesOf(group, eigenspaces(integers, group)),
    );
}

/** Eigenwerte absteigend, komplexe zuletzt und konjugierte nebeneinander. */
export function eigenvalues(source: Matrix): Eigenvalue[] {
    // Auch ein Produkt mit 0 ist genau, obwohl es als Gleitkommazahl entstand.
    const matrix = source.map((row) => row.map(reveal));
    const values = isExact(matrix)
        ? exactEigenvalues(matrix)
        : roundedEigenvalues(matrix.map((row) => row.map(toRounded)));
    return values
        .map((value) => ({ value, re: entryToNumber(value.re), im: entryToNumber(value.im) }))
        .sort(
            (a, b) =>
                Number(a.im !== 0) - Number(b.im !== 0) ||
                b.re - a.re ||
                Math.abs(b.im) - Math.abs(a.im) ||
                b.im - a.im,
        )
        .map(({ value }) => value);
}
