import { toText } from '../core/calculus/notation.ts';
import type { CalculusReport } from '../core/calculus/reports.ts';
import { h } from '../ui/dom.ts';
import { renderEmpty } from '../ui/report.ts';
import type { CalculusChart } from './graph.ts';

const NOTHING_TO_DRAW =
    'Zu dieser Funktion gibt es kein Bild: Im Ausschnitt wurden keine darstellbaren Werte gefunden.';

const loadDrawing = async () => {
    const [{ createCalculusChart }, { sceneOf }] = await Promise.all([
        import('./graph.ts'),
        import('./scene.ts'),
    ]);
    return { createCalculusChart, sceneOf };
};

export interface GraphPanel {
    /** Merkt sich den Bericht, dessen Graph gezeigt werden soll; `null` leert den Bereich. */
    readonly set: (report: CalculusReport | null) => void;
    /** Zeichnet den Graphen, wenn der Bereich zu sehen ist und er noch fehlt. */
    readonly draw: () => Promise<void>;
}

/** Graph unter dem Ergebnis; Chart.js wird erst geladen, wenn ihn jemand sehen will. */
export function createGraphPanel(panel: HTMLElement): GraphPanel {
    let current: CalculusReport | null = null;
    let chart: CalculusChart | null = null;
    let drawing: Awaited<ReturnType<typeof loadDrawing>> | null = null;
    /** Zählt Berichte und Zeichnungen, damit ein verspätet geladener Graph keinen neueren überschreibt. */
    let version = 0;

    const isVisible = (): boolean => !panel.hidden;
    const discard = (): void => {
        chart?.destroy();
        chart = null;
    };

    const draw = async (): Promise<void> => {
        if (current === null || chart !== null || !isVisible()) return;
        const { graph, result } = current;
        version += 1;
        const requested = version;
        try {
            // Einmal geladen, zeichnet der Graph sofort neu: Beim Drucken wartet der Browser nicht.
            drawing ??= await loadDrawing();
            if (requested !== version || !isVisible()) return;
            const scene = drawing.sceneOf(graph);
            if (scene === null) {
                panel.replaceChildren(renderEmpty(NOTHING_TO_DRAW));
                return;
            }
            const canvas = h('canvas', {
                role: 'img',
                'aria-label': `Graph zu ${toText(result)}`,
            });
            panel.replaceChildren(h('div', { class: 'calculus-canvas' }, canvas));
            chart = drawing.createCalculusChart(canvas, scene);
        } catch (error) {
            console.error('Graph konnte nicht geladen werden:', error);
            // Inzwischen kann der Bereich leer sein oder einen neueren Graphen zeigen.
            if (requested !== version) return;
            panel.replaceChildren(renderEmpty('Der Graph konnte nicht geladen werden.'));
        }
    };

    document.addEventListener('themechange', () => {
        discard();
        void draw();
    });

    return {
        set: (report) => {
            discard();
            version += 1;
            current = report;
            panel.replaceChildren(...(report === null ? [renderEmpty('Noch kein Graph.')] : []));
        },
        draw,
    };
}
