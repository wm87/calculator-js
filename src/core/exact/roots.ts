import { spend } from '../budget.ts';
import { CalculatorError } from '../errors.ts';
import type { Polynomial } from './polynomial.ts';
import { absolute, bitLength, integerRoot, toNumber } from './rational.ts';

/**
 * Nullstellen ganzzahliger Polynome mit bewiesener Fehlerschranke. Gleitkommazahlen liefern nur die
 * Startwerte; ob die Näherungen stimmen, entscheidet eine ganzzahlige Rechnung, deren Genauigkeit
 * wächst, bis jede Nullstelle allein in ihrer Kreisscheibe liegt.
 */

/** Genau eine Nullstelle liegt höchstens radius·2^exponent neben (re + im·i)·2^exponent. */
export interface IsolatedRoot {
    /** 0 steht nur da, wenn der Realteil beweisbar null ist; ebenso beim Imaginärteil. */
    readonly re: bigint;
    readonly im: bigint;
    readonly radius: bigint;
    readonly exponent: number;
}

/** Verlangte Genauigkeit in Bits */
export interface Accuracy {
    /** Der Fehler bleibt unter 2^−absolute. */
    readonly absolute: number;
    /** So viele Bits von Real- und Imaginärteil gelten jeweils. */
    readonly relative: number;
}

type Point = readonly [re: bigint, im: bigint];
type Disc = Omit<IsolatedRoot, 'exponent'>;

/** Genug, um danach auf die nächste Gleitkommazahl zu runden */
export const DOUBLE_BITS = 60;
const START_BITS = 80;
/** Nullstellen, die erst danach auseinandergehen, bräuchten Sekunden. */
const MAX_BITS = 40_000;
const MAX_ROUNDS = 40;
const MAX_START_ROUNDS = 60;
/** Jede Runde verdoppelt die Stellen des Schwerpunkts. */
const MAX_CENTERINGS = 16;
/** Meist genügen weniger Runden, dann wird nie gedreht. */
const TURN_INTERVAL = 8;
const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
/** Kleinere Schritte sind nur noch Rundung in den letzten Bits. */
const SETTLED_STEP = 64n;
/** Auch n-mal so große Scheiben berühren sich nicht; `areRootsOf` braucht diesen Abstand. */
const CLEARANCE = 4n;

const square = (value: bigint): bigint => value * value;

const sizesOf = (polynomial: Polynomial): number[] => polynomial.map(bitLength);

/** Kleinstes k, das zu Koeffizienten dieser Längen alle Nullstellen sicher unter 2^(k + 1) hält */
function boundOf(sizes: readonly number[]): number {
    const lead = sizes.at(-1) ?? 1;
    const degree = sizes.length - 1;
    const slopes = sizes
        .slice(0, degree)
        .flatMap((size, index) =>
            size === 0 ? [] : Math.ceil((size - lead + 1) / (degree - index)),
        );
    return Math.max(...slopes);
}

/** Schranke von Fujiwara für die Nullstellen: Alle liegen unter 2^(k + 1). */
export const magnitudeOf = (polynomial: Polynomial): number => boundOf(sizesOf(polynomial));

/** Setzt x = 2^k·y ein, damit alle Nullstellen die Größenordnung 1 haben. */
function rescale(polynomial: Polynomial, k: number): bigint[] {
    const degree = polynomial.length - 1;
    return polynomial.map(
        (value, index) => value << BigInt(k >= 0 ? k * index : k * (index - degree)),
    );
}

// --- Startwerte ----------------------------------------------------------------------------------

/**
 * Geschätzte Beträge der Nullstellen: die Steigungen des Newton-Polygons (Bini 1996). Ohne sie
 * begännen neben einer großen Nullstelle alle kleinen viel zu weit außen.
 */
