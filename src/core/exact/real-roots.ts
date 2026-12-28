import { spend } from '../budget.ts';
import {
    absolute,
    bitLength,
    compareRationals,
    rational,
    toNumber,
    type Rational,
} from './rational.ts';

/**
 * Bewiesene Einschließung aller reellen Nullstellen eines Polynoms nach Vincent, Collins und Akritas:
 * Intervalle werden halbiert, bis die Vorzeichenregel von Descartes für jedes genau keine oder genau
 * eine Nullstelle zulässt. Koeffizienten dürfen Fehlerschranken haben, etwa für √2 oder π.
 */
export interface BoundedPolynomial {
    /** Ganzzahlige Koeffizienten, der konstante zuerst */
    readonly values: readonly bigint[];
    /** Größtmögliche Abweichung jedes Koeffizienten vom wahren Wert; 0 bei exakten */
    readonly errors: readonly bigint[];
}

export interface RootEnclosure {
    readonly low: Rational;
    readonly high: Rational;
    /** Das Intervall enthält genau eine Nullstelle; sonst ist offen, ob und wie viele es sind. */
    readonly isIsolated: boolean;
}

type Sign = -1 | 0 | 1;

interface Coefficients {
    readonly values: bigint[];
    readonly errors: bigint[];
}

/** Dyadischer Bruch m·2^(−s) */
interface Dyadic {
    readonly m: bigint;
    readonly s: number;
}

export const exactPolynomial = (values: readonly bigint[]): BoundedPolynomial => ({
    values,
    errors: values.map(() => 0n),
});

const toRational = ({ m, s }: Dyadic): Rational =>
    s >= 0 ? rational(m, 1n << BigInt(s)) : rational(m << BigInt(-s));

/** p(y + 1); Fehlerschranken wachsen dabei wie Koeffizienten. */
function shiftByOne(coefficients: bigint[]): void {
    for (let start = coefficients.length - 2; start >= 0; start -= 1) {
        for (let index = start; index < coefficients.length - 1; index += 1) {
            coefficients[index] = (coefficients[index] ?? 0n) + (coefficients[index + 1] ?? 0n);
        }
    }
}

const isExact = ({ errors }: BoundedPolynomial): boolean => errors.every((error) => error === 0n);

/** Länge der größeren Zahl in Maschinenwörtern */
const wordsOf = (a: bigint, b: bigint): number => Math.max(bitLength(a), bitLength(b)) / 64;

function shifted({ values, errors }: Coefficients, isRough: boolean): Coefficients {
    // Eine Addition kostet weit weniger als eine Mikrosekunde, solange die Zahlen kurz sind.
    const words = wordsOf(values[0] ?? 0n, values.at(-1) ?? 0n);
    spend(Math.ceil((values.length ** 2 / 16) * (1 + words / 250)));
    const result = { values: [...values], errors: [...errors] };
    shiftByOne(result.values);
    if (isRough) shiftByOne(result.errors);
    return result;
}

/**
 * Wenigste und meiste Vorzeichenwechsel, wenn unsichere Koeffizienten jedes Vorzeichen haben können;
 * die wenigsten hat die Folge der sicheren.
 */
function countVariations({ values, errors }: Coefficients): readonly [least: number, most: number] {
    let least = 0;
    let last = 0;
    // Meiste Wechsel, wenn das letzte Vorzeichen plus oder minus ist
    let [plus, minus] = [-Infinity, -Infinity];
    let isStarted = false;
    for (const [index, value] of values.entries()) {
        const error = errors[index] ?? 0n;
        if (value === 0n && error === 0n) continue;
        const sign = value > error ? 1 : value < -error ? -1 : 0;
        const [toPlus, toMinus] = isStarted
            ? [Math.max(plus, minus + 1), Math.max(minus, plus + 1)]
            : [0, 0];
        isStarted = true;
        plus = sign < 0 ? -Infinity : toPlus;
        minus = sign > 0 ? -Infinity : toMinus;
        if (sign === 0) continue;
        if (last !== 0 && sign !== last) least += 1;
        last = sign;
    }
    return [least, isStarted ? Math.max(plus, minus) : 0];
}

