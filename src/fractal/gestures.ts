interface Point {
    readonly x: number;
    readonly y: number;
}

/** Koordinaten und Strecken in CSS-Pixeln relativ zur linken oberen Ecke des Elements. */
export interface GestureHandlers {
    readonly onPan: (dx: number, dy: number) => void;
    readonly onZoom: (x: number, y: number, factor: number) => void;
    /** Merkt sich sofort die Stelle; der Auftrag folgt erst, wenn kein Doppelklick daraus wird. */
    readonly prepareTap: (x: number, y: number) => () => void;
    /** Das Tippen, das noch wartet, war der Anfang eines Doppelklicks. */
    readonly onTapDrop: () => void;
    /** Das letzte ausgeführte Tippen war der Anfang eines langsamen Doppelklicks. */
    readonly onTapUndo: () => void;
}

const TAP_TOLERANCE = 6;
const LINE_HEIGHT = 16;
const DOUBLE_CLICK_FACTOR = 2.5;
/**
 * So lange wartet ein Tippen, ob daraus ein Doppelklick wird. Wie viel Zeit das Betriebssystem
 * dafür lässt, erfährt die Seite nicht; ein späterer nimmt das Tippen deshalb zurück.
 */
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

interface TapRecognizer {
    readonly tap: (point: Point) => void;
    readonly doubleTap: () => void;
}

/** Trennt einzelnes Tippen von Doppelklicks. */
function createTapRecognizer({ prepareTap, onTapDrop, onTapUndo }: GestureHandlers): TapRecognizer {
    let timer: number | undefined;
    let hasFired = false;
    /** Hat der erste der beiden letzten Klicks schon gewirkt? */
    let hasFirstFired = false;
    return {
        tap: ({ x, y }) => {
            clearTimeout(timer);
            hasFirstFired = hasFired;
            hasFired = false;
            const perform = prepareTap(x, y);
            timer = window.setTimeout(() => {
                hasFired = true;
                perform();
            }, DOUBLE_CLICK_MS);
        },
        doubleTap: () => {
            clearTimeout(timer);
            onTapDrop();
            if (hasFirstFired) onTapUndo();
            hasFirstFired = false;
        },
    };
}

/** Ziehen, Zwei-Finger-Zoom, Mausrad, Tippen und Doppelklick auf einer Zeichenfläche. */
export function attachGestures(element: HTMLElement, handlers: GestureHandlers): void {
    const pointers = new Map<number, Point>();
    const taps = createTapRecognizer(handlers);
    let travelled = 0;
    /** Bewegung, die noch keine war, weil sie auch zu einem Tippen gehören könnte */
    let pending: Point = { x: 0, y: 0 };

    const locate = ({ clientX, clientY }: MouseEvent): Point => {
        const { left, top } = element.getBoundingClientRect();
        return { x: clientX - left, y: clientY - top };
    };

    element.addEventListener('pointerdown', (event) => {
        if (event.button !== 0) return;
        element.setPointerCapture(event.pointerId);
        const isFirst = pointers.size === 0;
        // Mit mehreren Fingern tippt man nicht.
        travelled = isFirst ? 0 : Infinity;
        if (isFirst) pending = { x: 0, y: 0 };
        pointers.set(event.pointerId, locate(event));
    });

    element.addEventListener('pointermove', (event) => {
        if (!pointers.has(event.pointerId)) return;
        const before = summarize([...pointers.values()]);
        pointers.set(event.pointerId, locate(event));
        const after = summarize([...pointers.values()]);
        const [dx, dy] = [after.x - before.x, after.y - before.y];

        travelled += Math.hypot(dx, dy);
        pending = { x: pending.x + dx, y: pending.y + dy };
        if (travelled < TAP_TOLERANCE) return;
        const { x, y } = pending;
        pending = { x: 0, y: 0 };
        handlers.onPan(x, y);
        if (before.spread > 0) handlers.onZoom(after.x, after.y, after.spread / before.spread);
    });

    element.addEventListener('pointerup', (event) => {
        if (!pointers.delete(event.pointerId) || pointers.size > 0) return;
        if (travelled < TAP_TOLERANCE) taps.tap(locate(event));
    });
    element.addEventListener('pointercancel', (event) => {
        pointers.delete(event.pointerId);
    });

    element.addEventListener('dblclick', (event) => {
        taps.doubleTap();
        const { x, y } = locate(event);
        handlers.onZoom(x, y, event.shiftKey ? 1 / DOUBLE_CLICK_FACTOR : DOUBLE_CLICK_FACTOR);
    });

    element.addEventListener(
        'wheel',
        (event) => {
            // Auch waagerecht, sonst blättert der Browser zur vorigen Seite.
            event.preventDefault();
            if (event.deltaY === 0) return;
            const { x, y } = locate(event);
            handlers.onZoom(x, y, wheelFactor(event));
        },
        { passive: false },
    );
}
