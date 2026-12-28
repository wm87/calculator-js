import { CalculatorError } from '../errors.ts';
import {
    add,
    bitLength,
    divide,
    fromNumber,
    multiply,
    negate,
    ONE,
    toNumber,
    ZERO,
    type Rational,
} from '../exact/rational.ts';

/** Gerundete Zahl: Der wahre Wert liegt höchstens `error` neben `value`. */
export interface Rounded {
    readonly value: number;
    readonly error: number;
    /** Größe der Zahlen, die sich zu einem Wert um 0 weggehoben haben */
    readonly size?: number;
}

/** Matrixeintrag: exakt als Bruch oder gerundet mit Fehlerschranke. */
export type Entry = Rational | Rounded;

export type Matrix<T = Entry> = readonly (readonly T[])[];

/** Rechenregeln eines Zahlbereichs; damit gelten alle Verfahren exakt wie gerundet. */
export interface Field<T extends Entry> {
    readonly zero: T;
    readonly one: T;
    readonly add: (a: T, b: T) => T;
    readonly negate: (a: T) => T;
    readonly multiply: (a: T, b: T) => T;
    readonly divide: (a: T, b: T) => T;
    /** Bei gerundeten Zahlen: ob der wahre Wert null sein kann. */
    readonly isZero: (a: T) => boolean;
    /** Determinante einer Matrix, in deren erster Spalte kein Eintrag sicher von null verschieden ist */
    readonly openDeterminant: (matrix: Matrix<T>) => T;
    /** Eignung als Pivotelement seiner Zeile; das größte gewinnt, bei Gleichstand das erste. */
    readonly pivotQuality: (a: T, row: readonly T[]) => number;
}

export const RATIONALS: Field<Rational> = {
    zero: ZERO,
    one: ONE,
    add,
    negate,
    multiply,
    divide,
    isZero: ({ n }) => n === 0n,
    openDeterminant: () => ZERO,
    // Ohne Rundungsfehler ist jeder Pivot gleich gut. So bleiben Zeilentausche die Ausnahme.
    pivotQuality: () => 1,
};

/** Wurzeln und Funktionswerte sind auf wenige Einheiten der letzten Stelle genau. */
const INPUT_ERROR = 4 * Number.EPSILON;

/** Gerundete Zahl aus einer Rechnung, die selbst keine Schranke nennt; auch 0 ist dann unsicher. */
export const rounded = (
    value: number,
    error = INPUT_ERROR * (value === 0 ? 1 : Math.abs(value)) + Number.MIN_VALUE,
): Rounded => ({ value, error });

const isKnown = ({ error }: Rounded): boolean => error === 0;
const isKnownZero = ({ value, error }: Rounded): boolean => value === 0 && error === 0;
const mayBeZero = ({ value, error }: Rounded): boolean => Math.abs(value) <= error;

/** Größter Betrag, den die Zahl haben kann */
export const boundOf = ({ value, error }: Rounded): number => Math.abs(value) + error;

/** Genau diese Gleitkommazahl. Ohne jeden Fehler dürfen nur ganze Zahlen stehen, siehe `step`. */
export const fraction = (value: number): Rounded => ({
    value,
    error: Number.isSafeInteger(value) ? 0 : Number.MIN_VALUE,
});

/** Größter und kleinster Zweierexponent, dessen Kehrwert auch eine Gleitkommazahl ist */
const MAX_EXPONENT = 1022;

/** Zweierpotenz in der Größe der Zahl; mit ihr zu multiplizieren rundet nicht. */
export function powerOfTwoNear(size: number): number {
    const exponent = size === 0 ? 0 : Math.ceil(Math.log2(size));
    return 2 ** Math.max(-MAX_EXPONENT, Math.min(MAX_EXPONENT, exponent));
}

