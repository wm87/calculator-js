import { ESCAPE_RADIUS_SQUARED } from './codes.ts';
import { closeExactly, isOnMainBoundary } from './exact-orbit.ts';
import { FRACTION_BITS, scaleByPowerOfTwo, toDouble, toFixed } from './fixed.ts';
import { degreeOf, isHolomorphic, type Family } from './kinds.ts';
import { growthOf, power } from './powers.ts';
import {
    bitsFor,
    computeOrbit,
    createRounder,
    createStep,
    lower,
    sizeAt,
    type FixedPoint,
    type Orbit,
    type Watch,
} from './reference.ts';
import { findTrap, type Turn } from './trap.ts';

export type Outcome =
    /** Bei `provenAt` ist |z| trotz aller Rundungsfehler größer als 2 und |c|. */
    | { readonly type: 'escapes'; readonly provenAt: number }
    /** Die Bahn läuft auf einen anziehenden Zyklus zu. */
    | { readonly type: 'attracted'; readonly cycle: Float64Array }
    /** Nach `preperiod` Schritten liegt die Bahn genau auf einem Zyklus. */
    | { readonly type: 'closed'; readonly preperiod: number; readonly cycle: Float64Array }
    /** So viele Schritte weit ist die Bahn verlässlich bekannt; beschränkt kann sie trotzdem sein. */
    | { readonly type: 'open'; readonly steps: number; readonly isBounded: boolean };

/** Was über eine Bahn bewiesen ist */
export interface Verdict {
    readonly orbit: Orbit;
    /** Nachkommabits, mit denen gerechnet wurde */
    readonly bits: number;
    readonly outcome: Outcome;
}

const sizeOf = ({ re, im }: FixedPoint): number => Math.hypot(toDouble(re), toDouble(im));

/**
 * Bis hierhin wird eine entkommende Bahn verfolgt. Dann ist |z| größer als |c|, und c verschiebt die
 * Greensche Funktion kaum noch: |c|/|z|² ist höchstens 2^−14. Für |c| ≤ 4 ist es der Fluchtradius der
 * Bilder.
 */
const farRadius = (c: FixedPoint): number => 64 * Math.max(4, sizeOf(c));

const isOrigin = ({ re, im }: FixedPoint): boolean => re === 0n && im === 0n;

/**
 * Untersucht die Bahn von `start`. Wird der Fehler zu groß für einen Schluss, beginnt sie mit
 * doppelt so vielen Bits neu; erst bei voller Tiefe bleibt die Frage offen.
 */
export function examine(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
    pixel: number,
    limit: number,
): Verdict {
    const bits = bitsFor(pixel);
    const closed = examineExactly(family, start, c);
    if (closed !== null) return { ...closed, bits };
    const escapeSquared = farRadius(c) ** 2;
    for (let depth = bits; ; depth = Math.min(FRACTION_BITS, 2 * depth)) {
        const { errors, watch } = trackErrors(family, start, c, depth);
        const orbit = computeOrbit(family, start, c, limit, depth, watch, escapeSquared);
        const candidate = { family, start, c, bits: depth, orbit, errors };
        const outcome = orbit.isEscaped ? proveEscape(candidate) : proveAttraction(candidate);
        if (outcome !== null) return { orbit, bits: depth, outcome };
        // Bis zur Grenze verlässlich verfolgt oder nicht mehr genauer möglich: Dann bleibt es offen.
        if (orbit.last === limit || depth === FRACTION_BITS) {
            const steps = orbit.cycle?.start ?? orbit.last - Number(orbit.isStopped);
            const isBounded = family === 'quadratic' && isOrigin(start) && isOnMainBoundary(c);
            return { orbit, bits: depth, outcome: { type: 'open', steps, isBounded } };
        }
    }
}

/** So lang wird eine geschlossene Bahn mindestens aufgeschrieben, damit sie sich zeichnen lässt. */
const SHOWN_STEPS = 64;

function examineExactly(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
): Omit<Verdict, 'bits'> | null {
    const closed = closeExactly(family, start, c);
    if (closed === null) return null;
    const { points, preperiod, period } = closed;
    const last = Math.max(SHOWN_STEPS, preperiod + 2 * period);
    const all = Float64Array.from({ length: 2 * last + 2 }, (_, at) => {
        const first = 2 * preperiod;
        return points[at < first ? at : first + ((at - first) % (2 * period))] ?? 0;
    });
    const orbit: Orbit = {
        points: all,
        last,
        isEscaped: false,
        isStopped: false,
        cycle: { start: preperiod, period },
    };
    const cycle = all.slice(2 * preperiod, 2 * (preperiod + period));
    return { orbit, outcome: { type: 'closed', preperiod, cycle } };
}

