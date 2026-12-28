import type { RealFunction } from './compile.ts';

/**
 * Ableitungen aus Funktionswerten, für Funktionen ohne exakten Term. Die Schrittweite wird so lange
 * verkleinert, bis linker und rechter Differenzenquotient aufeinander zulaufen. Tun sie das nicht,
 * hat die Funktion dort einen Knick, einen Sprung oder eine senkrechte Tangente und keine Ableitung.
 */

/** Verhältnis aufeinanderfolgender Schrittweiten */
const SHRINK = 8;
const LARGEST_STEP = 2 ** -7;
/** Kleinste Schrittweiten im Verhältnis zu |x|; darunter bleibt nur noch Rundung übrig. */
const SMALLEST_SLOPE_STEP = 2 ** -31;
const SMALLEST_CURVATURE_STEP = 2 ** -34;
/** Bei lauter gleichen Werten gibt es keine Rundungsfehler, etwa zwischen zwei Stufen von floor. */
const SMALLEST_FLAT_STEP = 2 ** -40;
/** Bei x = 0 gibt es keinen Maßstab für die Schrittweite. */
const SMALLEST_AT_ZERO = 2 ** -80;
/** Noch kleinere Schritte haben selbst keine Ziffern mehr. */
const SMALLEST_STEP = 2 ** -1000;
/** So nah an einer Sprungstelle oder einem Knick gibt es keine verlässliche Ableitung mehr. */
export const SLOPE_BLUR = 4 * SMALLEST_SLOPE_STEP;
export const CURVATURE_BLUR = 2 ** -16;

/** So viel kleiner muss der Unterschied beider Seiten bei jedem Schritt mindestens werden. */
const CONVERGING = 0.7;
/** Wächst die Näherung schneller, ist die Tangente senkrecht oder die Stelle ein Sprung. */
const MAX_GROWTH = 2;
/**
 * Rundungsfehler eines Funktionswerts, in Einheiten der letzten Stelle. Auch die Stelle selbst ist
 * gerundet; neben einer Nullstelle wie der von sin(5x) bei 2π/5 überwiegt das.
 */
const ROUNDING = 4 * Number.EPSILON;
/** Relative Genauigkeit, ab der kleinere Schritte nur noch zur Bestätigung dienen */
const SETTLED = 2 ** -34;
/** So viel kleinere Schritte müssen ein Ergebnis bestätigen; große überspringen Stufen von floor. */
const CONFIRMING = SHRINK ** 4;
/** So viele Unsicherheiten weit müssen zwei Näherungen auseinanderliegen, um sich zu widersprechen. */
const CONTRADICTING = 8;
/** Gröbere Ergebnisse gelten nicht als Ableitung. */
const USABLE = 1e-3;
/** So klein muss der Fehler neben dem Verlauf von f sein, damit eine Ableitung null heißen darf. */
const NEGLIGIBLE = 1e-6;

/** Näherung einer Ableitung bei einer Schrittweite */
interface Estimate {
    readonly value: number;
    /** Unterschied zwischen den Näherungen von links und von rechts */
    readonly gap: number;
    readonly noise: number;
    /**
     * Größe der nächstniedrigeren Ableitung; wo f bis auf Rundung gleich bleibt, die von f selbst.
     * Daran misst sich, ob von dieser nur Rundung übrig ist.
     */
    readonly course: number;
}
const FLAT: Estimate = { value: 0, gap: 0, noise: 0, course: 0 };
/** `loss` ist der Fehler von f, wenn Auslöschung ihn über das Übliche hebt. */
type Estimator = (f: RealFunction, x: number, y: number, step: number, loss: number) => Estimate;

const estimateSlope: Estimator = (f, x, y, step, loss) => {
    const [a, b] = [x - step, x + step];
    const [low, high] = [f(a), f(b)];
    if (low === y && high === y) return FLAT;
    const [left, right] = [(y - low) / (x - a), (high - y) / (b - x)];
    const size = Math.abs(low) + Math.abs(y) + Math.abs(high);
    const change = Math.abs(high - y) + Math.abs(y - low);
    const noise = ROUNDING * (size + (Math.abs(x) * change) / step) + 2 * loss;
    const isConstant = change <= ROUNDING * size + 2 * loss;
    return {
        value: (left + right) / 2,
        gap: Math.abs(right - left),
        noise: noise / step,
        course: isConstant ? size : 0,
    };
};