/** Die Zahl mal einer Zweierpotenz */
export function rescale(entry: Rounded, unit: number): Rounded {
    if (isKnownZero(entry)) return entry;
    const scaled = { value: entry.value * unit, error: entry.error * unit + Number.MIN_VALUE };
    return entry.size === undefined ? scaled : { ...scaled, size: entry.size * unit };
}

/** Getippt steht ≈0.00 neben Zahlen, die mindestens eine Stelle größer sind. */
export const DECLARED_ZERO = 10;

/** Größe dessen, was sich zu dieser Zahl aufgehoben hat, sonst ihre eigene */
export const sizeOf = ({ value, error, size }: Rounded): number =>
    size ?? (value === 0 ? DECLARED_ZERO * error : Math.abs(value));

/** Zuschlag für die Rundungen in den Schranken selbst */
export const OUTWARD = 1 + 16 * Number.EPSILON;

/**
 * Ergebnis eines Rechenschritts samt dessen Rundung. Aus genauen Zahlen entstandene ganze bleiben
 * genau. Am Fehler allein ist das nicht zu erkennen, denn auch er kann in der Rechnung unter die
 * kleinste Gleitkommazahl fallen.
 */
function step(value: number, error: number, size: number, isExact: boolean): Rounded {
    if (isExact && Number.isSafeInteger(value)) return { value, error: 0 };
    const bound = error * OUTWARD + Number.EPSILON * Math.abs(value) + 4 * Number.MIN_VALUE;
    if (!Number.isFinite(value) || !Number.isFinite(bound)) {
        throw new CalculatorError('overflow', 'Ergebnis zu groß');
    }
    const known = { value, error: bound };
    return mayBeZero(known) ? { ...known, size } : known;
}

function multiplyRounded(a: Rounded, b: Rounded): Rounded {
    const product = a.value * b.value;
    const linear = Math.abs(a.value) * b.error + Math.abs(b.value) * a.error;
    const both = a.error * b.error;
    const size = sizeOf(a) * sizeOf(b);
    const isExact = (isKnown(a) && isKnown(b)) || isKnownZero(a) || isKnownZero(b);
    // Kennt man beide Vorzeichen, liegt die Mitte aller Produkte um das der Fehler weiter außen.
    return mayBeZero(a) || mayBeZero(b)
        ? step(product, linear + both, size, isExact)
        : step(product + Math.sign(product) * both, linear, size, isExact);
}

/** Bis zu diesem relativen Fehler des Nenners ist der Kehrwert so gut wie linear. */
const LINEAR_ERROR = 1e-8;

function divideRounded(a: Rounded, b: Rounded): Rounded {
    const least = Math.abs(b.value) - b.error;
    if (!(least > 0)) throw new RangeError('Nenner darf nicht null sein können');
    if (b.error > LINEAR_ERROR * least) {
        const [low, high] = [1 / boundOf(b), 1 / least];
        const middle = (Math.sign(b.value) * (low + high)) / 2;
        const spread = b.error * low * high + 2 * Number.EPSILON * high;
        return multiplyRounded(a, step(middle, spread, high, false));
    }
    const value = a.value / b.value;
    return step(
        value,
        (a.error + Math.abs(value) * b.error) / least,
        sizeOf(a) / Math.abs(b.value),
        (isKnown(a) && isKnown(b)) || isKnownZero(a),
    );
}

/** Zuschlag für die Rundungen beim Messen einiger Längen */
export const MEASURED = 1 + 1e-12;

/**
 * Ob sich aus jeder Zeile und jeder Spalte genau eine der markierten Stellen auswählen lässt. Sonst
 * enthält jeder Summand der Determinante eine Null, und sie ist bewiesen null.
 */
function hasTransversal(marks: Matrix<boolean>): boolean {
    // Mengen von Spalten, die sich mit den bisherigen Zeilen belegen lassen
    let taken = new Set([0]);
    for (const row of marks) {
        const columns = row.flatMap((isMarked, column) => (isMarked ? 1 << column : []));
        taken = new Set(
            [...taken].flatMap((set) =>
                columns.filter((column) => (set & column) === 0).map((column) => set | column),
            ),
        );
    }
    return taken.size > 0;
}

