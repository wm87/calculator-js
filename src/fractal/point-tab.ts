import { FRACTALS } from '../core/fractal/kinds.ts';
import type { Component } from '../core/fractal/nucleus.ts';
import type { PointReport } from '../core/fractal/point.ts';
import { homeOf } from '../core/fractal/region.ts';
import { button, h } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { renderEmpty, renderFacts } from '../ui/report.ts';
import { UNEXAMINED, type Mark } from './examiner.ts';
import type { PictureState } from './picture-state.ts';
import { drawOrbit, explainPoint, factsOf } from './point-panel.ts';
import type { ReferenceStore } from './reference-store.ts';
import { FractalRenderer } from './renderer.ts';
import type { WorkerPool } from './worker-pool.ts';

export interface PointTabHandlers {
    readonly mark: () => Mark | null;
    readonly isOpen: () => boolean;
    readonly onExamineCenter: () => void;
    readonly onOpenJulia: () => void;
    readonly onVisitCenter: (component: Component) => void;
}

export interface PointTab {
    readonly previewCanvas: HTMLCanvasElement;
    /** Baut den Reiter neu auf, sofern er offen ist. */
    readonly render: () => void;
    readonly renderPreview: () => void;
    /** Nach einer neuen Größe oder Auflösung wird die Vorschau neu gezeichnet. */
    readonly refit: () => void;
}

/** Messpunkte je Bildpunkt der Vorschau */
const SAMPLES = 4;

const readyReport = (mark: Mark | null): PointReport | null => {
    const report = mark?.report ?? null;
    return report === 'failed' ? null : report;
};

/** Reiter „Punkt“: Kennwerte, Rechenweg und die Julia-Menge mit der Bahn darin */
export function createPointTab(
    panel: HTMLElement,
    state: PictureState,
    pool: WorkerPool,
    references: ReferenceStore,
    handlers: PointTabHandlers,
): PointTab {
    const canvas = h('canvas', { class: 'fractal-preview', 'aria-hidden': 'true' });
    const frame = h('div', { class: 'fractal-preview-frame' }, canvas);
    const style = () => ({ palette: state.palette, shading: 'smooth' }) as const;
    const renderer = new FractalRenderer(canvas, pool, references, 'preview', style(), {
        onProgress: () => undefined,
        onDone: () => undefined,
        onFailure: (error) => {
            console.error('Vorschau fehlgeschlagen:', error);
        },
    });
    renderer.samples = SAMPLES;

    /** Julia-Menge zum Punkt; darin liegt auch seine Bahn. */
    const renderPreview = (): void => {
        const report = readyReport(handlers.mark());
        if (report === null || !handlers.isOpen()) return;
        const { plane, partner } = FRACTALS[report.fractal];
        const isParameter = plane === 'parameter';
        const fractal = isParameter ? partner : report.fractal;
        const region = homeOf(fractal);
        renderer.style = style();
        renderer.render({ fractal, region, seed: isParameter ? report.point : report.seed });
        frame.querySelector('svg')?.remove();
        frame.append(drawOrbit(report, region.span));
    };

    const renderActions = ({ component, fractal }: PointReport): HTMLElement[] => {
        const actions: HTMLElement[] = [];
        if (FRACTALS[fractal].plane === 'parameter') {
            actions.push(button('Julia-Menge öffnen', handlers.onOpenJulia));
        }
        if (component !== null) {
            const visit = (): void => {
                handlers.onVisitCenter(component);
            };
            actions.push(button('Zum Zentrum', visit));
        }
        return actions.length === 0 ? [] : [h('div', { class: 'fractal-actions' }, ...actions)];
    };
    const renderContent = (mark: Mark | null): HTMLElement[] => {
        if (mark === null) {
            const hint = renderEmpty(
                'Tippe im Bild auf einen Punkt. Hier stehen dann seine Bahn, seine Periode und der Beweis, ob er zur Menge gehört.',
            );
            const start = button('Bildmitte untersuchen', handlers.onExamineCenter);
            return [h('div', { class: 'report-examples' }, hint, start)];
        }
        if (mark.report === null) return [renderEmpty('Wird untersucht …')];
        const report = readyReport(mark);
        if (report === null) return [renderEmpty(`${UNEXAMINED} Bitte noch einmal markieren.`)];
        const facts = renderFacts(factsOf(report, mark.decimals));
        return [
            h('div', { class: 'fractal-point' }, frame, facts),
            ...renderActions(report),
            h('h2', {}, 'Rechenweg'),
            explainPoint(report),
        ];
    };

    return {
        previewCanvas: canvas,
        render: () => {
            if (!handlers.isOpen()) return;
            keepFocus(
                () => {
                    panel.replaceChildren(...renderContent(handlers.mark()));
                },
                () => panel,
            );
            renderPreview();
        },
        renderPreview,
        refit: () => {
            if (!renderer.isCurrent) renderPreview();
        },
    };
}