// --- Fehlerschranke ---

/** Gröber als 2^−16 bekannt sagt ein Bahnpunkt nichts mehr aus. */
const COARSEST_BITS = 16;
/** Eine Festkommazahl, deren letzte Bits alle 0 sind, ist genau gemeint und nicht gerundet. */
const LAST_BITS = 64;

/** Fehler beim Kürzen auf `bits` Nachkommabits, in Einheiten der letzten Stelle */
function cutOf({ re, im }: FixedPoint, bits: number): number {
    const mask = (1n << BigInt(Math.max(LAST_BITS, FRACTION_BITS - bits))) - 1n;
    return ((re | im) & mask) === 0n ? 0 : 2;
}

/**
 * Verfolgt, wie weit die gerechnete Bahn höchstens neben der wahren liegt, in Einheiten der letzten
 * Stelle. Wird der Fehler zu groß, endet sie.
 */
function trackErrors(
    family: Family,
    start: FixedPoint,
    c: FixedPoint,
    bits: number,
): { readonly errors: readonly number[]; readonly watch: Watch } {
    const degree = degreeOf(family);
    const shift = cutOf(c, bits);
    const largest = 2 ** (bits - COARSEST_BITS);
    let error = cutOf(start, bits);
    const errors: number[] = [];
    const watch: Watch = (x, y) => {
        errors.push(error);
        const isUseless = !(error < largest);
        const size = Math.hypot(x, y) * (1 + 2 ** -40);
        const rounding = 2 + 2 * (degree - 2) * size ** (degree - 2);
        const radius = scaleByPowerOfTwo(error, -bits);
        error = error * growthOf(size, radius, degree) + rounding + shift;
        return isUseless;
    };
    return { errors, watch };
}

/** Bahn mit allem, woraus sich etwas über sie beweisen lässt */
interface Candidate {
    readonly family: Family;
    readonly start: FixedPoint;
    readonly c: FixedPoint;
    readonly bits: number;
    readonly orbit: Orbit;
    readonly errors: readonly number[];
}

/** Fehler des Bahnpunkts `index` als Abstand in der Ebene */
const errorAt = ({ errors, bits }: Candidate, index: number): number =>
    scaleByPowerOfTwo(errors[index] ?? Infinity, -bits);

function proveEscape(candidate: Candidate): Outcome | null {
    const { c, orbit } = candidate;
    const { points, last } = orbit;
    // Auch Potential und Abstand folgen aus dem letzten Punkt; er muss also genau genug sein.
    if (!(errorAt(candidate, last) < 2 ** -COARSEST_BITS)) return null;
    const bound = Math.max(2, sizeOf(c)) * (1 + 2 ** -40);
    for (let index = 0; index <= last; index += 1) {
        const size = Math.hypot(points[2 * index] ?? 0, points[2 * index + 1] ?? 0);
        if (size - errorAt(candidate, index) > bound) return { type: 'escapes', provenAt: index };
    }
    return null;
}

const attractedTo = ({ points, start }: Turn, period: number): Outcome => ({
    type: 'attracted',
    cycle: points.slice(2 * start, 2 * (start + period)),
});

/** So genau schließt sich ein gerechneter Umlauf; weit mehr als alle Rundungsfehler eines Schritts */
const closureOf = (bits: number): number => 2 ** (50 - bits);

function proveAttraction(candidate: Candidate): Outcome | null {
    const { family, bits, orbit } = candidate;
    const { points, cycle, isStopped } = orbit;
    if (isStopped) return null;
    if (cycle !== null) {
        const closure = closureOf(bits);
        const turn = { points, ...cycle };
        const trap = findTrap(family, turn, closure, closure);
        if (trap === null || !(errorAt(candidate, trap.at) < trap.radius)) return null;
        return attractedTo(turn, trap.period);
    }
    return findAttractor(candidate);
}

// --- Langsame Annäherung ---

const LONGEST_PERIOD = 2000;
const MAX_GUESSES = 12;
const MAX_NEWTON_STEPS = 12;

/** Stelle unter den letzten der Bahn, die 0 am nächsten liegt; dort zieht ein Zyklus am stärksten. */
function lowestIndex({ points, last }: Orbit): number {
    let lowest = last;
    for (let index = last; index > Math.max(last - LONGEST_PERIOD, last / 2); index -= 1) {
        if (sizeAt(points, index) < sizeAt(points, lowest)) lowest = index;
    }
    return lowest;
}

