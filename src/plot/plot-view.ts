import { toCsv } from '../core/csv.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { describeWithAns } from '../core/expression/ans.ts';
import { formatNumber, parseDecimal } from '../core/number-format.ts';
import {
    analyzePlot,
    createPlotFunction,
    parsePlotExpressions,
    type PlotAnalysis,
    type PlotFunction,
} from '../core/plot-analysis.ts';
import { button, downloadCsv, h, requireElement } from '../ui/dom.ts';
import type { View, ViewContext } from '../views/view.ts';
import { renderAnalysis } from './analysis-table.ts';
import { createPlotChart, type PlotChart } from './chart.ts';

type Tab = 'extrema' | 'graph';

const SAMPLES = 360;
const DEFAULT_MIN = '-10';
const DEFAULT_MAX = '10';

const format = (value: number): string => formatNumber(value, 6);

export function createPlotView({ submenu, session }: ViewContext): View {
    const status = requireElement('#view3 > [role="status"]', HTMLElement);
    let analyses: readonly PlotAnalysis[] = [];
    let functions: readonly PlotFunction[] = [];
    let chart: PlotChart | null = null;

    const canvas = h('canvas', {
        id: 'plot-canvas',
        role: 'img',
        'aria-label': 'Funktionsgraph. Die Werte stehen unter „Extremwerte“ als Tabelle bereit.',
    });
    const graph = h('div', { class: 'plot-body', 'data-plot-graph-body': true }, canvas);
    const table = h('div', {
        class: 'plot-extrema-view',
        'data-plot-extrema-view': true,
        role: 'region',
        'aria-label': 'Kurvendiskussion',
        tabindex: 0,
        hidden: true,
    });

    const inspected = h('input', {
        type: 'number',
        step: 'any',
        value: 0,
        'data-plot-inspect-x': true,
    });
    const inspection = h(
        'output',
        { class: 'plot-inspect-values', 'data-plot-inspect-out': true },
        '–',
    );

    const expression = h('input', {
        type: 'text',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'z. B. sin(x); cos(x)',
        'aria-label': 'Funktionskurve',
        'data-plot-expr': true,
    });
    const minimum = h('input', {
        type: 'number',
        step: 'any',
        value: DEFAULT_MIN,
        'aria-label': 'Intervall Start',
        'data-plot-min': true,
    });
    const maximum = h('input', {
        type: 'number',
        step: 'any',
        value: DEFAULT_MAX,
        'aria-label': 'Intervall Ende',
        'data-plot-max': true,
    });

    const showStatus = (message: string): void => {
        status.textContent = message;
        status.hidden = message === '';
        expression.toggleAttribute('aria-invalid', message !== '');
    };

    const inspect = (): void => {
        const x = parseDecimal(inspected.value);
        inspection.textContent =
            x === null || functions.length === 0
                ? '–'
                : functions
                      .map((f, index) => {
                          const y = f(x);
                          return `f${index + 1}(${format(x)})=${y === null ? 'undef' : format(y)}`;
                      })
                      .join(' · ');
    };

    const renderTable = (): void => {
        table.replaceChildren(
            ...renderAnalysis(analyses, (x) => {
                inspected.value = String(x);
                inspect();
            }),
        );
    };

    const selectTab = (tab: Tab): void => {
        graph.hidden = tab !== 'graph';
        table.hidden = tab !== 'extrema';
        for (const element of tabButtons) {
            element.setAttribute('aria-pressed', String(element.dataset['plotSwitch'] === tab));
        }
        if (tab === 'graph') chart?.resize();
    };

    const tabButtons = (
        [
            ['graph', 'Graph'],
            ['extrema', 'Extremwerte'],
        ] as const
    ).map(([tab, label]) =>
        button(
            label,
            () => {
                selectTab(tab);
            },
            { 'data-plot-switch': tab },
        ),
    );

    const discard = (): void => {
        chart?.destroy();
        chart = null;
        analyses = [];
        functions = [];
    };

    const plot = (tab: Tab): void => {
        discard();
        try {
            const expressions = parsePlotExpressions(
                describeWithAns(expression.value, session.ans),
            );
            if (expressions.length === 0) {
                throw new CalculatorError('input', 'Bitte eine Funktion eingeben, z. B. sin(x).');
            }
            const interval = {
                min: parseDecimal(minimum.value) ?? NaN,
                max: parseDecimal(maximum.value) ?? NaN,
            };
            analyses = expressions.map((source) =>
                analyzePlot(source, interval.min, interval.max, SAMPLES),
            );
            const empty = analyses.find((analysis) => analysis.minimum === null);
            if (empty !== undefined) {
                throw new CalculatorError(
                    'domain',
                    `${empty.expression} hat im Intervall keine reellen Werte.`,
                );
            }
            functions = expressions.map(createPlotFunction);
            selectTab(tab);
            chart = createPlotChart(canvas, analyses, interval, tab === 'extrema');
            showStatus('');
        } catch (error) {
            discard();
            showStatus(toUserMessage(error));
            expression.focus();
        }
        inspect();
        renderTable();
    };

    const reset = (): void => {
        discard();
        expression.value = '';
        minimum.value = DEFAULT_MIN;
        maximum.value = DEFAULT_MAX;
        inspected.value = '0';
        showStatus('');
        selectTab('graph');
        inspect();
        renderTable();
    };

    const exportCsv = (): void => {
        const first = analyses[0];
        if (first === undefined) return;
        downloadCsv(
            toCsv([
                ['x', ...analyses.map((_, index) => `f_${index + 1}`)],
                ...first.samples.map(({ x }, row) => [
                    formatNumber(x),
                    ...analyses.map(({ samples }) => {
                        const y = samples[row]?.y ?? null;
                        return y === null ? '' : formatNumber(y);
                    }),
                ]),
            ]),
            'plot-data.csv',
        );
    };

    const controls = [
        expression,
        button(
            'Show',
            () => {
                plot('graph');
            },
            { 'data-plot-show': true },
        ),
        button('Res', reset, { 'data-plot-reset': true, 'aria-label': 'Res – Plot zurücksetzen' }),
        h(
            'div',
            { class: 'plot-range' },
            h('label', {}, 'von ', minimum),
            h('label', {}, 'bis ', maximum),
        ),
        button(
            'Extremwerte',
            () => {
                plot('extrema');
            },
            { 'data-plot-analyse': true },
        ),
    ];

    status.before(
        h(
            'div',
            { class: 'plot-top-bar' },
            h('label', { class: 'plot-inspect-x' }, 'x=', inspected),
            h(
                'div',
                { class: 'plot-top-right' },
                h(
                    'div',
                    { class: 'segmented', role: 'group', 'aria-label': 'Plot-Ansicht' },
                    ...tabButtons,
                ),
                button('CSV', exportCsv, {
                    class: 'plot-csv-btn',
                    'data-plot-export-csv': true,
                    'aria-label': 'Werte als CSV exportieren',
                }),
            ),
        ),
        inspection,
        graph,
        table,
    );

    inspected.addEventListener('input', inspect);
    canvas.addEventListener('dblclick', () => chart?.resetZoom());
    for (const field of [expression, minimum, maximum]) {
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') plot('graph');
        });
    }
    selectTab('graph');
    renderTable();

    return {
        field: () => expression,
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('plot-submenu');
            submenu.hidden = false;
        },
        execute: () => {
            plot('graph');
        },
        clear: reset,
        reset,
    };
}
