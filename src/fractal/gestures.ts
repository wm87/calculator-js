interface Point {
    readonly x: number;
    readonly y: number;
}

/** Koordinaten und Strecken in CSS-Pixeln relativ zur linken oberen Ecke des Elements. */
export interface GestureHandlers {
    readonly onPan: (dx: number, dy: number) => void;
    readonly onZoom: (x: number, y: number, factor: number) => void;
    readonly onTap: (x: number, y: number) => void;
}

const TAP_TOLERANCE = 6;
const LINE_HEIGHT = 16;
const DOUBLE_CLICK_FACTOR = 2.5;
/** So lange kann aus einem Tippen noch ein Doppelklick werden. */
const DOUBLE_CLICK_MS = 260;

function wheelFactor({ deltaY, deltaMode, ctrlKey }: WheelEvent): number {
    const pixels = deltaMode === WheelEvent.DOM_DELTA_PIXEL ? deltaY : deltaY * LINE_HEIGHT;
    // Trackpads melden die Zoomgeste als Mausrad mit gedrückter Strg-Taste und kleinen Werten.
    return Math.exp(-pixels * (ctrlKey ? 0.01 : 0.002));
}

/** Mittelpunkt aller Finger und ihr mittlerer Abstand davon. */
function summarize(points: readonly Point[]): Point & { readonly spread: number } {
    const x = points.reduce((sum, point) => sum + point.x, 0) / points.length;
    const y = points.reduce((sum, point) => sum + point.y, 0) / points.length;
    const spread =
        points.reduce((sum, point) => sum + Math.hypot(point.x - x, point.y - y), 0) /
        points.length;
    return { x, y, spread };
}

/** Ziehen, Zwei-Finger-Zoom, Mausrad, Tippen und Doppelklick auf einer Zeichenfläche. */
export function attachGestures(element: HTMLElement, handlers: GestureHandlers): void {
    const pointers = new Map<number, Point>();
    let travelled = 0;
    let tapTimer: number | undefined;

    const locate = ({ clientX, clientY }: MouseEvent): Point => {
        const { left, top } = element.getBoundingClientRect();
        return { x: clientX - left, y: clientY - top };
    };

    element.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        element.setPointerCapture(event.pointerId);
        if (pointers.size === 0) travelled = 0;
        pointers.set(event.pointerId, locate(event));
    });

    element.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        const before = summarize([...pointers.values()]);
        pointers.set(event.pointerId, locate(event));
        const after = summarize([...pointers.values()]);

        travelled += Math.hypot(after.x - before.x, after.y - before.y);
        if (pointers.size > 1) travelled = Infinity;
        if (travelled < TAP_TOLERANCE) return;
        handlers.onPan(after.x - before.x, after.y - before.y);
        if (before.spread > 0) handlers.onZoom(after.x, after.y, after.spread / before.spread);
    });

    element.addEventListener('pointerup', (event) => {
        if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
        if (travelled < TAP_TOLERANCE) {
            const { x, y } = locate(event);
            clearTimeout(tapTimer);
            tapTimer = window.setTimeout(() => {
                handlers.onTap(x, y);
            }, DOUBLE_CLICK_MS);
        }
    });
    element.addEventListener('pointercancel', (event) => {
        pointers.delete(event.pointerId);
    });

    element.addEventListener('dblclick', (event) => {
        clearTimeout(tapTimer);
        const { x, y } = locate(event);
        handlers.onZoom(x, y, event.shiftKey ? 1 / DOUBLE_CLICK_FACTOR : DOUBLE_CLICK_FACTOR);
    });

    element.addEventListener(
        'wheel',
        (event) => {
            event.preventDefault();
            const { x, y } = locate(event);
            handlers.onZoom(x, y, wheelFactor(event));
        },
        { passive: false },
    );
}
