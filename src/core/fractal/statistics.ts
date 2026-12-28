import { placeOf, powerOfTen } from '../number-format.ts';
import { isEscaped, isInside, OPEN } from './codes.ts';
import type { Size } from './region.ts';

export interface ImageStatistics {
    /** Anteile von 0 bis 1 */
    readonly inside: number;
    readonly open: number;
    readonly escaped: number;
    readonly minimum: number | null;
    readonly maximum: number | null;
    /** Perioden im Bild mit ihrer Zahl an Bildpunkten, häufigste zuerst */
    readonly periods: readonly (readonly [period: number, count: number])[];
    /** Geschätzte Boxdimension des Randes; `null`, wenn zu wenig davon zu sehen ist */
    readonly dimension: number | null;
}

/** Die Werte eines fertigen Bildes ändern sich nicht mehr, gebraucht werden sie bei jedem Aufbau. */
const measured = new WeakMap<Float64Array, ImageStatistics>();

export function measureImage(values: Float64Array, size: Size, degree: number): ImageStatistics {
    const known = measured.get(values);
    if (known !== undefined) return known;
    const statistics = measureAnew(values, size, degree);
    measured.set(values, statistics);
    return statistics;
}

function measureAnew(values: Float64Array, size: Size, degree: number): ImageStatistics {
    let [inside, open] = [0, 0];
    let [minimum, maximum] = [Infinity, -Infinity];
    const periods = new Map<number, number>();
    for (const value of values) {
        if (isInside(value)) {
            inside += 1;
            periods.set(-value, (periods.get(-value) ?? 0) + 1);
        } else if (value === OPEN) open += 1;
        else {
            minimum = Math.min(minimum, value);
            maximum = Math.max(maximum, value);
        }
    }
    const total = Math.max(1, values.length);
    const hasEscaped = maximum >= minimum;
    return {
        inside: inside / total,
        open: open / total,
        escaped: 1 - (inside + open) / total,
        minimum: hasEscaped ? minimum : null,
        maximum: hasEscaped ? maximum : null,
        periods: [...periods].sort(([, a], [, b]) => b - a),
        dimension: boxDimension(boundaryOf(values, size, degree), size),
    };
}

/** Geschätzte Fläche der Menge im Bild */
export interface AreaEstimate {
    readonly value: number;
    /** So viele Ziffern sind gerechtfertigt. */
    readonly digits: number;
    /** Zu viel ist unentschieden: Der Wert zählt all diese Punkte mit und ist eine Obergrenze. */
    readonly isUpperBound: boolean;
}

/** Mehr Ziffern gibt das Raster der Bildpunkte nicht her. */
const MOST_DIGITS = 3;

/**
 * Unentschiedene Punkte können zur Menge gehören oder nicht. Genannt werden nur die Ziffern, auf
 * die es dabei nicht ankommt; sonst hinge die Fläche an der Iterationsgrenze.
 */
export function estimateArea(
    { inside, open }: Pick<ImageStatistics, 'inside' | 'open'>,
    picture: number,
): AreaEstimate {
    const [least, most] = [inside * picture, (inside + open) * picture];
    for (let digits = MOST_DIGITS; digits >= 2; digits -= 1) {
        const value = Number(most.toPrecision(digits));
        if (Number(least.toPrecision(digits)) === value)
            return { value, digits, isUpperBound: false };
    }
    // Nach oben gerundet wird die Dezimalzahl: `most / Schritt` läge oft knapp über der ganzen Zahl.
    const rounded = Number(most.toPrecision(2));
    const value = rounded < most ? rounded + powerOfTen(placeOf(rounded) - 1) : rounded;
    return { value: Number(value.toPrecision(2)), digits: 2, isUpperBound: true };
}

/** Bildpunkte, durch die der Rand läuft: Wechsel zwischen innen und außen oder Abstand unter ½ */
export function boundaryOf(
    values: Float64Array,
    { width, height }: Size,
    degree: number,
): Uint8Array {
    const boundary = new Uint8Array(values.length);
    const steepest = (2 / Math.log(degree)) ** 2;
    for (let y = 0; y + 1 < height; y += 1) {
        for (let x = 0; x + 1 < width; x += 1) {
            const index = y * width + x;
            const value = values[index] ?? 0;
            const right = values[index + 1] ?? 0;
            const below = values[index + width] ?? 0;
            const isOut = isEscaped(value);
            const isEdge = isOut !== isEscaped(right) || isOut !== isEscaped(below);
            const isClose = isOut && (right - value) ** 2 + (below - value) ** 2 > steepest;
            if (isEdge || isClose) boundary[index] = 1;
        }
    }
    return boundary;
}