function estimateRadii(sizes: readonly number[]): number[] {
    type Corner = readonly [index: number, size: number];
    const slope = ([left, low]: Corner, [right, high]: Corner): number =>
        (high - low) / (right - left);
    const hull: Corner[] = [];
    for (const [index, size] of sizes.entries()) {
        if (size === 0) continue;
        const corner: Corner = [index, size];
        for (;;) {
            const [before, last] = [hull.at(-2), hull.at(-1)];
            if (before === undefined || last === undefined) break;
            if (slope(before, last) > slope(last, corner)) break;
            hull.pop();
        }
        hull.push(corner);
    }
    return hull.slice(1).flatMap((corner, index): number[] => {
        const left = hull[index] ?? corner;
        return Array.from({ length: corner[0] - left[0] }, () => 2 ** -slope(left, corner));
    });
}

const largerPart = ([re, im]: Point): number => Math.max(bitLength(re), bitLength(im));

/**
 * Gleitkommanäherungen aller Nullstellen ungleich 0 zugleich (Verfahren von Aberth und Ehrlich). Die
 * Koeffizienten dürfen komplex sein.
 */
function approximate(polynomial: readonly Point[]): (readonly [number, number])[] {
    const [a, b] = polynomial.at(-1) ?? [1n, 0n];
    const norm = square(a) + square(b);
    const coefficients = polynomial
        .map(([re, im]) => [
            toNumber({ n: re * a + im * b, d: norm }),
            toNumber({ n: im * a - re * b, d: norm }),
        ])
        .reverse();
    const roots = estimateRadii(polynomial.map(largerPart)).map(
        (radius, index): readonly [number, number] => {
            // Der Goldene Winkel verteilt sie ohne Symmetrie; aus der fänden sie nie auseinander.
            const angle = GOLDEN_ANGLE * index + 0.4;
            return [radius * Math.cos(angle), radius * Math.sin(angle)];
        },
    );

    for (let round = 0; round < MAX_START_ROUNDS; round += 1) {
        let isMoving = false;
        for (const [index, [x, y]] of roots.entries()) {
            // Wert p + qi und Ableitung dp + dqi nach Horner
            let [p, q, dp, dq] = [0, 0, 0, 0];
            for (const [re = 0, im = 0] of coefficients) {
                [dp, dq] = [dp * x - dq * y + p, dp * y + dq * x + q];
                [p, q] = [p * x - q * y + re, p * y + q * x + im];
            }
            const slope = dp * dp + dq * dq;
            const [nx, ny] = [(p * dp + q * dq) / slope, (q * dp - p * dq) / slope];

            // Abstoßung durch die übrigen Näherungen, damit keine zwei zusammenfallen
            let [sx, sy] = [0, 0];
            for (const [other, [ox, oy]] of roots.entries()) {
                if (other === index) continue;
                const distance = (x - ox) ** 2 + (y - oy) ** 2;
                sx += (x - ox) / distance;
                sy -= (y - oy) / distance;
            }
            const [ex, ey] = [1 - nx * sx + ny * sy, -nx * sy - ny * sx];
            const norm = ex * ex + ey * ey;
            const [cx, cy] = [(nx * ex + ny * ey) / norm, (ny * ex - nx * ey) / norm];
            // Was hier nicht weiterkommt, holt die ganzzahlige Rechnung nach.
            if (!Number.isFinite(cx) || !Number.isFinite(cy)) continue;
            roots[index] = [x - cx, y - cy];
            isMoving ||= Math.hypot(cx, cy) > Number.EPSILON * Math.hypot(x, y);
        }
        if (!isMoving) break;
    }
    return roots;
}

// --- Verfeinern ----------------------------------------------------------------------------------

/** p(z) für z = (x + yi)·2^−bits, als Vielfaches von 2^−(bits·Grad) */
function evaluateScaled(polynomial: Polynomial, [x, y]: Point, bits: number): Point {
    let [p, q] = [0n, 0n];
    let shift = 0n;
    for (const coefficient of polynomial.toReversed()) {
        [p, q] = [p * x - q * y + (coefficient << shift), p * y + q * x];
        shift += BigInt(bits);
    }
    return [p, q];
}

