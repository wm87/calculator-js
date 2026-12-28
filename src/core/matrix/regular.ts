import {
    boundOf,
    dot,
    fraction,
    MEASURED,
    OUTWARD,
    ROUNDED,
    type Matrix,
    type Rounded,
} from './field.ts';
import { entryAt } from './matrix.ts';

/**
 * Quadratische Matrix aus Kreisen in der komplexen Ebene, zeilenweise abgelegt: Mittelpunkte
 * re + im·i und Radien. Felder aus Gleitkommazahlen, denn davon werden Hunderte geprüft.
 */
interface Discs {
    readonly size: number;
    readonly re: Float64Array;
    readonly im: Float64Array;
    readonly radius: Float64Array;
}

/** Zeilen für das Verfahren von Gauß und Jordan: links die Matrix, rechts die werdende Inverse */
interface Workspace {
    readonly width: number;
    readonly re: Float64Array;
    readonly im: Float64Array;
}

const at = (values: Float64Array, index: number): number => values[index] ?? NaN;

function swapRows({ width, re, im }: Workspace, a: number, b: number): void {
    if (a === b) return;
    for (const values of [re, im]) {
        const row = values.slice(a * width, (a + 1) * width);
        values.copyWithin(a * width, b * width, (b + 1) * width);
        values.set(row, b * width);
    }
}

/** Zeile `row` minus das (re + im·i)-Fache der Zeile `source`; für row = source nur das Vielfache */
function combineRows(work: Workspace, row: number, source: number, re: number, im: number): void {
    const { width } = work;
    const isScaling = row === source;
    for (let column = 0; column < width; column += 1) {
        const target = row * width + column;
        const x = at(work.re, source * width + column);
        const y = at(work.im, source * width + column);
        const productRe = re * x - im * y;
        const productIm = re * y + im * x;
        work.re[target] = isScaling ? productRe : at(work.re, target) - productRe;
        work.im[target] = isScaling ? productIm : at(work.im, target) - productIm;
    }
}

/** Genäherte Inverse der Mittelpunkte; wie gut sie ist, stellt erst die Probe fest. */
function approximateInverse({ size, re, im }: Discs): Omit<Discs, 'radius'> | null {
    const width = 2 * size;
    const work = {
        width,
        re: new Float64Array(size * width),
        im: new Float64Array(size * width),
    };
    for (let row = 0; row < size; row += 1) {
        work.re.set(re.subarray(row * size, (row + 1) * size), row * width);
        work.im.set(im.subarray(row * size, (row + 1) * size), row * width);
        work.re[row * width + size + row] = 1;
    }
    const sizeAt = (row: number, column: number): number =>
        Math.abs(at(work.re, row * width + column)) + Math.abs(at(work.im, row * width + column));
    for (let column = 0; column < size; column += 1) {
        let pivot = column;
        let best = 0;
        for (let row = column; row < size; row += 1) {
            // Am größten Eintrag der Zeile gemessen, sonst hinge die Wahl von deren Einheit ab.
            let largest = 0;
            for (let k = column; k < size; k += 1) largest = Math.max(largest, sizeAt(row, k));
            const quality = sizeAt(row, column) / largest;
            if (quality > best) {
                pivot = row;
                best = quality;
            }
        }
        if (best === 0) return null;
        swapRows(work, column, pivot);
        const x = at(work.re, column * width + column);
        const y = at(work.im, column * width + column);
        const square = x * x + y * y;
        combineRows(work, column, column, x / square, -y / square);
        for (let row = 0; row < size; row += 1) {
            if (row === column) continue;
            const index = row * width + column;
            combineRows(work, row, column, at(work.re, index), at(work.im, index));
        }
    }
    const right = (values: Float64Array): Float64Array => {
        const result = new Float64Array(size * size);
        for (let row = 0; row < size; row += 1) {
            result.set(values.subarray(row * width + size, (row + 1) * width), row * size);
        }
        return result;
    };
    return { size, re: right(work.re), im: right(work.im) };
}

/** Schranken für die Beträge der Einträge von E − R·M, für jede Matrix M in den Kreisen */
function boundDeviation(matrix: Discs, inverse: Omit<Discs, 'radius'>): Float64Array {
    const { size } = matrix;
    const result = new Float64Array(size * size);
    const lengths = inverse.re.map((value, index) => Math.hypot(value, at(inverse.im, index)));
    for (let row = 0; row < size; row += 1) {
        for (let column = 0; column < size; column += 1) {
            let re = row === column ? 1 : 0;
            let im = 0;
            let terms = re;
            let spread = 0;
            for (let k = 0; k < size; k += 1) {
                const a = at(inverse.re, row * size + k);
                const b = at(inverse.im, row * size + k);
                const c = at(matrix.re, k * size + column);
                const d = at(matrix.im, k * size + column);
                re -= a * c - b * d;
                im -= a * d + b * c;
                terms += (Math.abs(a) + Math.abs(b)) * (Math.abs(c) + Math.abs(d));
                spread += at(lengths, row * size + k) * at(matrix.radius, k * size + column);
            }
            const rounding = (size + 4) * (Number.EPSILON * terms + Number.MIN_VALUE);
            result[row * size + column] = (Math.hypot(re, im) + spread + rounding) * OUTWARD;
        }
    }
    return result;
}

