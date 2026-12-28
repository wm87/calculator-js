import { degreeOf, type Family } from './kinds.ts';
import { growthOf } from './powers.ts';
import { sizeAt } from './reference.ts';

/** 2^−1000; kleinere Radien lassen sich nicht mehr verlässlich vergleichen. */
const FINEST = 1000;
/** Deckt die Rundungsfehler eines Umlaufs mit ab. Näher an 1 gilt ein Zyklus nicht als anziehend. */
const MARGIN = 1 + 2 ** -29;

/** Umlauf eines Zyklus: Nach `period` Schritten ab `points[start]` ist er wieder am Anfang. */
export interface Turn {
    readonly points: Float64Array;
    readonly start: number;
    readonly period: number;
}

/**
 * Kreisscheibe um einen Punkt des Zyklus, die ein Umlauf in ihr Inneres abbildet und dabei
 * zusammenzieht. Nach dem Banachschen Fixpunktsatz läuft jeder Punkt darin für immer auf denselben
 * anziehenden Zyklus zu.
 */
export interface Trap {
    readonly radius: number;
    /** Index des Mittelpunkts */
    readonly at: number;
    /** Wahre Periode; die des Umlaufs kann ein Vielfaches davon sein. */
    readonly period: number;
}

/**
 * Sucht die Fangscheibe eines Zyklus. Sie gilt für jede Konstante im Abstand `reach` und auch, wenn
 * der Umlauf seinen Anfang um `gap` verfehlt. `null`, wenn der Zyklus nicht nachweislich anzieht.
 *
 * Ihr Mittelpunkt ist der Punkt, der 0 am nächsten liegt: Gemessen an der Scheibe sind dort auch
 * Gleitkommazahlen genau, selbst in winzigen Minibrots.
 */
export function findTrap(family: Family, turn: Turn, reach: number, gap = 0): Trap | null {
    const { points, start, period } = turn;
    let at = start;
    for (let index = start; index < start + period; index += 1) {
        if (sizeAt(points, index) < sizeAt(points, at)) at = index;
    }
    const radius = trapRadius(family, turn, at, reach, gap);
    return radius === 0 ? null : { radius, at, period: shortestPeriod(turn, at, radius) };
}

function trapRadius(
    family: Family,
    { points, start, period }: Turn,
    at: number,
    reach: number,
    gap: number,
): number {
    const degree = degreeOf(family);
    let image = 0;
    /** Größte Streckung eines Umlaufs in der Scheibe; danach steht in `image` ihr neuer Radius. */
    const stretch = (radius: number): number => {
        let slope = 1;
        image = radius;
        for (let step = 0; step < period; step += 1) {
            const index = at + step;
            const size = sizeAt(points, index < start + period ? index : index - period);
            slope *= degree * (size + image) ** (degree - 1);
            // |f(z + δ) − f(z)| ≤ (|z| + |δ|)^d − |z|^d, auch mit den Beträgen des Burning Ship
            image = image * growthOf(size, image, degree) + reach;
            if (image > 2) return Infinity;
        }
        return slope;
    };
    // Die Streckung wächst mit dem Radius: Gesucht ist die größte Zweierpotenz mit Streckung < 1.
    let [large, small] = [0, FINEST];
    if (stretch(2 ** -small) * MARGIN >= 1) return 0;
    while (small - large > 1) {
        const middle = (large + small) >> 1;
        if (stretch(2 ** -middle) * MARGIN < 1) small = middle;
        else large = middle;
    }
    stretch(2 ** -small);
    return image * MARGIN + gap < 2 ** -small ? 2 ** -small : 0;
}

/** Entfernt jeder Umlauf benachbarte Punkte nachweislich voneinander? */
export function isRepelling(family: Family, { points, start, period }: Turn): boolean {
    const degree = degreeOf(family);
    let stretch = 0;
    for (let index = start; index < start + period; index += 1) {
        stretch += Math.log2(degree) + (degree - 1) * Math.log2(sizeAt(points, index));
    }
    return stretch > Math.log2(MARGIN);
}

/**
 * In der Scheibe liegt nur ein Punkt des Zyklus. Kommt der Umlauf schon früher wieder hinein, ist es
 * derselbe, und die Periode ist kürzer.
 */
function shortestPeriod({ points, start, period }: Turn, at: number, radius: number): number {
    const [x, y] = [points[2 * at] ?? 0, points[2 * at + 1] ?? 0];
    const blur = 2 ** -50 * Math.hypot(x, y);
    for (let shorter = 1; shorter < period; shorter += 1) {
        if (period % shorter !== 0) continue;
        const index = 2 * (start + ((at - start + shorter) % period));
        const distance = Math.hypot((points[index] ?? 0) - x, (points[index + 1] ?? 0) - y);
        if (distance + blur < radius / 2) return shorter;
    }
    return period;
}
