import type { SamplePoint, Viewport } from '../../../src/core/curve/sampling.ts';

/** Größe des gedachten Bilds in Pixeln */
const IMAGE = { width: 400, height: 250 } as const;
/** So weit neben der Linie fiele ein Punkt der Kurve auf. */
const VISIBLE_GAP = 1.5;
const GOLDEN_RATIO = (Math.sqrt(5) - 1) / 2;

interface Pixel {
    readonly x: number;
    readonly y: number;
}

function distance(a: Pixel, b: Pixel): number {
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const length = dx * dx + dy * dy;
    const share = length === 0 ? 0 : Math.min(1, Math.max(0, -(a.x * dx + a.y * dy) / length));
    return Math.hypot(a.x + share * dx, a.y + share * dy);
}

/**
 * Anteil der sichtbaren Kurve, der im Bild neben dem Linienzug liegt. `f` ist eine unabhängig
 * geschriebene Funktion, abgefragt an vielen unregelmäßig verteilten Stellen.
 */
export function shareBeside(
    points: readonly SamplePoint[],
    f: (x: number) => number,
    { from, to, low, high }: Viewport,
    count = 5000,
): number {
    const places = Array.from(
        { length: count },
        (_, index) => from + (to - from) * ((index * GOLDEN_RATIO) % 1),
    ).sort((a, b) => a - b);
    let [seen, missed, start] = [0, 0, 0];
    for (const x of places) {
        const y = f(x);
        if (!(y >= low && y <= high)) continue;
        seen += 1;
        const toPixel = (point: SamplePoint): Pixel => ({
            x: ((point.x - x) / (to - from)) * IMAGE.width,
            y: (((point.y ?? NaN) - y) / (high - low)) * IMAGE.height,
        });
        while (start < points.length && toPixel(points[start] ?? { x, y }).x < -2) start += 1;
        let isClose = false;
        for (let index = Math.max(1, start); index < points.length && !isClose; index += 1) {
            const [a, b] = [points[index - 1], points[index]];
            if (a === undefined || b === undefined || toPixel(a).x > 2) break;
            if (a.y !== null && b.y !== null) {
                isClose = distance(toPixel(a), toPixel(b)) < VISIBLE_GAP;
            }
        }
        if (!isClose) missed += 1;
    }
    return seen === 0 ? 0 : missed / seen;
}

/**
 * Größter Höhenunterschied, den die Linie dicht an einer der Stellen überbrückt. Reißt sie dort ab,
 * enden beide Stücke fast waagerecht oder außerhalb des Bilds, wo alle Werte gekürzt sind.
 */
export function largestRiseAt(points: readonly SamplePoint[], places: readonly number[]): number {
    const rises = points.slice(1).map((b, index) => {
        const a = points[index];
        if (a === undefined || a.y === null || b.y === null) return 0;
        const [left, right] = [Math.min(a.x, b.x), Math.max(a.x, b.x)];
        const isNear = places.some((place) => left <= place + 1e-9 && right >= place - 1e-9);
        return isNear ? Math.abs(b.y - a.y) : 0;
    });
    return Math.max(0, ...rises);
}

/** Ob die Linie immer nach rechts läuft; ein Rückschritt überbrückte eine Lücke von hinten. */
export const runsForward = (points: readonly SamplePoint[]): boolean =>
    points.every(({ x }, index) => index === 0 || x >= (points[index - 1]?.x ?? x));

export const heightsOf = (points: readonly SamplePoint[]): number[] =>
    points.flatMap(({ y }) => (y === null ? [] : [y]));