/** Schranke von Hadamard: Kein Betrag ist größer als das Produkt der Zeilen- oder Spaltenlängen. */
function boundDeterminant(rows: Matrix<number>): number {
    const lengthsOf = (vectors: Matrix<number>): number =>
        vectors.reduce((product, vector) => product * Math.hypot(...vector), 1);
    const columns = rows.map((_, column) => rows.map((row) => row[column] ?? 0));
    return Math.min(lengthsOf(rows), lengthsOf(columns));
}

/**
 * Gleitkommazahlen mit mitlaufender Fehlerschranke. Als null gilt nur, was nach den tatsächlich
 * ausgeführten Rechnungen null sein kann. Eine feste Toleranz verwechselte dagegen kleine Einträge
 * neben großen mit Rundungsresten.
 */
export const ROUNDED: Field<Rounded> = {
    zero: { value: 0, error: 0 },
    one: { value: 1, error: 0 },
    add: (a, b) =>
        step(
            a.value + b.value,
            a.error + b.error,
            Math.max(sizeOf(a), sizeOf(b)),
            isKnown(a) && isKnown(b),
        ),
    negate: (a) => ({ ...a, value: -a.value }),
    multiply: multiplyRounded,
    divide: divideRounded,
    isZero: mayBeZero,
    openDeterminant: (matrix) => {
        if (!hasTransversal(matrix.map((row) => row.map((entry) => !isKnownZero(entry))))) {
            return ROUNDED.zero;
        }
        const lengthsOf = (measure: (entry: Rounded) => number): number =>
            boundDeterminant(matrix.map((row) => row.map(measure)));
        return step(0, lengthsOf(boundOf) * MEASURED, lengthsOf(sizeOf), false);
    },
    // Am größten Eintrag der Zeile gemessen, sonst hinge die Wahl von deren Einheit ab.
    pivotQuality: ({ value }, row) =>
        Math.abs(value) / Math.max(...row.map((entry) => Math.abs(entry.value))),
};

/** Skalarprodukt mit mitlaufender Schranke */
export const dot = (a: readonly Rounded[], b: readonly Rounded[]): Rounded =>
    a.reduce(
        (sum, value, index) => ROUNDED.add(sum, ROUNDED.multiply(value, b[index] ?? ROUNDED.zero)),
        ROUNDED.zero,
    );

/** So groß darf ein Wert um 0 neben den Zahlen, aus denen er entstand, höchstens sein. */
const NEGLIGIBLE = 1 / 4;
/** Darunter verlieren Gleitkommazahlen Stellen, und auch die Größe läuft in der Rechnung zu 0 unter. */
export const SMALLEST_SHOWN = 1e-300;
/** Wie bei der Eingabe: ≈ 0 steht für einen Wert, der auf 0 gerundet ist. */
const HALF_UNIT = 0.5;

/** Ob der wahre Wert sicher nahe bei 0 liegt und nicht nur 0 sein kann */
export function isNearZero(entry: Rounded): boolean {
    const bound = boundOf(entry);
    const limit = Math.max(SMALLEST_SHOWN, NEGLIGIBLE * sizeOf(entry));
    return mayBeZero(entry) && bound <= Math.min(HALF_UNIT, limit);
}

/** Eintrag eines Vektors, dessen Länge oder größter Eintrag 1 ist; daran misst sich ein Rest um 0. */
export const besideOne = (entry: Rounded): Rounded =>
    mayBeZero(entry) && !isKnownZero(entry) ? { ...entry, size: 1 } : entry;

/** Ein Rest nahe bei 0 ist nur noch Rundungsfehler und wird als 0 geführt. */
export const settle = (entry: Rounded): Rounded =>
    entry.value !== 0 && isNearZero(entry)
        ? { value: 0, error: boundOf(entry) * OUTWARD, size: sizeOf(entry) }
        : entry;