/** Mindestens n·|a/b|, und 0 nur für a = 0; `null` für b = 0 */
function boundQuotient(n: number, a: Point, b: Point): bigint | null {
    const above = square(a[0]) + square(a[1]);
    const below = square(b[0]) + square(b[1]);
    if (below === 0n) return null;
    return above === 0n ? 0n : BigInt(n) * (integerRoot(above / below) + 1n);
}

/**
 * Zähler und Nenner der Korrektur p(zᵢ)/(a·∏(zᵢ − zⱼ)) nach Weierstraß, als Vielfaches von 2^−bits.
 * Beide sind exakt.
 */
function correctionAt(
    polynomial: Polynomial,
    points: readonly Point[],
    index: number,
    bits: number,
): { readonly above: Point; readonly below: Point } {
    const [x, y] = points[index] ?? [0n, 0n];
    let [u, v] = [polynomial.at(-1) ?? 1n, 0n];
    for (const [other, [ox, oy]] of points.entries()) {
        if (other === index) continue;
        const [dx, dy] = [x - ox, y - oy];
        [u, v] = [u * dx - v * dy, u * dy + v * dx];
    }
    return { above: evaluateScaled(polynomial, [x, y], bits), below: [u, v] };
}

/** Größter Schritt je Runde; ein Ausreißer käme sonst nur langsam zurück. */
function limitStep(value: bigint, bits: number): bigint {
    const limit = 1n << BigInt(bits + 1);
    return value > limit ? limit : value < -limit ? -limit : value;
}

function converge(polynomial: Polynomial, start: readonly Point[], bits: number): Point[] {
    const points = [...start];
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
        spend(Math.ceil((points.length ** 2 * bits) / START_BITS));
        let largest = 0n;
        for (const [index, [x, y]] of points.entries()) {
            const { above, below } = correctionAt(polynomial, points, index, bits);
            const [p, q] = above;
            const [u, v] = below;
            const norm = square(u) + square(v);
            // Zwei gleiche Näherungen brauchen nur einen Anstoß, um sich zu trennen.
            const nudge = BigInt(index + 1) << BigInt(bits >> 1);
            const [dx, dy] =
                norm === 0n
                    ? [nudge, nudge]
                    : [
                          limitStep((p * u + q * v) / norm, bits),
                          limitStep((q * u - p * v) / norm, bits),
                      ];
            // Lägen zwei Näherungen spiegelbildlich zu zwei reellen Nullstellen, blieben sie es für
            // immer. Ein leicht gedrehter Schritt löst das auf.
            points[index] =
                round % TURN_INTERVAL === TURN_INTERVAL - 1
                    ? [x - dx + dy / 4n, y - dy - dx / 4n]
                    : [x - dx, y - dy];
            for (const part of [dx, dy]) if (absolute(part) > largest) largest = absolute(part);
        }
        if (largest <= SETTLED_STEP) break;
    }
    return points;
}

/**
 * Kreisscheiben um die Näherungen mit dem n-fachen Betrag der Korrektur als Radius. Zusammen
 * enthalten sie alle Nullstellen, und eine, die keine andere berührt, genau eine (Smith 1970).
 */
function discsAround(polynomial: Polynomial, points: readonly Point[], bits: number): Disc[] {
    return points.map(([re, im], index) => {
        const { above, below } = correctionAt(polynomial, points, index, bits);
        // Zwei gleiche Näherungen berühren sich auch ohne Radius.
        return { re, im, radius: boundQuotient(points.length, above, below) ?? 0n };
    });
}

const touches = (a: Disc, b: Disc): boolean =>
    square(a.re - b.re) + square(a.im - b.im) <= square(a.radius + b.radius);