/** Exponent b, für den alle positiven Nullstellen unter 2ᵇ liegen (nach Fujiwara) */
function rootBound({ values, errors }: BoundedPolynomial): number {
    const degree = values.length - 1;
    const lead = bitLength(absolute(values[degree] ?? 0n) - (errors[degree] ?? 0n));
    let bound = -Infinity;
    for (let index = 0; index < degree; index += 1) {
        const size = absolute(values[index] ?? 0n) + (errors[index] ?? 0n);
        if (size === 0n) continue;
        // |aᵢ/aₙ| < 2^(Länge von aᵢ − Länge von aₙ + 1)
        bound = Math.max(bound, (bitLength(size) - lead + 1) / (degree - index));
    }
    return Math.ceil(bound) + 1;
}

/** p(2ᵇ·y), mit einer Zweierpotenz erweitert, damit alles ganzzahlig bleibt */
function scaleArgument(coefficients: readonly bigint[], exponent: number): bigint[] {
    const degree = coefficients.length - 1;
    return coefficients.map(
        (value, index) =>
            value << BigInt(exponent >= 0 ? exponent * index : -exponent * (degree - index)),
    );
}

/** Ab dieser Tiefe endet die Suche schon, wenn ein Rand nicht mehr von null zu trennen ist. */
const MAX_BLURRED_DEPTH = 64;

/**
 * Ob die Fehlerschranken größer sind als die Werte an beiden Rändern, tief unten an einem. Weiteres
 * Halbieren brächte nur immer mehr solche Intervalle rund um eine mehrfache Nullstelle.
 */
function isBlurred({ values, errors }: Coefficients, depth: number): boolean {
    const total = (parts: readonly bigint[]): bigint => parts.reduce((sum, part) => sum + part, 0n);
    const isAtStart = absolute(values[0] ?? 0n) <= (errors[0] ?? 0n);
    const isAtEnd = absolute(total(values)) <= total(errors);
    return depth >= MAX_BLURRED_DEPTH ? isAtStart || isAtEnd : isAtStart && isAtEnd;
}

interface Node {
    /** Intervall (index, index + 1)·2^(bound − depth) */
    readonly index: bigint;
    readonly depth: number;
    readonly polynomial: Coefficients;
}

function isolatePositive(polynomial: BoundedPolynomial): RootEnclosure[] {
    const bound = rootBound(polynomial);
    if (bound === -Infinity) return [];
    const isRough = !isExact(polynomial);
    const position = (index: bigint, depth: number): Rational =>
        toRational({ m: index, s: depth - bound });
    const found: RootEnclosure[] = [];
    const stack: Node[] = [
        {
            index: 0n,
            depth: 0,
            polynomial: {
                values: scaleArgument(polynomial.values, bound),
                errors: scaleArgument(polynomial.errors, bound),
            },
        },
    ];
    for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
        const { index, depth, polynomial: current } = node;
        const reversed = {
            values: current.values.toReversed(),
            errors: current.errors.toReversed(),
        };
        const [least, most] = countVariations(shifted(reversed, isRough));
        if (most <= 0) continue;
        const isIsolated = least === 1 && most === 1;
        if (isIsolated || (isRough && isBlurred(current, depth))) {
            const [low, high] = [position(index, depth), position(index + 1n, depth)];
            found.push({ low, high, isIsolated });
            continue;
        }
        const left = {
            values: scaleArgument(current.values, -1),
            errors: scaleArgument(current.errors, -1),
        };
        const right = shifted(left, isRough);
        const middle = 2n * index + 1n;
        if (right.values[0] === 0n && right.errors[0] === 0n) {
            const point = position(middle, depth + 1);
            found.push({ low: point, high: point, isIsolated: true });
            // Die Nullstelle am Rand gehört zu keinem der beiden offenen Teile.
            right.values.shift();
            right.errors.shift();
        }
        stack.push(
            { index: middle, depth: depth + 1, polynomial: right },
            { index: 2n * index, depth: depth + 1, polynomial: left },
        );
    }
    return found;
}

/**
 * Schließt alle reellen Nullstellen ein, der Größe nach. Exakte Polynome dürfen keine mehrfachen
 * Nullstellen haben, und p(0) muss von null verschieden sein.
 */
