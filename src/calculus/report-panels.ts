import { toText } from '../core/calculus/notation.ts';
import type { CalculusReport } from '../core/calculus/reports.ts';
import { h } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import {
    createReportMessage,
    createTabbedReport,
    renderEmpty,
    renderExamples,
    renderHistory,
} from '../ui/report.ts';
import { createGraphPanel } from './graph-panel.ts';
import { EXAMPLES, outcomeOf, titleOf, type HistoryEntry } from './operations.ts';
import { createResultRenderer, renderReportSteps } from './output.ts';

interface Events {
    readonly onExample: (example: (typeof EXAMPLES)[number]) => void;
    readonly onRecall: (entry: HistoryEntry) => void;
}

/** Anzeige von ANA: die Reiter mit Ergebnis, Rechenweg und Graph, Meldung und Ansage */
export interface ReportPanels {
    readonly elements: readonly HTMLElement[];
    readonly showMessage: (message: string) => void;
    /** Zeigt einen Bericht; `null` steht für den leeren Zustand mit den Beispielen. */
    readonly show: (report: CalculusReport | null, history: readonly HistoryEntry[]) => void;
}

export function createReportPanels({ onExample, onRecall }: Events): ReportPanels {
    const message = createReportMessage();
    const announcement = h('p', { class: 'sr-only', role: 'status' });
    const { tablist, tabs, panels, select } = createTabbedReport(
        'calculus',
        'Ergebnis, Rechenweg und Graph',
        [
            { name: 'result', label: 'Ergebnis' },
            { name: 'steps', label: 'Rechenweg' },
            { name: 'graph', label: 'Graph', className: 'report-panel calculus-graph' },
        ],
        (name) => {
            if (name === 'graph') void graph.draw();
        },
    );
    const graph = createGraphPanel(panels.graph);
    const renderResult = createResultRenderer();
    const historyOf = (entries: readonly HistoryEntry[]): readonly HTMLElement[] =>
        renderHistory(
            entries.map((entry, index) => ({
                title: titleOf(entry),
                result: outcomeOf(entry),
                onChoose: () => {
                    keepFocus(
                        () => {
                            onRecall(entry);
                        },
                        () =>
                            panels.result.querySelectorAll<HTMLElement>('.report-history button')[
                                index
                            ],
                    );
                },
            })),
        );

    const examples = renderExamples(
        'Gib eine Funktion ein oder starte mit einem Beispiel:',
        EXAMPLES.map((example) => ({
            source: example.inputs.expression,
            note: example.note,
            onChoose: () => {
                keepFocus(
                    () => {
                        onExample(example);
                    },
                    () => tabs.result,
                );
            },
        })),
    );

    const fill = (report: CalculusReport | null, history: readonly HistoryEntry[]): void => {
        graph.set(report);
        if (report === null) {
            panels.result.replaceChildren(examples);
            panels.steps.replaceChildren(renderEmpty('Noch kein Rechenweg.'));
            return;
        }
        panels.result.replaceChildren(...renderResult(report), ...historyOf(history));
        panels.steps.replaceChildren(renderReportSteps(report));
        for (const panel of Object.values(panels)) panel.scrollTop = 0;
    };

    return {
        elements: [tablist, message.element, ...Object.values(panels), announcement],
        showMessage: message.show,
        show: (report, history) => {
            message.show('');
            fill(report, history);
            select('result');
            // Unsichtbar bliebe ein gelöschtes Ergebnis sonst für den Lesecursor stehen.
            announcement.textContent = report === null ? '' : toText(report.result);
        },
    };
}