/** Scheiben, die sich unmittelbar oder über andere berühren */
function groupTouching(discs: readonly Disc[]): Disc[][] {
    let groups: Disc[][] = [];
    for (const disc of discs) {
        const isNear = (group: readonly Disc[]): boolean =>
            group.some((other) => touches(disc, other));
        groups = [
            ...groups.filter((group) => !isNear(group)),
            [disc, ...groups.filter(isNear).flat()],
        ];
    }
    return groups;
}

/**
 * Entwickelt das Polynom um einen Punkt. Die Glieder bis zum Grad `count` haben als Nullstellen die
 * `count` nächsten, gemessen vom Punkt aus in Einheiten von 2^−bits.
 */
function expandAround(polynomial: Polynomial, [x, y]: Point, bits: number, count: number): Point[] {
    const degree = polynomial.length - 1;
    let rest = polynomial.map((value, index): Point => [
        value << BigInt(bits * (degree - index)),
        0n,
    ]);
    return Array.from({ length: count + 1 }, () => {
        let [p, q]: Point = [0n, 0n];
        const quotient: Point[] = [];
        for (const [re, im] of rest.toReversed()) {
            [p, q] = [p * x - q * y + re, p * y + q * x + im];
            quotient.unshift([p, q]);
        }
        rest = quotient.slice(1);
        return [p, q];
    });
}

/**
 * Setzt die Näherungen einer Gruppe dicht beieinander liegender Nullstellen neu. Aus der Entfernung
 * sieht sie aus wie eine mehrfache, und jede Runde käme ihr nur um einen festen Faktor näher. Um
 * ihren Schwerpunkt entwickelt und vergrößert sind es wieder getrennte.
 */
function separate(polynomial: Polynomial, group: readonly Disc[], bits: number): Point[] {
    const count = BigInt(group.length);
    let center: Point = [
        group.reduce((sum, { re }) => sum + re, 0n) / count,
        group.reduce((sum, { im }) => sum + im, 0n) / count,
    ];
    let local = expandAround(polynomial, center, bits, group.length);
    // Neben dem Schwerpunkt lägen die Nullstellen von dort aus gesehen wieder dicht beieinander.
    for (let round = 0; round < MAX_CENTERINGS; round += 1) {
        const [[p, q] = [0n, 0n], [u, v] = [1n, 0n]] = local.slice(-2);
        const norm = count * (square(u) + square(v));
        const [dx, dy] = [(p * u + q * v) / norm, (q * u - p * v) / norm];
        if (dx === 0n && dy === 0n) break;
        center = [center[0] - dx, center[1] - dy];
        local = expandAround(polynomial, center, bits, group.length);
    }
    const scale = boundOf(local.map(largerPart));
    const parts = [0, 1].map((part) =>
        rescale(
            local.map((value) => value[part] ?? 0n),
            scale,
        ),
    );
    const [real = [], imaginary = []] = Number.isFinite(scale) ? parts : [];
    const offsets = approximate(real.map((re, index) => [re, imaginary[index] ?? 0n]));
    return group.map((_, index) => {
        const [dx, dy] = offsets[index] ?? [0, 0];
        return [center[0] + toFixed(dx, scale), center[1] + toFixed(dy, scale)];
    });
}

/** Gleitkommazahl mal 2^exponent als ganze Zahl */
function toFixed(value: number, exponent: number): bigint {
    if (value === 0) return 0n;
    const digits = BigInt(Math.round(value * 2 ** 52));
    return exponent >= 52 ? digits << BigInt(exponent - 52) : digits >> BigInt(52 - exponent);
}

/**
 * Entscheidet für jede Scheibe, ob ihre Nullstelle auf einer Achse liegt. Mit ζ ist auch die
 * Konjugierte Nullstelle, bei geraden Polynomen außerdem −ζ. Berührt die gespiegelte Scheibe keine
 * andere, ist das Spiegelbild also dieselbe Nullstelle. `null`, solange etwas offen ist.
 */
