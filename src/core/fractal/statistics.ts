import { isInside, OPEN } from './codes.ts';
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

export function measureImage(values: Float64Array, size: Size, degree: number): ImageStatistics {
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

/** Bildpunkte, durch die der Rand läuft: Wechsel zwischen innen und außen oder Abstand unter ½ */
export function boundaryOf(
    values: Float64Array,
    { width, height }: Size,
    degree: number,
): Uint8Array {
    const boundary = new Uint8Array(values.length);
    const steepest = 2 / Math.log(degree);
    for (let y = 0; y + 1 < height; y += 1) {
        for (let x = 0; x + 1 < width; x += 1) {
            const index = y * width + x;
            const value = values[index] ?? 0;
            const right = values[index + 1] ?? 0;
            const below = values[index + width] ?? 0;
            const isOut = value >= 0;
            const isEdge = isOut !== right >= 0 || isOut !== below >= 0;
            const isClose = isOut && Math.hypot(right - value, below - value) > steepest;
            if (isEdge || isClose) boundary[index] = 1;
        }
    }
    return boundary;
}

const MIN_BOUNDARY = 200;
const SMALLEST_BOX = 2;
/** Größere Kästchen als ein Achtel des Bildes gibt es zu wenige für eine Aussage. */
const BOXES_PER_SIDE = 8;

/**
 * Boxdimension: Halbiert man die Kantenlänge der Kästchen, die den Rand überdecken, so wächst
 * ihre Zahl um den Faktor 2^D. D ist die Steigung der Ausgleichsgeraden im doppelt
 * logarithmischen Bild.
 */
export function boxDimension(boundary: Uint8Array, { width, height }: Size): number | null {
    const points: (readonly [number, number])[] = [];
    const largest = Math.min(width, height) / BOXES_PER_SIDE;
    if (boundary.reduce((sum, value) => sum + value, 0) < MIN_BOUNDARY) return null;
    for (let side = SMALLEST_BOX; side <= largest; side *= 2) {
        const columns = Math.ceil(width / side);
        const boxes = new Uint8Array(columns * Math.ceil(height / side));
        boundary.forEach((isBoundary, index) => {
            if (isBoundary === 0) return;
            const [column, row] = [index % width, Math.floor(index / width)];
            boxes[Math.floor(row / side) * columns + Math.floor(column / side)] = 1;
        });
        const count = boxes.reduce((sum, value) => sum + value, 0);
        points.push([Math.log(1 / side), Math.log(count)]);
    }
    if (points.length < 3) return null;
    const mean = (values: readonly number[]): number =>
        values.reduce((sum, value) => sum + value, 0) / values.length;
    const [centerX, centerY] = [mean(points.map(([x]) => x)), mean(points.map(([, y]) => y))];
    const covariance = mean(points.map(([x, y]) => (x - centerX) * (y - centerY)));
    const variance = mean(points.map(([x]) => (x - centerX) ** 2));
    return covariance / variance;
}

const CELLS = { columns: 9, rows: 6 } as const;
/** Füllt die Menge mehr von einem Feld, ist dort kein ganzes Minibrot zu sehen. */
const MAX_FILLING = 0.3;

export interface Candidate {
    readonly x: number;
    readonly y: number;
}

/**
 * Bildstellen, an denen vermutlich ein Minibrot liegt: kleine Flächen der Menge oder, wenn sie noch
 * zu klein sind, die Punkte mit der längsten Fluchtzeit. Die aussichtsreichsten zuerst.
 */
export function minibrotCandidates(
    values: Float64Array,
    { width, height }: Size,
): { readonly points: readonly Candidate[]; readonly radius: number } {
    const [cellWidth, cellHeight] = [width / CELLS.columns, height / CELLS.rows];
    const cells = Array.from({ length: CELLS.columns * CELLS.rows }, () => ({
        inside: 0,
        total: 0,
        insideX: 0,
        insideY: 0,
        deepest: -1,
        x: 0,
        y: 0,
    }));
    values.forEach((value, index) => {
        const [x, y] = [index % width, Math.floor(index / width)];
        const column = Math.min(CELLS.columns - 1, Math.floor(x / cellWidth));
        const row = Math.min(CELLS.rows - 1, Math.floor(y / cellHeight));
        const cell = cells[row * CELLS.columns + column];
        if (cell === undefined) return;
        cell.total += 1;
        if (value < 0) {
            cell.inside += 1;
            cell.insideX += x;
            cell.insideY += y;
        } else if (value > cell.deepest) {
            cell.deepest = value;
            cell.x = x;
            cell.y = y;
        }
    });
    const points = cells
        .filter(({ inside, total }) => inside <= MAX_FILLING * total)
        .map(({ inside, insideX, insideY, deepest, x, y }) =>
            inside > 0
                ? { score: Infinity, x: insideX / inside, y: insideY / inside }
                : { score: deepest, x, y },
        )
        .toSorted((a, b) => (a.score === b.score ? 0 : b.score - a.score))
        .map(({ x, y }) => ({ x: x + 0.5, y: y + 0.5 }));
    return { points, radius: 0.6 * Math.max(cellWidth, cellHeight) };
}