export function isolateRoots(polynomial: BoundedPolynomial): RootEnclosure[] {
    const mirror = (coefficients: readonly bigint[]): bigint[] =>
        coefficients.map((value, index) => (index % 2 === 0 ? value : -value));
    const { values, errors } = polynomial;
    const negative = isolatePositive({ values: mirror(values), errors }).map(
        ({ low, high, ...rest }) => ({
            low: { n: -high.n, d: high.d },
            high: { n: -low.n, d: low.d },
            ...rest,
        }),
    );
    return [...negative, ...isolatePositive(polynomial)].sort(
        (a, b) => compareRationals(a.low, b.low) || compareRationals(a.high, b.high),
    );
}

/** Mit jedem Koeffizienten wachsen die Zahlen um die Länge der Stelle, Produkte kosten beides. */
function spendOnValue(count: number, words: number): void {
    spend(Math.ceil(count / 4 + (count * words) ** 2 / 1000));
}

/** Vorzeichen an der Stelle n/d; `null`, wenn es die Fehlerschranken nicht hergeben */
export function signOfPolynomial(
    { values, errors }: BoundedPolynomial,
    { n, d }: Rational,
): Sign | null {
    let value = 0n;
    let error = 0n;
    let weight = 1n;
    const size = absolute(n);
    spendOnValue(values.length, wordsOf(n, d));
    for (let index = values.length - 1; index >= 0; index -= 1) {
        value = value * n + (values[index] ?? 0n) * weight;
        error = error * size + (errors[index] ?? 0n) * weight;
        weight *= d;
    }
    if (value > error) return 1;
    if (value < -error) return -1;
    return error === 0n ? 0 : null;
}

/** Teilungsstellen in Sechzehnteln: Liegt die Nullstelle genau in der Mitte, hilft die nächste. */
const SPLITS = [8n, 7n, 9n] as const;

const between = (low: Rational, high: Rational, sixteenths: bigint): Rational =>
    rational(
        (16n - sixteenths) * low.n * high.d + sixteenths * high.n * low.d,
        16n * low.d * high.d,
    );

/** Erste Teilungsstelle, an der das Vorzeichen feststeht */
function splitAt(
    polynomial: BoundedPolynomial,
    low: Rational,
    high: Rational,
): { readonly x: Rational; readonly side: Sign } | null {
    for (const share of SPLITS) {
        const x = between(low, high, share);
        const side = signOfPolynomial(polynomial, x);
        if (side !== null) return { x, side };
    }
    return null;
}

/** Wert von p an der Stelle m·2^(−s), erweitert mit 2^(s·Grad) */
function scaledValue(values: readonly bigint[], m: bigint, s: number): bigint {
    const degree = values.length - 1;
    spendOnValue(values.length, Math.max(bitLength(m), s) / 64);
    return values.reduceRight(
        (value, coefficient, index) => value * m + (coefficient << BigInt(s * (degree - index))),
        0n,
    );
}

const signOfInteger = (value: bigint): Sign => (value > 0n ? 1 : value < 0n ? -1 : 0);

/** Ein Rand der Einschließung: Stelle und Wert als Vielfache des gerade benutzten Rasters */
interface End {
    readonly m: bigint;
    readonly value: bigint;
}

/** Teil der Strecke, an dem die Sehne die Achse schneidet, in `cells` gleichen Schritten */
function secantCell(left: End, right: End, cells: bigint): bigint {
    const span = left.value - right.value;
    const isCrossing = signOfInteger(left.value) * signOfInteger(right.value) < 0;
    // An einem offenen Rand mit dem Wert 0 liegt eine andere Nullstelle; er sagt nichts voraus.
    const cell = isCrossing ? (2n * left.value * cells + span) / (2n * span) : cells / 2n;
    return cell < 1n ? 1n : cell > cells - 1n ? cells - 1n : cell;
}

/**
 * Verfeinert nach Abbott: Die Sehne sagt voraus, in welchem von 2ᵏ Teilen die Nullstelle liegt.
 * Stimmt es, verdoppelt sich k, sonst halbiert es sich. So verdoppelt fast jeder Schritt die Zahl der
 * sicheren Stellen, und 1000!·x³ = x + 1 braucht zwanzig Schritte statt Zehntausender. Alle Stellen
 * sind Dualbrüche; zu kürzen ist nichts. `last` ist das Vorzeichen dicht vor dem rechten Rand.
 */
