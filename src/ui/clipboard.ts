import { h } from './dom.ts';

const FEEDBACK_MS = 2000;

export interface Clipboard {
    /** Kurze Rückmeldung, die zugleich sichtbar ist und vorgelesen wird. */
    readonly feedback: HTMLElement;
    readonly copy: (text: string) => Promise<void>;
}

export function createClipboard(): Clipboard {
    const feedback = h('span', { class: 'copy-feedback', role: 'status' });
    let timer: number | undefined;

    const report = (message: string): void => {
        clearTimeout(timer);
        feedback.textContent = '';
        // Erst im nächsten Bild füllen, sonst wird eine wiederholte Meldung nicht vorgelesen.
        requestAnimationFrame(() => {
            feedback.textContent = message;
        });
        timer = window.setTimeout(() => {
            feedback.textContent = '';
        }, FEEDBACK_MS);
    };

    return {
        feedback,
        copy: async (text) => {
            try {
                await navigator.clipboard.writeText(text);
                report('Kopiert');
            } catch {
                report('Kopieren nicht erlaubt');
            }
        },
    };
}