function settle(
    discs: readonly Disc[],
    isEven: boolean,
    isAccurate: (part: bigint, radius: bigint) => boolean,
): Disc[] | null {
    const widen = (disc: Disc): Disc => ({
        ...disc,
        radius: CLEARANCE * BigInt(discs.length) * disc.radius,
    });
    const isAlone = (disc: Disc, index: number): boolean =>
        discs.every((other, position) => position === index || !touches(widen(disc), widen(other)));
    const settled: Disc[] = [];
    for (const [index, disc] of discs.entries()) {
        const { re, im, radius } = disc;
        const isReal = absolute(im) <= radius;
        const isImaginary = isEven && absolute(re) <= radius;
        const isOpen =
            !isAlone(disc, index) ||
            (isReal && isImaginary) ||
            (isReal && !isAlone({ ...disc, im: -im }, index)) ||
            (isImaginary && !isAlone({ ...disc, re: -re }, index));
        if (isOpen) return null;
        // Was nicht beweisbar null ist, braucht geltende Bits, auch wenn die Näherung 0 lautet.
        const parts = [...(isImaginary ? [] : [re]), ...(isReal ? [] : [im])];
        if (!parts.every((part) => isAccurate(part, radius))) return null;
        settled.push({ re: isImaginary ? 0n : re, im: isReal ? 0n : im, radius });
    }
    return settled;
}

/**
 * Alle Nullstellen, jede für sich eingeschlossen. Das Polynom darf weder mehrfache Nullstellen noch
 * die Nullstelle 0 haben; rein imaginäre sind nur bei geraden Polynomen erlaubt, denn sonst ließe
 * sich ihr Realteil nie von null unterscheiden.
 */
export function isolateRoots(polynomial: Polynomial, accuracy: Accuracy): IsolatedRoot[] {
    const scale = magnitudeOf(polynomial);
    const scaled = rescale(polynomial, scale);
    const isEven = polynomial.every((value, index) => index % 2 === 0 || value === 0n);
    let bits = START_BITS;
    let points = approximate(scaled.map((value) => [value, 0n])).map(([x, y]): Point => [
        toFixed(x, bits),
        toFixed(y, bits),
    ]);
    for (;;) {
        const exponent = scale - bits;
        const isAccurate = (part: bigint, radius: bigint): boolean =>
            radius === 0n ||
            (bitLength(radius) + exponent <= -accuracy.absolute &&
                radius << BigInt(accuracy.relative) <= absolute(part));
        points = converge(scaled, points, bits);
        const discs = discsAround(scaled, points, bits);
        const settled = settle(discs, isEven, isAccurate);
        if (settled !== null) return settled.map((disc) => ({ ...disc, exponent }));
        if (bits > MAX_BITS) {
            throw new CalculatorError(
                'undecided',
                'Die Nullstellen liegen zu dicht beieinander, um sie sicher zu trennen.',
            );
        }
        const finer = discs.map(({ re, im, radius }): Disc => {
            const [x = 0n, y = 0n, r = 0n] = [re, im, radius].map((part) => part << BigInt(bits));
            return { re: x, im: y, radius: r };
        });
        bits *= 2;
        points = groupTouching(finer).flatMap((group): Point[] =>
            group.length === 1
                ? group.map(({ re, im }) => [re, im])
                : separate(scaled, group, bits),
        );
    }
}

// --- Zuordnen und Einsetzen ----------------------------------------------------------------------

const derive = (polynomial: Polynomial): bigint[] =>
    polynomial.slice(1).map((value, index) => value * BigInt(index + 1));

/** Dieselbe Scheibe als Vielfache von 2^−bits, auch bei positivem Exponenten */
function align({ re, im, radius, exponent }: IsolatedRoot): Disc & { readonly bits: number } {
    const shift = BigInt(Math.max(0, exponent));
    return {
        re: re << shift,
        im: im << shift,
        radius: radius << shift,
        bits: Math.max(0, -exponent),
    };
}

