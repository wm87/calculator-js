import type { Size } from '../core/fractal/region.ts';
import type { Motion } from './motion.ts';

export const ZOOM_STEP = 1.6;
/** Anteil der kürzeren Bildseite */
const PAN_STEP = 0.1;

/** Bedienung des Bildes mit der Tastatur; `onExamine` untersucht die Bildmitte. */
export function attachKeys(
    canvas: HTMLCanvasElement,
    size: () => Size,
    { move, zoomCenter, goHome }: Motion,
    onExamine: () => void,
): void {
    const pan = (x: number, y: number) => (): void => {
        const { width, height } = size();
        const step = Math.min(width, height) * PAN_STEP;
        move(x * step, y * step);
    };
    const actions: Readonly<Record<string, () => void>> = {
        ArrowLeft: pan(1, 0),
        ArrowRight: pan(-1, 0),
        ArrowUp: pan(0, 1),
        ArrowDown: pan(0, -1),
        '+': () => {
            zoomCenter(ZOOM_STEP);
        },
        '-': () => {
            zoomCenter(1 / ZOOM_STEP);
        },
        0: goHome,
        Enter: onExamine,
    };
    canvas.addEventListener('keydown', (event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const action = Object.hasOwn(actions, event.key) ? actions[event.key] : undefined;
        if (action === undefined) return;
        event.preventDefault();
        action();
    });
}
