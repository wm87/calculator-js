import { ESCAPE_RADIUS_SQUARED, OPEN, smoothEscape } from './codes.ts';
import { degreeOf, isHolomorphic, type Family } from './kinds.ts';
import type { Orbit, Reference } from './reference.ts';

/**
 * Bilineare Näherungen: Solange die Abweichung δ von der Referenz klein ist, gilt für viele
 * Schritte auf einmal δ ↦ A·δ + B·δc. Stufe k fasst 2^k Schritte zusammen.
 */
interface Shortcuts {
    /** Je Eintrag A, B (komplex) und das Quadrat des Radius, in dem die Näherung gilt */
    readonly entries: Float64Array;
    /** Erster Eintrag jeder Stufe, beginnend mit Stufe 1 */
    readonly offsets: Int32Array;
    /** Für größere |δ|² gibt es nirgends eine Näherung. */
    readonly largest: number;
}

const STRIDE = 5;
/** Vernachlässigter Anteil je Schritt; weit unter dem, was ein Bildpunkt ausmacht */
const TOLERANCE = 2 ** -32;
const NO_SHORTCUTS: Shortcuts = {
    entries: new Float64Array(0),
    offsets: new Int32Array(0),
    largest: 0,
};

function createShortcuts(family: Family, { points, last }: Orbit, reach: number): Shortcuts {
    // Eintrag i der Stufe 0 führt von z_(i+1) nach z_(i+2); bei z₀ = 0 gibt es keine Näherung.
    const count = last - 1;
    if (!isHolomorphic(family) || count < 2) return NO_SHORTCUTS;
    const degree = degreeOf(family);
    let level = new Float64Array(STRIDE * count);
    for (let index = 0; index < count; index += 1) {
        const [x = 0, y = 0] = [points[2 * index + 2], points[2 * index + 3]];
        let [re, im] = [x, y];
        if (degree > 2) [re, im] = [x * x - y * y, 2 * x * y];
        if (degree > 3) [re, im] = [re * x - im * y, re * y + im * x];
        const at = STRIDE * index;
        level[at] = degree * re;
        level[at + 1] = degree * im;
        level[at + 2] = 1;
        level[at + 4] = TOLERANCE * Math.hypot(x, y);
    }
    const levels: Float64Array[] = [];
    for (let size = count >> 1; size > 0; size >>= 1) {
        const next = new Float64Array(STRIDE * size);
        for (let index = 0; index < size; index += 1) merge(level, 2 * index, next, index, reach);
        levels.push(next);
        level = next;
    }
    const offsets: number[] = [];
    let total = 0;
    for (const { length } of levels) {
        offsets.push(total);
        total += length;
    }
    const entries = new Float64Array(total);
    levels.forEach((part, index) => {
        entries.set(part, offsets[index]);
    });
    // Im Vergleich steht |δ|², also auch hier das Quadrat.
    let largest = 0;
    for (let at = STRIDE - 1; at < total; at += STRIDE) {
        const radius = (entries[at] ?? 0) ** 2;
        entries[at] = radius;
        if (radius > largest) largest = radius;
    }
    return { entries, offsets: Int32Array.from(offsets), largest };
}

/** Verkettet zwei aufeinanderfolgende Näherungen: erst (A₁, B₁), dann (A₂, B₂). */
function merge(
    from: Float64Array,
    index: number,
    to: Float64Array,
    target: number,
    reach: number,
): void {
    const [p, q, at] = [STRIDE * index, STRIDE * (index + 1), STRIDE * target];
    const [ax = 0, ay = 0, bx = 0, by = 0, r = 0] = from.subarray(p, p + STRIDE);
    const [cx = 0, cy = 0, dx = 0, dy = 0, s = 0] = from.subarray(q, q + STRIDE);
    to[at] = cx * ax - cy * ay;
    to[at + 1] = cx * ay + cy * ax;
    to[at + 2] = cx * bx - cy * by + dx;
    to[at + 3] = cx * by + cy * bx + dy;
    const size = Math.hypot(ax, ay);
    const rest = (s - Math.hypot(bx, by) * reach) / size;
    to[at + 4] = size === 0 ? 0 : Math.max(0, Math.min(r, rest));
}

export interface PerturbationPlan {
    readonly reference: Reference;
    readonly main: Shortcuts;
    readonly critical: Shortcuts;
}

/** `reach` ist der größte Abstand eines Bildpunkts von der Referenz. */
export function createPlan(reference: Reference, reach: number): PerturbationPlan {
    const { family, plane } = reference;
    const offset = plane === 'parameter' ? reach : 0;
    const main = createShortcuts(family, reference.main, offset);
    const critical =
        reference.critical === reference.main
            ? main
            : createShortcuts(family, reference.critical, offset);
    return { reference, main, critical };
}

