import {
    homeOf,
    interpolate,
    isSamePoint,
    pan,
    zoomAt,
    type Region,
    type Size,
} from '../core/fractal/region.ts';
import type { PictureState } from './picture-state.ts';

const FLIGHT = { base: 700, perDecade: 160, longest: 5000 } as const;

export interface MotionHandlers {
    /** Größe des Bildes in CSS-Pixeln; ohne Breite ist es verdeckt. */
    readonly size: () => Size;
    /** Eine neue Bewegung hat begonnen; was zum alten Ausschnitt gehörte, ist überholt. */
    readonly onStart: () => void;
    /** Der Ausschnitt gehört zu keinem Ort des Verzeichnisses mehr. */
    readonly onLeavePlace: () => void;
    readonly onChange: () => void;
}

export interface Motion {
    /** Beendet eine Fahrt, wo sie gerade ist. */
    readonly interrupt: () => void;
    /** Fährt zum Ziel; wer weniger Bewegung wünscht, ist sofort dort. */
    readonly flyTo: (target: Region) => void;
    /** Was niemand sieht, muss auch nicht fahren: springt ans Ziel. */
    readonly finish: () => void;
    readonly zoom: (x: number, y: number, factor: number) => void;
    readonly zoomCenter: (factor: number) => void;
    readonly move: (dx: number, dy: number) => void;
    readonly goHome: () => void;
}

/** Bewegt den Ausschnitt, sofort oder als Fahrt. Jede eigene Bewegung beendet eine laufende Fahrt. */
export function createMotion(
    state: PictureState,
    { size, onStart, onLeavePlace, onChange }: MotionHandlers,
): Motion {
    let flight = 0;
    /** Ziel der laufenden Fahrt */
    let destination: Region | null = null;

    const stop = (): void => {
        flight += 1;
        destination = null;
    };
    const interrupt = (): void => {
        stop();
        onStart();
    };
    const setRegion = (next: Region): void => {
        state.region = next;
        onChange();
    };
    const moveTo = (next: Region): void => {
        interrupt();
        // Am Rand des Erlaubten ändert sich nichts, dann bleibt auch das Bild.
        if (isSamePoint(next, state.region) && next.span === state.region.span) return;
        onLeavePlace();
        setRegion(next);
    };
    const flyTo = (target: Region): void => {
        interrupt();
        const ticket = flight;
        const start = state.region;
        const decades = Math.abs(Math.log10(target.span / start.span));
        const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (isCalm || size().width === 0 || decades < 0.01) {
            setRegion(target);
            return;
        }
        destination = target;
        const duration = Math.min(FLIGHT.longest, FLIGHT.base + FLIGHT.perDecade * decades);
        const started = performance.now();
        const step = (now: number): void => {
            if (ticket !== flight) return;
            const time = Math.min(1, Math.max(0, now - started) / duration);
            // Sanft anfahren und bremsen
            const eased = time * time * (3 - 2 * time);
            setRegion(interpolate(start, target, eased));
            if (time < 1) requestAnimationFrame(step);
            else destination = null;
        };
        requestAnimationFrame(step);
    };
    const zoom = (x: number, y: number, factor: number): void => {
        moveTo(zoomAt(state.region, size(), x, y, factor));
    };

    return {
        interrupt,
        flyTo,
        finish: () => {
            const target = destination;
            if (target === null) return;
            stop();
            setRegion(target);
        },
        zoom,
        zoomCenter: (factor) => {
            const { width, height } = size();
            zoom(width / 2, height / 2, factor);
        },
        move: (dx, dy) => {
            moveTo(pan(state.region, size(), dx, dy));
        },
        goHome: () => {
            onLeavePlace();
            flyTo(homeOf(state.fractal));
        },
    };
}
