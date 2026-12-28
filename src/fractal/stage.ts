import type { Size } from '../core/fractal/region.ts';
import { button, h, setFlag } from '../ui/dom.ts';

const PROGRESS_DELAY = 500;
/** Erst wenn das Bild so lange fertig dasteht, ist die Bewegung zu Ende. */
const ANNOUNCE_DELAY = 600;

export interface StageActions {
    readonly onZoomIn: () => void;
    readonly onZoomOut: () => void;
    readonly onHome: () => void;
    readonly onSave: () => void;
}

/** Marke in CSS-Pixeln mit dem, was über ihren Punkt bekannt ist */
export interface Marker {
    readonly x: number;
    readonly y: number;
    readonly text: string;
}

/** Bild mit allem, was darüber liegt */
export interface Stage {
    readonly canvas: HTMLCanvasElement;
    /** Meldungen und Koordinaten am unteren Bildrand */
    readonly captions: HTMLElement;
    readonly size: () => Size;
    readonly message: () => string;
    /**
     * Zeigt eine Meldung über den Ausschnitt; ein leerer Text nimmt sie zurück. Solange keine
     * dasteht, gehört die Zeile dem markierten Punkt.
     */
    readonly showMessage: (text: string) => void;
    /** Nimmt eine Meldung über den bisherigen Ausschnitt zurück, von mehreren nur eine der genannten. */
    readonly dropPictureMessage: (...texts: readonly string[]) => void;
    readonly showReadout: (text: string) => void;
    /** Liest die Koordinaten vor, einmal am Ende und nicht bei jedem Bild einer Bewegung. */
    readonly announceReadout: () => void;
    /** Markiert einen Punkt, sofern er im Bild liegt; nur dann steht auch sein Text da. */
    readonly placeMarker: (marker: Marker | null) => void;
    /** Nur wenn es länger dauert, sonst flackert der Balken bei jeder Bewegung. */
    readonly startProgress: () => void;
    readonly showProgress: (share: number) => void;
    readonly stopProgress: () => void;
}

const REFUSED = 'Der Browser hat den Wechsel des Vollbilds abgelehnt.';

/** Tasten auf dem Bild; `onRefused` meldet, dass der Browser das Vollbild ablehnt. */
function createTools(
    stage: HTMLElement,
    actions: StageActions,
    onRefused: () => void,
): HTMLElement {
    const tool = (
        icon: string,
        label: string,
        name: string,
        onClick: () => void,
    ): HTMLButtonElement =>
        button(icon, onClick, {
            'aria-label': label,
            title: label,
            [`data-fractal-${name}`]: true,
        });
    // Der Browser darf ablehnen, etwa in einem fremden Rahmen oder mitten im vorigen Wechsel.
    const fullscreenButton = tool('⛶', 'Vollbild', 'fullscreen', () => {
        const change =
            document.fullscreenElement === null
                ? stage.requestFullscreen()
                : document.exitFullscreen();
        change.catch(onRefused);
    });
    fullscreenButton.hidden = !document.fullscreenEnabled;
    stage.addEventListener('fullscreenchange', () => {
        const isFullscreen = document.fullscreenElement === stage;
        setFlag(fullscreenButton, 'aria-pressed', isFullscreen);
    });
    return h(
        'div',
        { class: 'fractal-tools', role: 'group', 'aria-label': 'Fraktalansicht' },
        tool('+', 'Vergrößern', 'zoom-in', actions.onZoomIn),
        tool('−', 'Verkleinern', 'zoom-out', actions.onZoomOut),
        tool('⌂', 'Übersicht', 'home', actions.onHome),
        tool('⤓', 'Als PNG speichern', 'export', actions.onSave),
        fullscreenButton,
    );
}

/** Baut die Bildfläche in ihrem Reiter auf. */
export function createStage(panel: HTMLElement, actions: StageActions): Stage {
    const canvas = h('canvas', {
        id: 'fractal-canvas',
        role: 'application',
        tabindex: 0,
        'aria-label':
            'Fraktal. Pfeiltasten verschieben, Plus und Minus zoomen, 0 zeigt die Übersicht, Eingabe untersucht die Bildmitte.',
    });
    const marker = h('div', { class: 'fractal-marker', hidden: true });
    const readout = h('output', {
        class: 'fractal-readout',
        'aria-live': 'off',
        'data-fractal-readout': true,
    });
    const announcement = h('p', { class: 'sr-only', role: 'status' });
    const line = h('p', { class: 'fractal-message', role: 'status' });
    const progress = h('progress', {
        class: 'fractal-progress',
        max: 1,
        hidden: true,
        'aria-label': 'Berechnung',
    });
    const captions = h('div', { class: 'fractal-captions' }, line, readout, announcement);
    const tools = createTools(panel, actions, () => {
        showMessage(REFUSED);
    });
    // Klappt es beim nächsten Mal, stimmt die Meldung nicht mehr.
    panel.addEventListener('fullscreenchange', () => {
        dropPictureMessage(REFUSED);
    });
    panel.append(canvas, marker, tools, captions, progress);

    let message = '';
    /** Text zur Marke, solange sie zu sehen ist */
    let caption = '';
    let progressTimer: number | undefined;
    let announceTimer: number | undefined;
    const size = (): Size => ({ width: canvas.clientWidth, height: canvas.clientHeight });
    const updateLine = (): void => {
        const text = message === '' ? caption : message;
        // Unverändert neu gesetzt, läse ein Vorleseprogramm den Satz bei jeder Bewegung noch einmal.
        if (line.textContent !== text) line.textContent = text;
    };
    const showMessage = (text: string): void => {
        message = text;
        updateLine();
    };
    const dropPictureMessage: Stage['dropPictureMessage'] = (...texts) => {
        if (texts.length === 0 || texts.includes(message)) showMessage('');
    };
    const showProgress = (share: number): void => {
        progress.value = share;
    };

    return {
        canvas,
        captions,
        size,
        message: () => message,
        showMessage,
        dropPictureMessage,
        showReadout: (text) => {
            // Beginnt vorher eine neue Bewegung, wäre es nur ein Zwischenstand.
            if (text !== readout.textContent) window.clearTimeout(announceTimer);
            readout.textContent = text;
        },
        announceReadout: () => {
            window.clearTimeout(announceTimer);
            announceTimer = window.setTimeout(() => {
                announcement.textContent = readout.textContent;
            }, ANNOUNCE_DELAY);
        },
        placeMarker: (placed) => {
            const { x, y, text } = placed ?? { x: NaN, y: NaN, text: '' };
            const { width, height } = size();
            const isInside = x >= 0 && y >= 0 && x <= width && y <= height;
            if (isInside) {
                marker.style.left = `${x}px`;
                marker.style.top = `${y}px`;
            }
            marker.hidden = !isInside;
            caption = isInside ? text : '';
            updateLine();
        },
        startProgress: () => {
            window.clearTimeout(progressTimer);
            progress.hidden = true;
            showProgress(0);
            progressTimer = window.setTimeout(() => {
                progress.hidden = false;
            }, PROGRESS_DELAY);
        },
        showProgress,
        stopProgress: () => {
            window.clearTimeout(progressTimer);
            progress.hidden = true;
        },
    };
}