const MAX_ITERATIONS = 24;

/** G·x ≤ `bound`·x mit einem positiven Vektor x */
interface SpectralBound {
    readonly bound: number;
    readonly vector: Float64Array;
}

/**
 * Obere Schranke für den Spektralradius einer Matrix G ohne negative Einträge. Nach Collatz und
 * Wielandt ist er höchstens das größte Verhältnis von G·x zu x, für jeden positiven Vektor x; die
 * Potenzmethode führt zum besten hin.
 */
export function boundSpectralRadius(values: Float64Array, size: number): SpectralBound {
    let vector = new Float64Array(size).fill(1);
    let best: SpectralBound = { bound: Infinity, vector };
    for (let iteration = 0; iteration < MAX_ITERATIONS; iteration += 1) {
        const image = new Float64Array(size);
        let largest = 0;
        let highest = 0;
        let lowest = Infinity;
        for (let row = 0; row < size; row += 1) {
            let sum = 0;
            for (let column = 0; column < size; column += 1) {
                sum += at(values, row * size + column) * at(vector, column);
            }
            image[row] = sum;
            largest = Math.max(largest, sum);
            highest = Math.max(highest, sum / at(vector, row));
            lowest = Math.min(lowest, sum / at(vector, row));
        }
        if (Number.isNaN(highest)) return { bound: Infinity, vector };
        if (highest * OUTWARD < best.bound) best = { bound: highest * OUTWARD, vector };
        // Unter dem kleinsten Verhältnis liegt der Spektralradius nie.
        if (largest === 0 || !Number.isFinite(largest) || highest < 1.1 * lowest) return best;
        vector = image.map((value) => value / largest + 1e-9);
    }
    return best;
}

/** Was sich über die Umgebung einer Matrix beweisen lässt */
export interface Clearance {
    /** Unter 1 ist jede Matrix innerhalb der Kreise regulär; `Infinity` heißt ohne Aussage. */
    readonly measure: number;
    /** Dann ist es auch jede M − z·E mit |z| bis hierher; mehr als verlangt wird nicht gesucht. */
    readonly reach: number;
}

/** Größtes h mit G·x + h·|R|·x < x in jeder Zeile */
function reachWith(vector: Float64Array, deviation: Float64Array, lengths: Float64Array): number {
    const size = vector.length;
    const sumOf = (values: Float64Array, row: number): number =>
        vector.reduce((sum, x, column) => sum + at(values, row * size + column) * x, 0) * OUTWARD;
    return Math.min(
        ...vector.map((x, row) => (x - sumOf(deviation, row)) / sumOf(lengths, row) / MEASURED),
    );
}

/**
 * Wie weit eine Matrix innerhalb der Kreise davon entfernt ist, singulär zu sein. Mit einer
 * genäherten Inversen R ist M − z·E regulär, solange G + |z|·|R| mit G ≥ |E − R·M| einen
 * Spektralradius unter 1 hat. Anders als beim Verfahren von Gauß schaukeln sich die Schranken dabei
 * nicht auf.
 */
export function findClearance(matrix: Discs, wanted: number): Clearance {
    const { size } = matrix;
    const inverse = approximateInverse(matrix);
    if (inverse === null) return { measure: Infinity, reach: 0 };
    const deviation = boundDeviation(matrix, inverse);
    const { bound: measure, vector } = boundSpectralRadius(deviation, size);
    if (measure >= 1) return { measure, reach: 0 };
    const lengths = inverse.re.map((value, index) => Math.hypot(value, at(inverse.im, index)));
    const widened = deviation.map((value, index) => value + wanted * at(lengths, index));
    const far = boundSpectralRadius(widened, size);
    if (far.bound * MEASURED < 1) return { measure, reach: wanted };
    // Jeder positive Vektor liefert einen Beweis; welcher weiter reicht, ist vorher nicht bekannt.
    const reach = Math.max(
        ...[vector, far.vector].map((candidate) => reachWith(candidate, deviation, lengths)),
    );
    return { measure, reach: Math.min(wanted, reach) };
}

/**
 * Schranken für die Beträge der Einträge von M⁻¹, für jede Matrix M in den Kreisen; `null`, wenn
 * eine davon singulär sein kann. Aus M⁻¹ = R + (E − R·M)·M⁻¹ folgt für jede Spalte: In der Norm, die
 * mit dem Vektor x aus der Schranke misst, ist sie höchstens 1/(1 − γ) mal so groß wie die von R.
 */
