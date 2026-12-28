import { degreeOf, isHolomorphic, type Family } from './kinds.ts';
import { nearMainBody, type NearMainBody } from './main-body.ts';
import type { Orbit, Reference } from './reference.ts';
import { findTrap, isRepelling } from './trap.ts';

/**
 * Bilineare Näherungen: Solange die Abweichung δ von der Referenz klein ist, gilt für viele
 * Schritte auf einmal δ ↦ A·δ + B·δc. Stufe k fasst 2^k Schritte zusammen.
 */
export interface Shortcuts {
    /** Je Eintrag A, B (komplex) und das Quadrat des Radius, in dem die Näherung gilt */
    readonly entries: Float64Array;
    /** Erster Eintrag jeder Stufe, beginnend mit Stufe 1 */
    readonly offsets: Int32Array;
    /** Für größere |δ|² gibt es nirgends eine Näherung. */
    readonly largest: number;
}

/** Zahlen je Eintrag */
export const STRIDE = 5;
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

/** Eine Bahn der Referenz mit allem, was für das ganze Bild gleich ist */
export interface Track extends Shortcuts {
    readonly orbit: Orbit;
    /** Quadrat des Fangradius um den letzten Punkt; 0, wenn der Zyklus nicht nachweislich anzieht */
    readonly trap: number;
    /** Der Zyklus stößt nachweislich ab. Tut er es nicht und fehlt der Fangradius, ist er neutral. */
    readonly isRepelling: boolean;
    /** Um so viel darf |z|² am Ende der Bahn größer sein als |δ|², damit sie neu beginnen darf. */
    readonly slack: number;
}

export interface PerturbationPlan {
    readonly reference: Reference;
    readonly main: Track;
    readonly critical: Track;
    /** Nur in der Parameterebene von z² + c und nur in der Nähe von Kardioide und Kreis */
    readonly body: NearMainBody | null;
    /** Ein kleineres δ braucht am Anfang einen eigenen Exponenten; 0 in der Parameterebene. */
    readonly finest: number;
}

/** |δ|^d muss mit Reserve darstellbar bleiben, denn am kritischen Punkt zählt nur diese Potenz. */
const FINEST_POWER = -960;

/** Bei einer Abweichung, die um 2^−20 kleiner ist als z, bleiben ihr nach dem Neubeginn 32 Bit. */
const MAX_LOSS_SQUARED = 2 ** 40;

function createTrack(family: Family, orbit: Orbit, reach: number, isNucleus: boolean): Track {
    const { points, cycle, isEscaped, isStopped } = orbit;
    const isCutOff = !isEscaped && !isStopped && !isNucleus;
    const track = {
        ...createShortcuts(family, orbit, reach),
        orbit,
        trap: 0,
        isRepelling: false,
        slack: isCutOff ? MAX_LOSS_SQUARED : Infinity,
    };
    if (cycle === null) return track;
    const turn = { points, ...cycle };
    const trap = findTrap(family, turn, reach);
    if (trap === null) return { ...track, isRepelling: isRepelling(family, turn) };
    // Die Bahn endet in der Fangscheibe des ersten Umlaufs; mehr Runden kosten dann nur Zeit.
    const { radius, at, period } = trap;
    return {
        ...track,
        orbit: { ...orbit, last: at + period, cycle: { start: cycle.start, period } },
        trap: radius * radius,
    };
}

/** `reach` ist der größte Abstand eines Bildpunkts von der Referenz. */
export function createPlan(reference: Reference, reach: number): PerturbationPlan {
    const { family, plane, point, period } = reference;
    const isParameter = plane === 'parameter';
    const offset = isParameter ? reach : 0;
    const main = createTrack(family, reference.main, offset, period !== null);
    const critical =
        reference.critical === reference.main
            ? main
            : createTrack(family, reference.critical, offset, false);
    const hasBody = isParameter && family === 'quadratic';
    return {
        reference,
        main,
        critical,
        body: hasBody ? nearMainBody(point, reach) : null,
        finest: isParameter ? 0 : 2 ** (FINEST_POWER / degreeOf(family)),
    };
}