/** Index, den keine Bahn erreicht; als ganze Zahl bleibt die Schleife bei schneller Rechnung. */
const NEVER = 2 ** 30;
/** Auf diesen Anteil muss eine Abweichung schrumpfen, damit sie sicher im Zyklus der Referenz endet. */
const CAPTURED_SQUARED = 1e-12;
/** Punkte eines Zyklus gelten bis auf diesen Anteil als gleich. */
const SAME_POINT_SQUARED = 1e-12;

/**
 * Bildpunkt im Abstand (offsetX, offsetY) von der Referenz. Kommt die Bahn dem kritischen Punkt
 * näher als der Referenz, beginnt die Referenz von vorn; so gehen keine Stellen verloren.
 */
export function escapeNear(
    { reference, main, critical }: PerturbationPlan,
    offsetX: number,
    offsetY: number,
    limit: number,
): number {
    const { family, plane } = reference;
    const isParameter = plane === 'parameter';
    const cx = isParameter ? offsetX : 0;
    const cy = isParameter ? offsetY : 0;
    const degree = degreeOf(family);
    // Die Schleife vergleicht Zahlen statt Text und kommt ohne Zwischenobjekte aus.
    const sign = degree > 2 ? 2 : family === 'quadratic' ? 1 : family === 'tricorn' ? -1 : 0;
    let orbit = reference.main;
    let points = orbit.points;
    let last = orbit.last;
    let captureFrom = orbit.cycle === null ? NEVER : orbit.cycle.start;
    let { entries, offsets, largest } = main;
    let levels = offsets.length;
    let dx = isParameter ? 0 : offsetX;
    let dy = isParameter ? 0 : offsetY;
    let index = 0;
    let iteration = 0;
    let storedX = NaN;
    let storedY = NaN;
    let storedAt = 0;
    let isCaught = false;
    // In der Parameterebene hat jeder Bildpunkt sein eigenes c; dort beweist das Schrumpfen nichts.
    const captured = isParameter ? -1 : CAPTURED_SQUARED * (offsetX ** 2 + offsetY ** 2);
    let rebases = 0;
    let storeAt = 1;

    for (;;) {
        let zx = points[2 * index] ?? 0;
        let zy = points[2 * index + 1] ?? 0;
        const wx = zx + dx;
        const wy = zy + dy;
        const radius = wx * wx + wy * wy;
        if (radius > ESCAPE_RADIUS_SQUARED) return smoothEscape(iteration, radius, degree);
        if (isCaught) {
            const distance = (wx - storedX) ** 2 + (wy - storedY) ** 2;
            const isBack = distance <= SAME_POINT_SQUARED * (storedX ** 2 + storedY ** 2);
            if (isBack && iteration > storedAt) return storedAt - iteration;
        } else if (iteration >= limit) return OPEN;
        let size = dx * dx + dy * dy;
        if (index >= captureFrom && size <= captured && orbit.cycle !== null) {
            return -orbit.cycle.period;
        }
        if (index === last && radius >= size && orbit.cycle !== null) {
            // Im Zyklus der Referenz geht es eine Runde früher mit demselben δ weiter.
            index -= orbit.cycle.period;
        }
        if (index > 0 && (radius < size || index === last)) {
            dx = wx;
            dy = wy;
            size = radius;
            index = 0;
            zx = 0;
            zy = 0;
            if (orbit !== reference.critical) {
                orbit = reference.critical;
                ({ points, last } = orbit);
                captureFrom = orbit.cycle === null ? NEVER : orbit.cycle.start;
                ({ entries, offsets, largest } = critical);
                levels = isCaught ? 0 : offsets.length;
            }
            if (!isCaught && dx === storedX && dy === storedY) {
                // Derselbe Zustand noch einmal: Die Bahn läuft für immer im Kreis. Noch eine Runde
                // ohne Abkürzungen zeigt, ob die Periode in Wahrheit kleiner ist.
                isCaught = true;
                storedAt = iteration;
                levels = 0;
            }
            rebases += 1;
            if (rebases === storeAt && !isCaught) {
                storeAt *= 2;
                storedX = dx;
                storedY = dy;
                storedAt = iteration;
            }
        }
        if (size < largest && index > 0 && levels > 0) {
            // Größte Stufe suchen, die an dieser Stelle beginnt und für δ noch gilt.
            let slot = index - 1;
            let level = 0;
            let found = -1;
            while (level < levels && (slot & 1) === 0 && index + (2 << level) <= last) {
                slot >>= 1;
                const at = (offsets[level] ?? 0) + STRIDE * slot;
                if (!(size < (entries[at + 4] ?? 0))) break;
                found = at;
                level += 1;
            }
            if (found >= 0) {
                const ax = entries[found] ?? 0;
                const ay = entries[found + 1] ?? 0;
                const bx = entries[found + 2] ?? 0;
                const by = entries[found + 3] ?? 0;
                const nextX = ax * dx - ay * dy + bx * cx - by * cy;
                dy = ax * dy + ay * dx + bx * cy + by * cx;
                dx = nextX;
                iteration += 1 << level;
                index += 1 << level;
                continue;
            }
        }
        // Ein Schritt: f(z + δ) − f(z), so umgeformt, dass sich große Zahlen nicht aufheben.
        let nextX: number;
        let nextY: number;
        if (degree === 2) {
            const sx = 2 * zx + dx;
            const sy = 2 * zy + dy;
            nextX = sx * dx - sy * dy;
            nextY =
                sign === 0
                    ? -2 * differenceOfAbsolutes(zx * zy, zx * dy + zy * dx + dx * dy)
                    : sign * (sx * dy + sy * dx);
        } else {
            const vx = zx + dx;
            const vy = zy + dy;
            let fx: number;
            let fy: number;
            if (degree === 3) {
                // δ·(3z(z + δ) + δ²)
                fx = 3 * (zx * vx - zy * vy) + dx * dx - dy * dy;
                fy = 3 * (zx * vy + zy * vx) + 2 * dx * dy;
            } else {
                // δ·(2z + δ)·((z + δ)² + z²)
                const sx = vx + zx;
                const sy = vy + zy;
                const qx = vx * vx - vy * vy + zx * zx - zy * zy;
                const qy = 2 * (vx * vy + zx * zy);
                fx = sx * qx - sy * qy;
                fy = sx * qy + sy * qx;
            }
            nextX = fx * dx - fy * dy;
            nextY = fx * dy + fy * dx;
        }
        dx = nextX + cx;
        dy = nextY + cy;
        index += 1;
        iteration += 1;
        if (sign !== 1 || isCaught) continue;

        const from = index;
        drift[0] = dx;
        drift[1] = dy;
        const end = Math.min(last, index + limit - iteration, captureFrom);
        if (levels > 0) index = leap(points, entries, offsets, index, end, cx, cy, largest);
        index = glide(points, index, end, cx, cy, largest);
        dx = drift[0];
        dy = drift[1];
        iteration += index - from;
    }
}