function refineExactly(
    { values }: BoundedPolynomial,
    { low, high }: Pick<RootEnclosure, 'high' | 'low'>,
    last: -1 | 1,
    isEnough: (low: Rational, high: Rational) => boolean,
): Pick<RootEnclosure, 'high' | 'low'> {
    const degree = values.length - 1;
    // Die Nenner sind Zweierpotenzen.
    let s = Math.max(bitLength(low.d), bitLength(high.d)) - 1;
    const endAt = (m: bigint): End => ({ m, value: scaledValue(values, m, s) });
    let left = endAt((low.n << BigInt(s)) / low.d);
    let right = endAt((high.n << BigInt(s)) / high.d);
    const place = ({ m }: End): Rational => toRational({ m, s });
    for (let k = 1; !isEnough(place(left), place(right));) {
        const width = right.m - left.m;
        const finer = ({ m, value }: End): End => ({
            m: m << BigInt(k),
            value: value << BigInt(k * degree),
        });
        s += k;
        [left, right] = [finer(left), finer(right)];
        const guess = endAt(left.m + secantCell(left, right, 1n << BigInt(k)) * width);
        const side = signOfInteger(guess.value);
        if (side === 0) return { low: place(guess), high: place(guess) };
        // Der Rand des vorhergesagten Teils auf der anderen Seite der Nullstelle
        const m = side === last ? guess.m - width : guess.m + width;
        const other = m === left.m ? left : m === right.m ? right : endAt(m);
        const isEnd = other === left || other === right;
        const beyond = signOfInteger(other.value);
        if (beyond === 0 && !isEnd) return { low: place(other), high: place(other) };
        const isHit = isEnd || beyond !== side;
        const near = isHit ? guess : other;
        const far = isHit ? other : side === last ? left : right;
        [left, right] = side === last ? [far, near] : [near, far];
        k = isHit ? 2 * k : Math.max(1, k >> 1);
    }
    return { low: place(left), high: place(right) };
}

/**
 * Verkleinert die Einschließung einer einzelnen Nullstelle, bis `isEnough` zufrieden ist oder die
 * Koeffizienten nicht mehr hergeben. Ihre Ränder müssen Dualbrüche sein wie die aus `isolateRoots`.
 */
export function refineRoot(
    polynomial: BoundedPolynomial,
    enclosure: RootEnclosure,
    isEnough: (low: Rational, high: Rational) => boolean,
): RootEnclosure {
    let { low, high } = enclosure;
    if (low.n === high.n && low.d === high.d) return enclosure;
    // Am offenen Rand kann eine andere Nullstelle liegen; dann gilt das Vorzeichen daneben.
    let sign = signOfPolynomial(polynomial, high);
    if (sign === 0) sign = negated(signOfPolynomial(polynomial, low));
    if (sign === 0) sign = signBefore(polynomial, high);
    if (isExact(polynomial) && sign !== null && sign !== 0) {
        return { ...enclosure, ...refineExactly(polynomial, enclosure, sign, isEnough) };
    }
    while (sign !== null && !isEnough(low, high)) {
        const split = splitAt(polynomial, low, high);
        if (split === null) break;
        const { x, side } = split;
        if (side === 0) return { ...enclosure, low: x, high: x };
        if (side === sign) high = x;
        else low = x;
    }
    return { ...enclosure, low, high };
}

const negated = (sign: Sign | null): Sign | null =>
    sign === null || sign === 0 ? sign : sign === 1 ? -1 : 1;

/** Vorzeichen dicht links einer einfachen Nullstelle: das umgekehrte der Ableitung */
function signBefore({ values, errors }: BoundedPolynomial, x: Rational): Sign | null {
    const derive = (coefficients: readonly bigint[]): bigint[] =>
        coefficients.slice(1).map((value, index) => value * BigInt(index + 1));
    return negated(signOfPolynomial({ values: derive(values), errors: derive(errors) }, x));
}

/** Beide Grenzen runden auf dieselbe Gleitkommazahl; genauer geht es in der Anzeige nicht. */
export const isSettledDouble = (low: Rational, high: Rational): boolean =>
    toNumber(low) === toNumber(high);
