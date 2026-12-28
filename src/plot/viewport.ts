import type { Viewport } from '../core/curve/sampling.ts';
import { powerOfTen } from '../core/number-format.ts';

/** Kleinster Ausschnitt beim Vergrößern im Verhältnis zum ersten */
const MIN_ZOOM = 1e-7;
/** Schmalere Ausschnitte enthielten zu wenige Gleitkommazahlen für eine Kurve. */
const MIN_RELATIVE_WIDTH = 1e-12;

/** Breite, unter der sich ein Bereich auf der x- oder y-Achse nicht weiter vergrößern lässt */
export const smallestRange = (low: number, high: number): number =>
    Math.max(MIN_ZOOM * (high - low), MIN_RELATIVE_WIDTH * Math.max(Math.abs(low), Math.abs(high)));

/** Ob sich das Intervall überhaupt zeichnen lässt */
export const isDrawable = (from: number, to: number): boolean =>
    to - from >= MIN_RELATIVE_WIDTH * Math.max(Math.abs(from), Math.abs(to));

/** Vergleicht zwei Bereiche bis auf Rundungsreste, die beim Rechnen in Pixeln entstehen. */
function isSameRange(a: readonly [number, number], b: readonly [number, number]): boolean {
    const size = Math.max(Math.abs(a[0]), Math.abs(a[1]));
    const tolerance = 1e-6 * (a[1] - a[0]) + 4 * Number.EPSILON * size;
    return Math.abs(a[0] - b[0]) <= tolerance && Math.abs(a[1] - b[1]) <= tolerance;
}

export const isSameView = (a: Viewport, b: Viewport): boolean =>
    isSameRange([a.from, a.to], [b.from, b.to]) && isSameRange([a.low, a.high], [b.low, b.high]);

/** Rückt den Bereich so weit, dass der Wert in der Mitte liegt, falls er sonst nicht zu sehen ist. */
function shift(low: number, high: number, value: number): readonly [number, number] {
    if (!Number.isFinite(value) || (value >= low && value <= high)) return [low, high];
    const half = (high - low) / 2;
    return [value - half, value + half];
}

/** Verschiebt den Ausschnitt ohne Zoom, bis der Punkt darin liegt; `y` darf `NaN` sein. */
export function reveal({ from, to, low, high }: Viewport, x: number, y: number): Viewport {
    const [left, right] = shift(from, to, x);
    const [bottom, top] = shift(low, high, y);
    return { from: left, to: right, low: bottom, high: top };
}

/** Verschiebt den Ausschnitt um Anteile seiner Breite und Höhe. */
export function pan({ from, to, low, high }: Viewport, right: number, up: number): Viewport {
    const [dx, dy] = [right * (to - from), up * (high - low)];
    return { from: from + dx, to: to + dx, low: low + dy, high: high + dy };
}

/** Vergrößert um die Mitte des Ausschnitts, höchstens bis zu den kleinsten Bereichen `limits`. */
export function zoom(
    { from, to, low, high }: Viewport,
    factor: number,
    limits: { readonly x: number; readonly y: number },
): Viewport {
    const scale = (a: number, b: number, smallest: number): readonly [number, number] => {
        const half = Math.max((b - a) / factor, Math.min(b - a, smallest)) / 2;
        return [(a + b) / 2 - half, (a + b) / 2 + half];
    };
    const [left, right] = scale(from, to, limits.x);
    const [bottom, top] = scale(low, high, limits.y);
    return { from: left, to: right, low: bottom, high: top };
}

/** Schrittweiten der Tasten: Anteil des Ausschnitts und Vergrößerung */
const PAN_STEP = 0.1;
const ZOOM_STEP = 1.25;

export type Step = 'down' | 'in' | 'left' | 'out' | 'right' | 'up';

/** Ausschnitt nach einem Tastendruck */
export function takeStep(
    view: Viewport,
    step: Step,
    limits: { readonly x: number; readonly y: number },
): Viewport {
    switch (step) {
        case 'left':
            return pan(view, -PAN_STEP, 0);
        case 'right':
            return pan(view, PAN_STEP, 0);
        case 'up':
            return pan(view, 0, PAN_STEP);
        case 'down':
            return pan(view, 0, -PAN_STEP);
        case 'in':
            return zoom(view, ZOOM_STEP, limits);
        case 'out':
            return zoom(view, 1 / ZOOM_STEP, limits);
    }
}

/** Rundet eine angeklickte Stelle auf die kürzeste Zahl innerhalb desselben Bildpunkts. */
export function roundToPixel(x: number, pixel: number): number {
    const decimals = Math.ceil(-Math.log10(pixel));
    // Die Addition macht aus −0 eine gewöhnliche Null.
    if (decimals > 0) return Number(x.toFixed(Math.min(decimals, 100))) + 0;
    const unit = powerOfTen(-decimals);
    return Math.round(x / unit) * unit + 0;
}
