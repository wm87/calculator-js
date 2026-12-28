import { approach } from './approach.ts';
import { ESCAPE_RADIUS_SQUARED, OPEN, smoothEscape } from './codes.ts';
import { degreeOf } from './kinds.ts';
import { periodNear } from './main-body.ts';
import { differenceOfAbsolutes } from './powers.ts';
import { STRIDE, type PerturbationPlan } from './track.ts';

export type { PerturbationPlan } from './track.ts';

/** Punkte eines Zyklus gelten bis auf diesen Anteil als gleich. */
const SAME_POINT_SQUARED = 1e-12;

/**
 * Bildpunkt im Abstand (offsetX, offsetY) von der Referenz. Kommt die Bahn dem kritischen Punkt
 * näher als der Referenz, beginnt die Referenz von vorn; so gehen keine Stellen verloren.
 */
export function escapeNear(
    plan: PerturbationPlan,
    offsetX: number,
    offsetY: number,
    limit: number,
): number {
    const { reference, critical, body, finest } = plan;
    const { family, plane } = reference;
    if (body !== null) {
        const period = periodNear(body, offsetX, offsetY);
        if (period > 0) return -period;
    }
    const isParameter = plane === 'parameter';
    const cx = isParameter ? offsetX : 0;
    const cy = isParameter ? offsetY : 0;
    const degree = degreeOf(family);
    // Die Schleife vergleicht Zahlen statt Text und kommt ohne Zwischenobjekte aus.
    const sign = degree > 2 ? 2 : family === 'quadratic' ? 1 : family === 'tricorn' ? -1 : 0;
    let track = plan.main;
    let dx = isParameter ? 0 : offsetX;
    let dy = isParameter ? 0 : offsetY;
    let index = 0;
    let iteration = 0;
    if (Math.abs(dx) < finest && Math.abs(dy) < finest && (dx !== 0 || dy !== 0)) {
        const arrival = approach(plan, dx, dy, limit);
        if (typeof arrival === 'number') return arrival;
        ({ track, dx, dy, index, iteration } = arrival);
    }
    let { points, last, cycle } = track.orbit;
    let { entries, offsets, largest, trap, isRepelling, slack } = track;
    let levels = offsets.length;
    // Zustand an einem früheren Rundenende im Zyklus der Referenz
    let turnX = NaN;
    let turnY = NaN;
    let turns = 0;
    let turnAt = 1;
    let storedX = NaN;
    let storedY = NaN;
    let storedAt = 0;
    let isCaught = false;
    let round = 0;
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
            const steps = iteration - storedAt;
            // Fast im Zentrum einer Komponente ist das Gemerkte selbst nur Rundungsfehler. Dann gilt
            // die Runde, nach der sich der Zustand genau wiederholt hat.
            if ((isBack && steps > 0) || steps >= round) return -steps;
        } else if (iteration >= limit) return OPEN;
        let size = dx * dx + dy * dy;
        if (index === last && cycle !== null && size < trap) return -cycle.period;
        if (index === last && radius >= size) {
            if (cycle !== null) {
                const isBack = dx === turnX && dy === turnY;
                if (!isBack) {
                    // Im Zyklus der Referenz geht es eine Runde früher mit demselben δ weiter.
                    index -= cycle.period;
                    turns += 1;
                    if (turns === turnAt) {
                        turnAt *= 2;
                        turnX = dx;
                        turnY = dy;
                    }
                } else if (isParameter || trap > 0 || (size === 0 && isRepelling)) {
                    return -cycle.period;
                } else if (!isRepelling || radius > size * slack) {
                    // Neben einem neutralen Zyklus geht die Bewegung nur im Rundungsfehler unter.
                    return OPEN;
                }
            } else if (radius > size * slack) return OPEN;
        }
        if (index > 0 && (radius < size || index === last)) {
            dx = wx;
            dy = wy;
            size = radius;
            index = 0;
            zx = 0;
            zy = 0;
            turnX = NaN;
            if (track !== critical) {
                track = critical;
                ({ points, last, cycle } = track.orbit);
                ({ entries, offsets, largest, trap, isRepelling, slack } = track);
                levels = isCaught ? 0 : offsets.length;
            }
            if (!isCaught && dx === storedX && dy === storedY) {
                // Derselbe Zustand noch einmal: Die Bahn läuft für immer im Kreis. Noch eine Runde
                // ohne Abkürzungen zeigt, ob die Periode in Wahrheit kleiner ist.
                isCaught = true;
                round = iteration - storedAt;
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
        const end = Math.min(last, index + limit - iteration);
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