export function isRational(entry: Entry): entry is Rational {
    return 'n' in entry;
}

export const isZero = (entry: Entry): boolean =>
    isRational(entry) ? RATIONALS.isZero(entry) : ROUNDED.isZero(entry);

/** Länge eines Bruchs; Gleitkommazahlen kosten immer gleich viel. */
export const bitsOf = (entry: Entry): number =>
    isRational(entry) ? bitLength(entry.n) + bitLength(entry.d) : 0;

/** Brüche aus kürzeren Zahlen sind immer gleich schnell gerechnet. */
const SHORT = 1n << 64n;

const isShort = (entry: Entry): boolean =>
    !isRational(entry) || (entry.d < SHORT && entry.n < SHORT && -entry.n < SHORT);

/**
 * Schritte für a/b oder a + b·c. Am längsten dauert das Kürzen, und vorher ist der Bruch so lang wie
 * alle Operanden zusammen; wie lang er danach noch ist, sagt über die Dauer nichts.
 */
export function costOf(...operands: readonly Entry[]): number {
    if (operands.every(isShort)) return 1;
    const bits = operands.reduce((sum, entry) => sum + bitsOf(entry), 0);
    return Math.ceil(bits / 17 + (bits / 460) ** 2);
}

/** Ob die Zahl bewiesen null ist; ein Rundungsrest ist es nicht. */
export const isExactZero = (entry: Entry): boolean =>
    isRational(entry) ? entry.n === 0n : isKnownZero(entry);

export const negateEntry = (entry: Entry): Entry =>
    isRational(entry) ? RATIONALS.negate(entry) : ROUNDED.negate(entry);

export function entryToNumber(entry: Entry): number {
    return isRational(entry) ? toNumber(entry) : entry.value;
}

/** Bruch als Gleitkommazahl; nur ganze Zahlen im sicheren Bereich bleiben ohne Fehler. */
export function toRounded(entry: Entry): Rounded {
    if (!isRational(entry)) return entry;
    const value = toNumber(entry);
    if (!Number.isFinite(value)) throw new CalculatorError('overflow', 'Ergebnis zu groß');
    return step(value, 0, Math.abs(value), entry.d === 1n);
}

/** Was beim Umwandeln in eine Gleitkommazahl höchstens verloren geht */
export const conversionError = (value: number): number =>
    Number.EPSILON * Math.abs(value) + Number.MIN_VALUE;

/**
 * Bruch, der einen irrationalen Wert auf mehr Stellen annähert, als eine Gleitkommazahl hat. Falsch
 * ist daran nur deren Rundung; so stehen auch beim Kopieren alle 15 Ziffern fest.
 */
export function toApproximate(source: Rational): Rounded {
    const { value } = toRounded(source);
    return rounded(value, conversionError(value));
}

/** Eine Gleitkommazahl ohne Fehler als Bruch */
export const reveal = (entry: Entry): Entry =>
    isRational(entry) || entry.error > 0 ? entry : fromNumber(entry.value);

export function isExact(matrix: Matrix): matrix is Matrix<Rational> {
    return matrix.every((row) => row.every(isRational));
}

/** Die gespeicherten Zahlen als Brüche, ohne Rücksicht auf ihren Fehler */
export function toRationals(matrix: Matrix): Matrix<Rational> {
    return matrix.map((row) =>
        row.map((entry) => (isRational(entry) ? entry : fromNumber(entry.value))),
    );
}

/** Rechnet exakt, solange alle Einträge exakt sind, sonst einheitlich mit Gleitkommazahlen. */
export function inCommonField<R>(
    matrices: readonly Matrix[],
    compute: <T extends Entry>(field: Field<T>, ...matrices: Matrix<T>[]) => R,
): R {
    if (matrices.every(isExact)) return compute(RATIONALS, ...matrices);
    return compute(ROUNDED, ...matrices.map((rows) => rows.map((row) => row.map(toRounded))));
}
