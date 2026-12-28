import {
    entryToNumber,
    isExact,
    MEASURED,
    RATIONALS,
    toApproximate,
    toRationals,
    toRounded,
    type Entry,
    type Matrix,
} from './field.ts';
import { characteristicPolynomial } from './integer.ts';
import { columnsOf, multiply, transpose } from './matrix.ts';
import { groupRoots, scaleBy } from '../exact/polynomial.ts';
import {
    bitLength,
    divide,
    integerRoot,
    rational,
    squareRoot,
    ZERO,
    type Rational,
} from '../exact/rational.ts';

/** So viele Bits der Wurzel stehen fest, bevor sie zur Gleitkommazahl wird. */
const ROOT_BITS = 64;

/** Quadrat einer gesuchten Zahl; ein gerundetes gilt auf `DOUBLE_BITS` Bits. */
interface Square {
    readonly square: Rational;
    readonly isExact: boolean;
}

/** Wurzel, möglichst exakt; auch wo das Quadrat selbst keine Gleitkommazahl hat */
export function rootOf({ square, isExact: isKnown }: Square): Entry {
    const exact = isKnown ? squareRoot(square) : null;
    if (exact !== null) return exact;
    const missing = 2 * ROOT_BITS - bitLength(square.n) + bitLength(square.d);
    const half = Math.max(0, Math.ceil(missing / 2));
    const root = integerRoot((square.n << BigInt(2 * half)) / square.d);
    return toApproximate(rational(root, 1n << BigInt(half)));
}

/** Quadrate der Singulärwerte absteigend: Eigenwerte von AᵀA oder AAᵀ, die hier exakt entstehen */
function squaredSingularValues(matrix: Matrix): Square[] {
    const exact = toRationals(matrix);
    const wide = matrix.length < columnsOf(matrix);
    const [left, right] = wide ? [exact, transpose(exact)] : [transpose(exact), exact];
    return groupRoots(characteristicPolynomial(multiply(RATIONALS, left, right)), 1)
        .flatMap(({ polynomial, roots, multiplicity }): Square[] => {
            const [constant = 0n, linear = 1n] = polynomial;
            const squares =
                polynomial.length === 2
                    ? [{ square: rational(-constant, linear), isExact: true }]
                    : roots.map(({ re, exponent }) => ({
                          square: scaleBy(re, exponent),
                          isExact: false,
                      }));
            return Array.from({ length: multiplicity }, () => squares).flat();
        })
        .sort((a, b) => (a.square.n * b.square.d < b.square.n * a.square.d ? 1 : -1));
}

/** Singulärwerte absteigend: Wurzeln der Eigenwerte von AᵀA */
export const singularValues = (matrix: Matrix): Entry[] =>
    squaredSingularValues(matrix).map(rootOf);

/** Störungen verschieben jeden Singulärwert höchstens um ihre eigene Norm (Satz von Weyl). */
const uncertaintyOf = (matrix: Matrix): number =>
    isExact(matrix)
        ? 0
        : Math.hypot(...matrix.flat().map((entry) => toRounded(entry).error)) * MEASURED;

/** Spektralnorm: der größte Singulärwert */
export function normOf(matrix: Matrix): Entry {
    const [largest = ZERO] = singularValues(matrix);
    if (isExact(matrix)) return largest;
    const { value, error } = toRounded(largest);
    return { value, error: (error + uncertaintyOf(matrix)) * MEASURED };
}

/** Verhältnis des größten zum kleinsten Singulärwert */
export type Condition =
    | { readonly type: 'known'; readonly value: Entry }
    /** Der kleinste ist null. */
    | { readonly type: 'infinite' }
    /** Der kleinste kann im Rahmen der Rundung null sein. */
    | { readonly type: 'open'; readonly least: number };

export function conditionOf(matrix: Matrix): Condition {
    const squares = squaredSingularValues(matrix);
    const [largest, smallest] = [squares[0], squares.at(-1)];
    if (largest === undefined || smallest === undefined) return { type: 'infinite' };
    if (isExact(matrix)) {
        if (smallest.square.n === 0n) return { type: 'infinite' };
        const square = divide(largest.square, smallest.square);
        const isKnown = largest.isExact && smallest.isExact;
        return { type: 'known', value: rootOf({ square, isExact: isKnown }) };
    }
    const error = uncertaintyOf(matrix);
    const [high, low] = [largest, smallest].map((square) => entryToNumber(rootOf(square)));
    if (high === undefined || low === undefined) return { type: 'infinite' };
    // Beide Singulärwerte bewegen sich unabhängig voneinander; kleiner als 1 ist kein Verhältnis.
    const least = Math.max(1, (high - error) / (low + error) / MEASURED);
    if (low <= error * MEASURED) return { type: 'open', least };
    const most = ((high + error) / (low - error)) * MEASURED;
    if (!Number.isFinite(most)) return { type: 'open', least };
    const value = least + (most - least) / 2;
    return { type: 'known', value: { value, error: ((most - least) / 2) * MEASURED } };
}
