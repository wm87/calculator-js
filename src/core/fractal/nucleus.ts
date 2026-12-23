import {
    bitsFor,
    computeOrbit,
    findNucleus,
    power,
    truePeriod,
    type FixedPoint,
} from './reference.ts';
import { degreeOf, type Complex, type Family } from './kinds.ts';

/** Hyperbolische Komponente, angegeben durch ihr Zentrum */
export interface Component {
    readonly nucleus: FixedPoint;
    readonly period: number;
    /** Größe und Drehung gegenüber der ganzen Menge; die Hauptkardioide hat die Größe 1. */
    readonly size: Complex;
}

const ORIGIN: FixedPoint = { re: 0n, im: 0n };

const CORNERS = 16;
/** So oft darf das Newton-Verfahren aus dem Suchgebiet hinauslaufen. */
const MAX_ATTEMPTS = 12;

/**
 * Perioden, die im Kreis um `center` vorkommen. Verfolgt wird ein Vieleck auf dem Rand: Umschließt
 * sein Bild nach n Schritten die 0, so liegt ein Zentrum der Periode n darin.
 */
function* periodsIn(
    family: Family,
    center: FixedPoint,
    radius: number,
    limit: number,
): Generator<number> {
    const { points, last } = computeOrbit(family, ORIGIN, center, limit, bitsFor(radius));
    const degree = degreeOf(family);
    const corners = Array.from({ length: CORNERS }, (_, index) => {
        const angle = (2 * Math.PI * (index + 0.5)) / CORNERS;
        const [cx, cy] = [radius * Math.cos(angle), radius * Math.sin(angle)];
        return { cx, cy, dx: 0, dy: 0 };
    });
    for (let index = 0; index < last; index += 1) {
        const [zx, zy] = [points[2 * index] ?? 0, points[2 * index + 1] ?? 0];
        const [nextX, nextY] = [points[2 * index + 2] ?? 0, points[2 * index + 3] ?? 0];
        let crossings = 0;
        let [px, py] = [0, 0];
        for (const [position, corner] of corners.entries()) {
            const [fx, fy] = quotient(zx, zy, corner.dx, corner.dy, degree);
            const [dx, dy] = [corner.dx, corner.dy];
            corner.dx = fx * dx - fy * dy + corner.cx;
            corner.dy = fx * dy + fy * dx + corner.cy;
            const [wx, wy] = [nextX + corner.dx, nextY + corner.dy];
            // Danach verzerrt sich das Vieleck zu stark, um noch etwas auszusagen.
            if (wx * wx + wy * wy > 16) return;
            if (position > 0) crossings += crosses(px, py, wx, wy);
            [px, py] = [wx, wy];
        }
        const [first] = corners;
        if (first !== undefined) crossings += crosses(px, py, nextX + first.dx, nextY + first.dy);
        if (crossings % 2 === 1) yield index + 1;
    }
}

/** ((z + δ)^d − z^d) / δ */
function quotient(
    zx: number,
    zy: number,
    dx: number,
    dy: number,
    degree: number,
): readonly [number, number] {
    if (degree === 2) return [2 * zx + dx, 2 * zy + dy];
    let [re, im] = [0, 0];
    // Σ (z + δ)^k · z^(d−1−k)
    for (let k = 0; k < degree; k += 1) {
        const [ax, ay] = power(zx + dx, zy + dy, k);
        const [bx, by] = power(zx, zy, degree - 1 - k);
        [re, im] = [re + ax * bx - ay * by, im + ax * by + ay * bx];
    }
    return [re, im];
}

/** Schneidet die Strecke von a nach b die positive x-Achse? */
function crosses(ax: number, ay: number, bx: number, by: number): number {
    if (ay > 0 === by > 0) return 0;
    return ax + ((bx - ax) * -ay) / (by - ay) > 0 ? 1 : 0;
}

/** Größe und Drehung einer Komponente, berechnet aus der Ableitung entlang der Bahn ihres Zentrums */
function sizeOf(family: Family, nucleus: FixedPoint, period: number, bits: number): Complex {
    const degree = degreeOf(family);
    const { points } = computeOrbit(family, ORIGIN, nucleus, period, bits);
    let [lx, ly, bx, by] = [1, 0, 1, 0];
    for (let index = 1; index < period; index += 1) {
        const [px, py] = power(points[2 * index] ?? 0, points[2 * index + 1] ?? 0, degree - 1);
        [lx, ly] = [degree * (lx * px - ly * py), degree * (lx * py + ly * px)];
        const norm = lx * lx + ly * ly;
        [bx, by] = [bx + lx / norm, by - ly / norm];
    }
    if (degree > 2) {
        const size = 1 / (Math.hypot(bx, by) * Math.hypot(lx, ly) ** (degree / (degree - 1)));
        return { re: size, im: 0 };
    }
    // 1/(β·λ²), der Reihe nach geteilt, damit nichts überläuft
    const [ux, uy] = divide(1, 0, lx, ly);
    const [vx, vy] = divide(ux, uy, lx, ly);
    const [re, im] = divide(vx, vy, bx, by);
    return { re, im };
}

function divide(ax: number, ay: number, bx: number, by: number): readonly [number, number] {
    const size = Math.hypot(bx, by);
    const [ux, uy] = [bx / size, by / size];
    return [(ax * ux + ay * uy) / size, (ay * ux - ax * uy) / size];
}

/**
 * Komponente der Periode `period` mit Zentrum im Abstand `reach`. Ist die Periode in Wahrheit
 * kleiner, gilt die kleinere.
 */
export function componentAt(
    family: Family,
    guess: FixedPoint,
    period: number,
    reach: number,
): Component | null {
    let bits = bitsFor(reach * 1e-4);
    let nucleus = findNucleus(family, guess, period, reach, bits);
    if (nucleus === null) return null;
    const exact = truePeriod(family, nucleus, period, bits);
    const size = sizeOf(family, nucleus, exact, bits);
    // Ist die Komponente viel kleiner als ein Bildpunkt, braucht ihr Zentrum mehr Stellen.
    const finest = Math.hypot(size.re, size.im) * 1e-6;
    if (Number.isFinite(finest) && bitsFor(finest) > bits) {
        bits = bitsFor(finest);
        nucleus = findNucleus(family, nucleus, exact, reach, bits) ?? nucleus;
    }
    return { nucleus, period: exact, size };
}

/** Größte Komponente, deren Zentrum in einem der Kreise liegt und die in den Kreis passt */
export function findComponent(
    family: Family,
    centers: readonly FixedPoint[],
    radius: number,
    limit: number,
): Component | null {
    let best: Component | null = null;
    for (const center of centers) {
        let attempts = 0;
        for (const period of periodsIn(family, center, radius, limit)) {
            const component = componentAt(family, center, period, 1.2 * radius);
            if (component !== null && magnitude(component) < radius) {
                if (best === null || magnitude(component) > magnitude(best)) best = component;
                break;
            }
            attempts += 1;
            if (attempts >= MAX_ATTEMPTS) break;
        }
    }
    return best;
}

export const magnitude = ({ size }: Component): number => Math.hypot(size.re, size.im);
