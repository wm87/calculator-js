import { describeImage, percent, type RunReport } from '../core/fractal/image-facts.ts';
import type { Region } from '../core/fractal/region.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, downloadFile, h, setFlag } from '../ui/dom.ts';
import { renderEmpty, renderFacts } from '../ui/report.ts';
import type { PictureState } from './picture-state.ts';
import type { ProblemList } from './problems.ts';
import type { ExportedImage, FractalRenderer } from './renderer.ts';
import { createTargetForm } from './target-form.ts';

export interface DataTab {
    /** Feld, in das das Tastenfeld schreibt */
    readonly field: () => HTMLInputElement;
    readonly submit: () => void;
    /** Zeigt den Ausschnitt in den Zielfeldern und verwirft eigene Eingaben mit ihren Fehlern. */
    readonly fill: () => void;
    /** Wie `fill`, aber mit Strg+Z rückgängig zu machen. */
    readonly restore: () => void;
    /** Folgt dem Bild, lässt aber eigene Eingaben stehen. */
    readonly refresh: () => void;
    /** Beschreibt das fertige Bild; ohne Bericht ist es noch in Arbeit oder gescheitert. */
    readonly render: (report: RunReport | null) => void;
    /** Speichert das Bild, so wie es auf dem Bildschirm steht. */
    readonly save: () => Promise<void>;
    /** Bricht ab, was noch gespeichert werden soll. */
    readonly reset: () => void;
}

const LARGE_LABEL = 'Bild in 4K speichern';

/** Reiter „Daten“: Zielfelder, Link, großer Export und Kennzahlen des Bildes */
export function createDataTab(
    panel: HTMLElement,
    state: PictureState,
    renderer: FractalRenderer,
    problems: ProblemList,
    onTarget: (target: Region) => void,
): DataTab {
    const form = createTargetForm(problems, () => state.fractal, onTarget);
    const clipboard = createClipboard();
    const facts = h('div', {});

    /** Gilt für alle Exporte bis zum nächsten Ausschalten. */
    let exports = new AbortController();
    /** Speichert, was `draw` liefert; der Name gehört zum Bild, nicht zur gerade gewählten Menge. */
    const save = async (draw: () => Promise<ExportedImage>, suffix: string): Promise<void> => {
        const { signal } = exports;
        problems.set('export', '');
        try {
            const { blob, scene } = await draw();
            if (!signal.aborted) downloadFile(blob, `fraktal-${scene.fractal}${suffix}.png`);
        } catch (error) {
            if (signal.aborted) return;
            problems.set('export', 'Das Bild konnte nicht gespeichert werden.');
            console.error('Export fehlgeschlagen:', error);
        }
    };
    const releaseLarge = (): void => {
        setFlag(largeButton, 'aria-disabled', false);
        largeButton.textContent = LARGE_LABEL;
    };
    const saveLarge = async (): Promise<void> => {
        if (largeButton.hasAttribute('aria-disabled')) return;
        const { signal } = exports;
        // Mit `disabled` verlöre die Taste den Fokus.
        setFlag(largeButton, 'aria-disabled', true);
        const showProgress = (share: number): void => {
            largeButton.textContent = `4K: ${percent(share)}`;
        };
        await save(() => renderer.toLargePng(showProgress, signal), '-4k');
        // Nach einem Abbruch ist die Taste schon frei und zeigt vielleicht den nächsten Export.
        if (!signal.aborted) releaseLarge();
    };
    const largeButton = button(LARGE_LABEL, () => void saveLarge(), {
        'data-fractal-large': true,
    });
    const copyLink = (): void => {
        const { origin, pathname } = location;
        void clipboard.copy(`${origin}${pathname}#frac?${state.address}`);
    };
    panel.append(
        form.element,
        h(
            'div',
            { class: 'fractal-actions' },
            button('Link kopieren', copyLink, { 'data-fractal-link': true }),
            largeButton,
            clipboard.feedback,
        ),
        facts,
    );

    const shown = (): [region: Region, zoom: number] => [state.region, state.zoom];
    return {
        field: form.field,
        submit: form.submit,
        fill: () => {
            form.fill(...shown());
        },
        restore: () => {
            form.restore(...shown());
        },
        refresh: () => {
            form.refresh(...shown());
        },
        render: (report) => {
            const { run } = renderer;
            const values = run?.values ?? null;
            if (run === null || values === null || report === null) {
                const hasFailed = run !== null && run.error !== null;
                const text = hasFailed
                    ? 'Zu diesem Bild gibt es keine Daten.'
                    : 'Das Bild wird berechnet …';
                facts.replaceChildren(renderEmpty(text));
                return;
            }
            facts.replaceChildren(renderFacts(describeImage(values, run.scene, run.size, report)));
        },
        save: () => save(() => renderer.toPng(), ''),
        reset: () => {
            exports.abort();
            exports = new AbortController();
            releaseLarge();
        },
    };
}