const MIN_BOUNDARY = 200;
const SMALLEST_BOX = 2;
/** Größere Kästchen als ein Achtel des Bildes gibt es zu wenige für eine Aussage. */
const BOXES_PER_SIDE = 8;
/** So viele Lagen des Gitters je Richtung werden verglichen. */
const OFFSETS = 4;

/**
 * Boxdimension: Halbiert man die Kantenlänge der Kästchen, die den Rand überdecken, so wächst
 * ihre Zahl um den Faktor 2^D. D ist die Steigung der Ausgleichsgeraden im doppelt
 * logarithmischen Bild.
 */
export function boxDimension(boundary: Uint8Array, size: Size): number | null {
    let marked = 0;
    for (const isMarked of boundary) marked += isMarked;
    if (marked < MIN_BOUNDARY) return null;
    const points = countBoxes(boundary, size).map(
        ({ side, count }) => [-Math.log(side), Math.log(count)] as const,
    );
    if (points.length < 3) return null;
    const mean = (values: readonly number[]): number =>
        values.reduce((sum, value) => sum + value, 0) / values.length;
    const [centerX, centerY] = [mean(points.map(([x]) => x)), mean(points.map(([, y]) => y))];
    const covariance = mean(points.map(([x, y]) => (x - centerX) * (y - centerY)));
    const variance = mean(points.map(([x]) => (x - centerX) ** 2));
    return covariance / variance;
}

/**
 * Kleinste Zahl von Kästchen, die den Rand überdecken, für jede Kantenlänge. Mit nur einer Lage des
 * Gitters zählte eine zwei Bildpunkte dicke Linie bei kleinen Kästchen oft doppelt.
 */
function countBoxes(
    boundary: Uint8Array,
    { width, height }: Size,
): { readonly side: number; readonly count: number }[] {
    const largest = Math.min(width, height) / BOXES_PER_SIDE;
    if (largest < SMALLEST_BOX) return [];
    // Verschobene Gitter beginnen links und oberhalb des Bildes.
    const margin = 2 ** Math.floor(Math.log2(largest));
    const [columns, rows] = [width + margin, height + margin];
    // Enthält das Kästchen mit der linken oberen Ecke an dieser Stelle einen Randpunkt?
    const isFilled = new Uint8Array(columns * rows);
    for (let y = 0; y < height; y += 1) {
        const row = boundary.subarray(y * width, (y + 1) * width);
        isFilled.set(row, (y + margin) * columns + margin);
    }
    const counts: { side: number; count: number }[] = [];
    for (let side = SMALLEST_BOX; side <= largest; side *= 2) {
        // Vier Kästchen der halben Größe ergeben eines der neuen.
        mergeWith(isFilled, side / 2, columns);
        mergeWith(isFilled, (side / 2) * columns, columns);
        let count = Infinity;
        const step = Math.max(1, side / OFFSETS);
        for (let top = margin; top > margin - side; top -= step) {
            for (let left = margin; left > margin - side; left -= step) {
                let filled = 0;
                for (let y = top; y < rows; y += side) {
                    const end = (y + 1) * columns;
                    for (let at = y * columns + left; at < end; at += side) {
                        filled += isFilled[at] ?? 0;
                    }
                }
                count = Math.min(count, filled);
            }
        }
        counts.push({ side, count });
    }
    return counts;
}

/** Vereinigt jedes Feld mit dem im Abstand `distance`. Ganz rechts im Bild gibt es keines mehr. */
function mergeWith(isFilled: Uint8Array, distance: number, columns: number): void {
    const reach = distance < columns ? columns - distance : columns;
    const end = isFilled.length - distance;
    for (let start = 0; start < end; start += columns) {
        const stop = Math.min(end, start + reach);
        for (let at = start; at < stop; at += 1) {
            if (isFilled[at + distance] === 1) isFilled[at] = 1;
        }
    }
}