export function boundInverse(matrix: Discs): Float64Array | null {
    const { size } = matrix;
    const inverse = approximateInverse(matrix);
    if (inverse === null) return null;
    const { bound, vector } = boundSpectralRadius(boundDeviation(matrix, inverse), size);
    if (bound >= 1) return null;
    const lengths = inverse.re.map((value, index) => Math.hypot(value, at(inverse.im, index)));
    const norms = Array.from({ length: size }, (_, column) =>
        Math.max(...vector.map((x, row) => at(lengths, row * size + column) / x)),
    );
    const share = bound / (1 - bound);
    return lengths.map((length, index) => {
        const norm = norms[index % size] ?? Infinity;
        return (length + share * norm * at(vector, Math.floor(index / size))) * OUTWARD;
    });
}

/** Runden, in denen sich eine Schranke bestätigen muss */
const MAX_CONFIRMATIONS = 60;

/**
 * Schranken um die Lösungen aller Systeme M·x = b innerhalb der Fehlerschranken, `null` ohne Beweis,
 * dass jedes eindeutig lösbar ist. Mit der genäherten Inversen R und G ≥ |E − R·M| liegt x höchstens
 * u neben R·b, sobald |R|·|b − M·R·b| + G·u ≤ u gilt.
 */
export function encloseSolution(
    matrix: Matrix<Rounded>,
    right: readonly Rounded[],
): Rounded[] | null {
    const size = matrix.length;
    const entries = matrix.flat();
    const discs: Discs = {
        size,
        re: Float64Array.from(entries, ({ value }) => value),
        im: new Float64Array(size * size),
        radius: Float64Array.from(entries, ({ error }) => error),
    };
    const inverse = approximateInverse(discs);
    if (inverse === null) return null;
    const deviation = boundDeviation(discs, inverse);
    if (boundSpectralRadius(deviation, size).bound >= 1) return null;

    const rows = right.map((_, row) =>
        right.map((__, column) => fraction(at(inverse.re, row * size + column))),
    );
    const center = rows.map((row) => fraction(dot(row, right).value));
    const residual = matrix.map((row, index) =>
        ROUNDED.add(entryAt([right], 0, index), ROUNDED.negate(dot(row, center))),
    );
    const start = rows.map((row) => boundOf(dot(row, residual)) * OUTWARD);
    const imageOf = (vector: readonly number[]): number[] =>
        start.map((least, row) =>
            vector.reduce((sum, x, k) => sum + at(deviation, row * size + k) * x * OUTWARD, least),
        );
    let bound = start;
    for (let round = 0; round < MAX_CONFIRMATIONS; round += 1) {
        const image = imageOf(bound).map((value) => value * OUTWARD);
        if (image.every((value, index) => value <= (bound[index] ?? 0))) {
            return center.map(({ value }, index) => ({ value, error: bound[index] ?? Infinity }));
        }
        bound = image.map((value) => value * 1.05 + Number.MIN_VALUE);
    }
    return null;
}

/** Zeile und Spalte des größten Eintrags der Inversen, also dessen, an dem die Matrix am ehesten hängt */
export function findWeakest(matrix: Discs): readonly [row: number, column: number] {
    const inverse = approximateInverse(matrix);
    if (inverse === null) return [0, 0];
    const index = inverse.re.reduce(
        (best, value, k) => (Math.abs(value) > Math.abs(at(inverse.re, best)) ? k : best),
        0,
    );
    return [Math.floor(index / matrix.size), index % matrix.size];
}

/**
 * A − z·E für alle z im Kreis um `re + im·i` mit dem Radius `reach`. Der Punkt ist von `origin` aus
 * gemessen; dicht neben einem Eigenwert ginge sein Abstand sonst in der Rundung unter.
 */
export function shiftBy(
    matrix: Matrix<Rounded>,
    origin: readonly [re: number, im: number],
    [x, y]: readonly [re: number, im: number],
    reach: number,
): Discs {
    const size = matrix.length;
    const discs = {
        size,
        re: new Float64Array(size * size),
        im: new Float64Array(size * size),
        radius: new Float64Array(size * size),
    };
    for (const [row, entries] of matrix.entries()) {
        for (const [column, { value, error }] of entries.entries()) {
            const index = row * size + column;
            discs.re[index] = value;
            discs.radius[index] = error;
            if (row !== column) continue;
            const near = value - origin[0];
            const terms = Math.abs(near) + Math.abs(x) + Math.hypot(origin[1], y);
            discs.re[index] = near - x;
            discs.im[index] = -origin[1] - y;
            discs.radius[index] = (error + reach + Number.EPSILON * terms) * OUTWARD;
        }
    }
    return discs;
}

/** Summe der Beträge je Zeile, höchstens; kein Eigenwert hat einen größeren Betrag. */
export const boundEigenvalues = (matrix: Matrix<Rounded>): number =>
    Math.max(...matrix.map((row) => row.reduce((sum, entry) => sum + boundOf(entry), 0)));