const estimateCurvature: Estimator = (f, x, y, step, loss) => {
    const values = [-2, -1, 1, 2].map((count) => f(x + count * step));
    if (values.every((value) => value === y)) return FLAT;
    const [first = NaN, low = NaN, high = NaN, last = NaN] = values;
    const second = (a: number, b: number, c: number): number => (a - b - (b - c)) / (step * step);
    const size = values.reduce((sum, value) => sum + Math.abs(value), Math.abs(y));
    const change = Math.abs(high - low);
    const noise = ROUNDING * (size + (Math.abs(x) * change) / step) + 4 * loss;
    return {
        value: second(low, y, high),
        gap: Math.abs(second(y, high, last) - second(first, low, y)),
        noise: noise / (step * step),
        course: change <= noise ? size : change / (2 * step),
    };
};

interface Limit {
    readonly value: number;
    readonly error: number;
    readonly step: number;
    readonly course: number;
}
const NO_LIMIT: Limit = { value: NaN, error: Infinity, step: 0, course: 0 };

/** Verkleinert die Schrittweite und behält die genaueste Näherung, auf die beide Seiten zulaufen. */
function converge(
    estimate: Estimator,
    smallest: number,
    f: RealFunction,
    x: number,
    loss: number,
): number {
    const y = f(x);
    if (Number.isNaN(y)) return NaN;
    const last =
        x === 0 ? SMALLEST_AT_ZERO : Math.max(Math.abs(x) * SMALLEST_FLAT_STEP, SMALLEST_STEP);
    let previous: Estimate | null = null;
    let best = NO_LIMIT;
    /** Größenordnung der Ableitung in der Umgebung */
    let scale = 0;
    for (let step = LARGEST_STEP * Math.max(1, Math.abs(x)); step >= last; step /= SHRINK) {
        const current = estimate(f, x, y, step, loss);
        const isTooFine = step < Math.abs(x) * smallest && current !== FLAT;
        if (Number.isNaN(current.value + current.gap) || isTooFine) {
            previous = null;
            continue;
        }
        const { value, gap, noise, course } = current;
        const isContradicting: boolean =
            Math.abs(value - best.value) > CONTRADICTING * (best.error + noise);
        if (isContradicting) best = NO_LIMIT;
        scale = Math.max(scale, Math.abs(value) + gap);
        const isConverging: boolean =
            previous !== null &&
            gap <= CONVERGING * previous.gap + 4 * noise &&
            Math.abs(value) <= MAX_GROWTH * Math.abs(previous.value) + 4 * noise;
        if (previous !== null && isConverging) {
            const change = value - previous.value;
            const error = Math.abs(change) / SHRINK + noise;
            // Der Fehler der Mitte fällt mit dem Quadrat der Schrittweite.
            if (error < best.error) {
                best = { value: value + change / (SHRINK ** 2 - 1), error, step, course };
            }
            // Von da an wächst nur noch der Rundungsfehler.
            const isSettled =
                best.error <= SETTLED * Math.abs(best.value) || noise > 8 * best.error;
            if (isSettled && step * CONFIRMING <= best.step) break;
        } else if (previous !== null && gap + Math.abs(value) > 8 * noise) best = NO_LIMIT;
        previous = current;
    }
    const { value, error, course } = best;
    const isZero = Math.abs(value) <= error;
    if (error <= USABLE * Math.max(Math.abs(value), scale)) return isZero ? 0 : value;
    return isZero && error <= NEGLIGIBLE * course ? 0 : NaN;
}

const withoutLoss: RealFunction = () => 0;

/** Steigung; `NaN` an Sprüngen, Knicken und Rändern */
export const slopeOf =
    (f: RealFunction, lossAt = withoutLoss): RealFunction =>
    (x) =>
        converge(estimateSlope, SMALLEST_SLOPE_STEP, f, x, lossAt(x));

/** Zweite Ableitung; `NaN`, wo die erste einen Knick hat oder fehlt */
export const curvatureOf =
    (f: RealFunction, lossAt = withoutLoss): RealFunction =>
    (x) =>
        converge(estimateCurvature, SMALLEST_CURVATURE_STEP, f, x, lossAt(x));