/** Abweichung δ vor und nach `glide`; ein festes Feld statt eines neuen Objekts je Aufruf */
const drift = new Float64Array(2);

/** Schritte von z² + c, solange δ klein genug ist, um viele davon zusammenzufassen */
function leap(
    points: Float64Array,
    entries: Float64Array,
    offsets: Int32Array,
    start: number,
    end: number,
    cx: number,
    cy: number,
    largest: number,
): number {
    const levels = offsets.length;
    let dx = drift[0] ?? 0;
    let dy = drift[1] ?? 0;
    let index = start;
    while (index < end) {
        const x = points[2 * index] ?? 0;
        const y = points[2 * index + 1] ?? 0;
        const wx = x + dx;
        const wy = y + dy;
        const distance = dx * dx + dy * dy;
        if (distance >= largest || wx * wx + wy * wy < distance) break;
        let slot = index - 1;
        let level = 0;
        let found = -1;
        while (level < levels && (slot & 1) === 0 && index + (2 << level) <= end) {
            slot >>= 1;
            const at = (offsets[level] ?? 0) + STRIDE * slot;
            if (!(distance < (entries[at + 4] ?? 0))) break;
            found = at;
            level += 1;
        }
        let ax = x + wx;
        let ay = y + wy;
        let shiftX = cx;
        let shiftY = cy;
        if (found >= 0) {
            ax = entries[found] ?? 0;
            ay = entries[found + 1] ?? 0;
            const bx = entries[found + 2] ?? 0;
            const by = entries[found + 3] ?? 0;
            shiftX = bx * cx - by * cy;
            shiftY = bx * cy + by * cx;
        }
        const next = ax * dx - ay * dy + shiftX;
        dy = ax * dy + ay * dx + shiftY;
        dx = next;
        index += 1 << level;
    }
    drift[0] = dx;
    drift[1] = dy;
    return index;
}

/**
 * Schritte von z² + c, solange nichts Besonderes geschieht. Fast die ganze Rechenzeit steckt in
 * dieser kurzen Schleife. Liefert den Index, an dem sie endet.
 */
function glide(
    points: Float64Array,
    start: number,
    end: number,
    cx: number,
    cy: number,
    largest: number,
): number {
    let dx = drift[0] ?? 0;
    let dy = drift[1] ?? 0;
    let index = start;
    while (index < end) {
        const x = points[2 * index] ?? 0;
        const y = points[2 * index + 1] ?? 0;
        const wx = x + dx;
        const wy = y + dy;
        const distance = dx * dx + dy * dy;
        const radius = wx * wx + wy * wy;
        if (radius < distance || radius > ESCAPE_RADIUS_SQUARED || distance < largest) break;
        const sx = x + wx;
        const sy = y + wy;
        const next = sx * dx - sy * dy + cx;
        dy = sx * dy + sy * dx + cy;
        dx = next;
        index += 1;
    }
    drift[0] = dx;
    drift[1] = dy;
    return index;
}

/** |a + b| − |a| ohne Auslöschung */
function differenceOfAbsolutes(a: number, b: number): number {
    if (a >= 0) return a + b >= 0 ? b : -b - 2 * a;
    return a + b > 0 ? b + 2 * a : -b;
}