/**
 * Beweist, dass die ausgewählten Nullstellen zu `divisor` gehören, einem Teiler des Polynoms, dessen
 * Nullstellen `isolated` einschließt. Vom Grad m hat er höchstens m·|d(z)/d′(z)| neben z eine
 * Nullstelle (Laguerre). Berührt dieser Kreis keine fremde Scheibe, ist es die eingeschlossene.
 * Dafür liegen die Scheiben weit genug auseinander: Bei der richtigen Auswahl gelingt der Beweis
 * immer.
 */
export function areRootsOf(
    divisor: Polynomial,
    selected: readonly IsolatedRoot[],
    isolated: readonly IsolatedRoot[],
): boolean {
    const slope = derive(divisor);
    return selected.every((root) => {
        const { re, im, bits } = align(root);
        const radius = boundQuotient(
            slope.length,
            evaluateScaled(divisor, [re, im], bits),
            evaluateScaled(slope, [re, im], bits),
        );
        if (radius === null) return false;
        return isolated.every(
            (other) => other === root || !touches({ re, im, radius }, align(other)),
        );
    });
}

/** Reelle Nullstelle mit Radius als Vielfache von 2^−bits */
interface RealRoot {
    readonly value: bigint;
    readonly radius: bigint;
    readonly bits: number;
}

/** Summe der Glieder cⱼ·xʲ für x = value·2^−bits, als Vielfaches von 2^−(bits·Grad) */
function sumPowers(coefficients: Polynomial, value: bigint, bits: number): bigint {
    let sum = 0n;
    let shift = 0n;
    for (const coefficient of coefficients.toReversed()) {
        sum = sum * value + (coefficient << shift);
        shift += BigInt(bits);
    }
    return sum;
}

/**
 * Newton-Schritte mit `extra` weiteren Bits. Im Abstand des n-fachen letzten Schritts liegt immer
 * eine Nullstelle (Laguerre), und hier ist nur die eingeschlossene in der Nähe.
 */
function refineReal(polynomial: Polynomial, root: RealRoot, extra: number): RealRoot {
    const bits = root.bits + extra;
    const slope = derive(polynomial);
    let value = root.value << BigInt(extra);
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
        spend(Math.ceil((polynomial.length * bits) / START_BITS));
        const step = sumPowers(polynomial, value, bits) / sumPowers(slope, value, bits);
        value -= step;
        if (absolute(step) <= 1n) break;
    }
    return { value, radius: 4n * BigInt(polynomial.length), bits };
}

/**
 * Werte ganzzahliger Polynome an einer reellen Nullstelle von `polynomial`, alle mit demselben
 * positiven Faktor erweitert und auf volle Gleitkommagenauigkeit bestimmt. Nur das Nullpolynom darf
 * dort null sein; das gilt, wenn `polynomial` unzerlegbar und von höherem Grad ist.
 */
export function evaluateAtRoot(
    polynomial: Polynomial,
    root: IsolatedRoot,
    candidates: readonly Polynomial[],
): bigint[] {
    const { re, radius: distance, bits: precision } = align(root);
    const start: RealRoot = { value: re, radius: distance, bits: precision };
    for (let extra = 0; ; extra = Math.max(START_BITS, 2 * extra)) {
        const { value, radius, bits } = extra === 0 ? start : refineReal(polynomial, start, extra);
        const values = candidates.map((candidate) => sumPowers(candidate, value, bits));
        const isCertain = candidates.every((candidate, index) => {
            const steepest = derive(candidate).map(absolute);
            const error = radius * sumPowers(steepest, absolute(value) + radius, bits);
            return error << BigInt(DOUBLE_BITS) <= absolute(values[index] ?? 0n);
        });
        if (isCertain) return values;
    }
}