/** Nach so vielen Schritten rückwärts war die Bahn dem Punkt `from` näher als je zuvor. */
function returnsTo(points: Float64Array, from: number): number[] {
    const returns: number[] = [];
    const [x, y] = [points[2 * from] ?? 0, points[2 * from + 1] ?? 0];
    let minimum = Infinity;
    for (let steps = 1; steps <= Math.min(LONGEST_PERIOD, from); steps += 1) {
        const at = 2 * (from - steps);
        const distance = Math.hypot((points[at] ?? 0) - x, (points[at + 1] ?? 0) - y);
        if (distance >= minimum) continue;
        minimum = distance;
        returns.push(steps);
    }
    return returns.slice(0, MAX_GUESSES);
}

/**
 * Nahe |λ| = 1 nähert sich die Bahn ihrem Zyklus zu langsam, um darauf zu warten. Das
 * Newton-Verfahren findet ihn von einem späten Bahnpunkt aus direkt; ob er anzieht, zeigt die
 * Fangscheibe.
 */
function findAttractor(candidate: Candidate): Outcome | null {
    const { family, start, c, bits, orbit } = candidate;
    if (!isHolomorphic(family)) return null;
    const { points } = orbit;
    const from = lowestIndex(orbit);
    const [x, y] = [points[2 * from] ?? 0, points[2 * from + 1] ?? 0];
    const guess = { re: toFixed(x), im: toFixed(y) };
    for (const period of returnsTo(points, from)) {
        const found = findCycle(family, c, guess, period, bits);
        if (found === null) continue;
        const turn = { points: found.cycle, start: 0, period };
        const trap = findTrap(family, turn, closureOf(bits), found.gap);
        if (trap === null) continue;
        // Jeder anziehende Zyklus von z^d + c zieht den kritischen Punkt 0 an. Andere Bahnen müssen
        // seine Fangscheibe erst erreichen.
        const index = from - period + trap.at;
        const center = 2 * trap.at;
        const distance = Math.hypot(
            (points[2 * index] ?? 0) - (found.cycle[center] ?? 0),
            (points[2 * index + 1] ?? 0) - (found.cycle[center + 1] ?? 0),
        );
        const isCaught = distance + errorAt(candidate, index) < trap.radius;
        return isOrigin(start) || isCaught ? attractedTo(turn, trap.period) : null;
    }
    return null;
}

/**
 * Löst f^period(z) = z. Liefert den ganzen Umlauf einschließlich seines Endpunkts und den Rest, um
 * den er seinen Anfang noch verfehlt.
 */
function findCycle(
    family: Family,
    c: FixedPoint,
    guess: FixedPoint,
    period: number,
    bits: number,
): { readonly cycle: Float64Array; readonly gap: number } | null {
    const degree = degreeOf(family);
    const round = createRounder(bits);
    const step = createStep(family, lower(c.re, bits), lower(c.im, bits), bits);
    const raise = BigInt(FRACTION_BITS - bits);
    let [startX, startY] = [lower(guess.re, bits), lower(guess.im, bits)];
    let previous = Infinity;
    for (let attempt = 1; ; attempt += 1) {
        const cycle = new Float64Array(2 * period + 2);
        let [x, y] = [startX, startY];
        let [dx, dy] = [1, 0];
        for (let index = 0; index <= period; index += 1) {
            const [re, im] = [round(x), round(y)];
            if (!(re * re + im * im <= ESCAPE_RADIUS_SQUARED)) return null;
            [cycle[2 * index], cycle[2 * index + 1]] = [re, im];
            if (index === period) break;
            const [px, py] = power(re, im, degree - 1);
            [dx, dy] = [degree * (px * dx - py * dy), degree * (px * dy + py * dx)];
            [x, y] = step(x, y);
        }
        const [gapX, gapY] = [round(x - startX), round(y - startY)];
        const gap = Math.hypot(gapX, gapY);
        // Kleiner als die Rundungsfehler eines Umlaufs wird der Rest nicht mehr.
        if (gap < closureOf(bits) || gap >= previous || attempt === MAX_NEWTON_STEPS) {
            return { cycle, gap };
        }
        previous = gap;
        // z − (F(z) − z)/(F′(z) − 1)
        const size = (dx - 1) ** 2 + dy ** 2;
        if (!(size > 0 && size < Infinity)) return null;
        startX -= toFixed((gapX * (dx - 1) + gapY * dy) / size) >> raise;
        startY -= toFixed((gapY * (dx - 1) - gapX * dy) / size) >> raise;
    }
}
