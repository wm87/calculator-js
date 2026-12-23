import { toCsv } from '../core/csv.ts';
import { discuss, intersect, type Discussion } from '../core/curve/discussion.ts';
import {
    createPlotFunction,
    splitExpressions,
    type PlotFunction,
} from '../core/curve/plot-function.ts';
import {
    reportDiscussion,
    reportIntersections,
    rowToText,
    writeFunction,
    type ReportRow,
    type ReportSection,
} from '../core/curve/report.ts';
import { toText } from '../core/calculus/notation.ts';
import { valueOf } from '../core/calculus/numeric.ts';
import { parseConstant } from '../core/calculus/parse.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { formatNumber } from '../core/number-format.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, downloadCsv, downloadFile, h, requireElement } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { createPlotChart, type PlotChart, type PlotLayers, type PlotScene } from './chart.ts';

type TabName = 'discussion' | 'graph' | 'values';
type LayerName = keyof PlotLayers;

interface Range {
    readonly min: number;
    readonly max: number;
}

const DEFAULTS = { from: '-10', to: '10', position: '0' } as const;
const DISPLAY_DIGITS = 6;
const TABLE_ROWS = 20;
const EXPORT_ROWS = 400;
const PNG_NAME = 'graph.png';

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['graph', 'Graph'],
    ['discussion', 'Diskussion'],
    ['values', 'Werte'],
];

const LAYERS: readonly (readonly [name: LayerName, label: string, title: string])[] = [
    ['first', 'f′', 'Erste Ableitung zeichnen'],
    ['second', 'f″', 'Zweite Ableitung zeichnen'],
    ['tangent', 'Tang.', 'Tangente an der Stelle x zeichnen'],
];

/** Bausteine, die auf dem Tastenfeld fehlen */
const INSERTIONS: readonly (readonly [label: string, value: string, title: string])[] = [
    ['sin', 'sin(', 'Sinus einfügen'],
    ['cos', 'cos(', 'Kosinus einfügen'],
    ['tan', 'tan(', 'Tangens einfügen'],
    ['eˣ', 'e^(', 'Exponentialfunktion einfügen'],
    ['|x|', '|', 'Betragsstrich einfügen'],
    [';', '; ', 'Weitere Funktion anfügen'],
];

/** Einstieg für den leeren Zustand: je ein typischer Fall */
const EXAMPLES: readonly (readonly [source: string, from: string, to: string, note: string])[] = [
    ['x³ − 3x', '-3', '3', 'Extrema, Wendepunkt'],
    ['(x²+1)/(x−1)', '-6', '8', 'Pol, Asymptoten'],
    ['sin(x); cos(x)', '-2π', '2π', 'Schnittpunkte'],
    ['x·e^(−x)', '-1', '6', 'Verhalten für x → ∞'],
];

const format = (value: number): string =>
    Number.isNaN(value) ? 'undef' : formatNumber(value, DISPLAY_DIGITS);

/** Liest Grenzen und Stellen; auch `2π` und `√2` sind erlaubt. */
function readConstant(field: HTMLInputElement, name: string, ans: number | null): number {
    if (field.value.trim() === '') throw new CalculatorError('input', `${name} fehlt`);
    const value = valueOf(parseConstant(field.value, name, ans));
    if (!Number.isFinite(value)) throw new CalculatorError('input', `${name} ist keine Zahl`);
    return value;
}

export function createPlotView({ submenu, session }: ViewContext): View {
    const status = requireElement('#view3 > [role="status"]', HTMLElement);
    const clipboard = createClipboard();
    let functions: readonly PlotFunction[] = [];
    let discussions: readonly Discussion[] | null = null;
    let intersections: PlotScene['intersections'] = [];
    let range: Range = { min: -10, max: 10 };
    let layers: PlotLayers = { first: false, second: false, tangent: false };
    let position: number | null = null;
    let chart: PlotChart | null = null;
    /** Laufende Kurvendiskussion; eine neue Zeichnung bricht sie ab. */
    let pending: number | undefined;
    /** Stelle vor dem letzten Klick in den Graphen */
    let beforePick: string = DEFAULTS.position;

    // --- Eingaben ---

    const createField = (name: string, label: string, value = ''): HTMLInputElement =>
        h('input', {
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
            value,
            'aria-label': label,
            [`data-plot-${name}`]: true,
        });
    const expression = createField('expr', 'Funktionen, durch Semikolon getrennt');
    expression.placeholder = 'z. B. sin(x); x²/20';
    const minimum = createField('min', 'Intervall von', DEFAULTS.from);
    const maximum = createField('max', 'Intervall bis', DEFAULTS.to);
    const inspected = createField('inspect-x', 'Stelle x', DEFAULTS.position);
    let active = expression;

    // --- Reiter ---

    const canvas = h('canvas', { id: 'plot-canvas', role: 'img' });
    const inspection = h(
        'output',
        { class: 'plot-inspect-values', 'data-plot-inspect-out': true },
        '–',
    );
    const layerButtons = LAYERS.map(([name, label, title]) =>
        button(
            label,
            () => {
                layers = { ...layers, [name]: !layers[name] };
                updateLayers();
                draw();
                inspect();
            },
            { title, 'aria-label': `${title}: ${label}`, 'data-plot-layer': name },
        ),
    );
    const updateLayers = (): void => {
        LAYERS.forEach(([name], index) => {
            layerButtons[index]?.setAttribute('aria-pressed', String(layers[name]));
        });
    };

    const examples = h(
        'div',
        { class: 'report-examples' },
        h('p', { class: 'report-empty' }, 'Gib unten eine Funktion ein oder starte so:'),
        ...EXAMPLES.map(([source, from, to, note]) => {
            const item = button('', () => {
                expression.value = source;
                minimum.value = from;
                maximum.value = to;
                plot();
            });
            item.append(h('span', {}, source), h('small', {}, note));
            return item;
        }),
    );
    const body = h('div', { class: 'plot-body', 'data-plot-graph-body': true }, canvas);
    const toolbar = h(
        'div',
        { class: 'plot-toolbar' },
        h('label', { class: 'plot-inspect-x' }, 'x =', inspected),
        h(
            'div',
            { class: 'segmented', role: 'group', 'aria-label': 'Zusätzliche Kurven' },
            ...layerButtons,
        ),
        button('PNG', () => void exportImage(), {
            title: 'Graph als Bild speichern',
            'data-plot-export-png': true,
        }),
    );

    const createPanel = (name: TabName, ...children: readonly HTMLElement[]): HTMLElement =>
        h(
            'div',
            {
                id: `plot-panel-${name}`,
                class: `report-panel ${name === 'graph' ? 'plot-graph' : 'report-result'}`,
                role: 'tabpanel',
                'aria-labelledby': `plot-tab-${name}`,
                ...(name !== 'graph' && { tabindex: 0 }),
            },
            ...children,
        );
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        graph: createPanel('graph', examples, toolbar, inspection, body),
        discussion: createPanel('discussion'),
        values: createPanel('values'),
    };
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            {
                id: `plot-tab-${name}`,
                role: 'tab',
                'aria-controls': `plot-panel-${name}`,
            },
        ),
    );
    enableTabKeys(tabs);
    const select = (name: TabName): void => {
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
        if (name === 'graph') {
            chart?.resize();
            draw();
        }
    };

    const showStatus = (message: string): void => {
        status.textContent = message;
        status.hidden = message === '';
        expression.toggleAttribute('aria-invalid', message !== '');
    };

    // --- Graph ---

    const nameOf = (index: number): string => (functions.length > 1 ? `f${index + 1}` : 'f');

    const sceneOf = (): PlotScene => ({
        functions,
        discussions,
        intersections,
        interval: range,
        layers,
        position,
    });

    const draw = (): void => {
        if (functions.length === 0 || panels.graph.hidden) return;
        if (chart === null) chart = createPlotChart(canvas, sceneOf(), pick);
        else chart.show(sceneOf());
    };

    /** Übernimmt eine Stelle aus dem Graphen, gerundet auf die sichtbare Genauigkeit. */
    const pick = (x: number): void => {
        beforePick = inspected.value;
        inspected.value = formatNumber(x, 4);
        inspect();
        draw();
    };

    const inspect = (): void => {
        try {
            position = readConstant(inspected, 'x', session.ans);
        } catch {
            position = null;
        }
        const x = position;
        if (x === null || functions.length === 0) {
            inspection.textContent = '–';
            return;
        }
        inspection.textContent = functions
            .flatMap((plot, index) => {
                const values: [string, PlotFunction['value'], boolean][] = [
                    ['', plot.value, true],
                    ['′', plot.slope, layers.first || layers.tangent],
                    ['″', plot.curvature, layers.second],
                ];
                return values.flatMap(([prime, f, isShown]) =>
                    isShown ? [`${nameOf(index)}${prime}(${format(x)})=${format(f(x))}`] : [],
                );
            })
            .join(' · ');
    };

    // --- Diskussion ---

    const renderRow = ({ badge, label, content, approximation, note, x, tone }: ReportRow) => {
        const head =
            badge === null || x === null
                ? h('span', { class: `plot-label is-${tone}` }, label)
                : button(
                      badge,
                      () => {
                          inspected.value = formatNumber(x);
                          inspect();
                          select('graph');
                      },
                      {
                          class: 'plot-badge',
                          title: `${label} im Graphen zeigen`,
                          'aria-label': `${label} im Graphen zeigen: ${badge}`,
                          'data-plot-badge': badge,
                      },
                  );
        return h(
            'li',
            {},
            head,
            h(
                'div',
                {},
                renderFormula(content),
                ...(approximation === null
                    ? []
                    : [h('small', { class: 'plot-approximation' }, toText(approximation))]),
                ...(note === '' ? [] : [h('small', {}, note)]),
            ),
        );
    };

    const renderSection = ({ title, rows, empty }: ReportSection): HTMLElement =>
        h(
            'section',
            { class: 'plot-section' },
            h('h3', {}, title),
            rows.length === 0
                ? h('p', {}, empty)
                : h('ul', {}, ...rows.map((row) => renderRow(row))),
        );

    const renderDiscussion = (): void => {
        const { discussion: panel } = panels;
        if (functions.length === 0) {
            panel.replaceChildren(h('p', { class: 'report-empty' }, 'Noch keine Funktion.'));
            return;
        }
        if (discussions === null) {
            panel.replaceChildren(
                h('p', { class: 'report-empty', role: 'status' }, 'Kurvendiskussion läuft …'),
            );
            return;
        }
        const reports = discussions.map((discussion) => reportDiscussion(discussion));
        const pairs = functions.flatMap((a, first) =>
            functions.slice(first + 1).map((b, offset) => ({
                names: [nameOf(first), nameOf(first + 1 + offset)] as const,
                points: intersect(a, b, { from: range.min, to: range.max }),
            })),
        );
        intersections = pairs.flatMap(({ points }) =>
            (points ?? []).map(({ x, y }) => ({ x: x.value, y: y.value })),
        );
        const shared = pairs.length === 0 ? [] : [reportIntersections(pairs)];
        const headings = functions.map((plot, index) => writeFunction(plot, nameOf(index)));
        const copy = (): void => {
            const lines = [
                ...reports.flatMap((sections, index) => [
                    toText(headings[index] ?? { type: 'text', text: '' }),
                    ...sections.flatMap(({ title, rows, empty }) => [
                        '',
                        title,
                        ...(rows.length === 0 ? [empty] : rows.map(rowToText)),
                    ]),
                    '',
                ]),
                ...shared.flatMap(({ title, rows, empty }) => [
                    title,
                    ...(rows.length === 0 ? [empty] : rows.map(rowToText)),
                ]),
            ];
            void clipboard.copy(lines.join('\n').trim());
        };
        panel.replaceChildren(
            h(
                'div',
                { class: 'report-export' },
                h('span', {}, `Intervall [${format(range.min)}; ${format(range.max)}]`),
                button('Text kopieren', copy, { title: 'Ganze Diskussion als Text kopieren' }),
                clipboard.feedback,
            ),
            ...reports.map((sections, index) => {
                const heading = h(
                    'h2',
                    {},
                    renderFormula(headings[index] ?? { type: 'text', text: '' }),
                );
                heading.style.setProperty('--series', `var(--chart-${index + 1})`);
                return h(
                    'article',
                    { class: 'plot-discussion' },
                    heading,
                    ...sections.map(renderSection),
                );
            }),
            ...shared.map(renderSection),
        );
    };

    // --- Wertetabelle ---

    const rowsOf = (count: number): number[][] =>
        Array.from({ length: count + 1 }, (_, index) => {
            const x = range.min + ((range.max - range.min) * index) / count;
            return [x, ...functions.map((plot) => plot.value(x))];
        });

    const renderValues = (): void => {
        const { values: panel } = panels;
        if (functions.length === 0) {
            panel.replaceChildren(h('p', { class: 'report-empty' }, 'Noch keine Wertetabelle.'));
            return;
        }
        panel.replaceChildren(
            h(
                'div',
                { class: 'report-header' },
                h('h2', {}, 'Wertetabelle'),
                button('CSV', exportCsv, {
                    title: `${EXPORT_ROWS + 1} Zeilen als CSV speichern`,
                    'data-plot-export-csv': true,
                }),
            ),
            h(
                'table',
                { class: 'plot-values' },
                h(
                    'thead',
                    {},
                    h(
                        'tr',
                        {},
                        h('th', { scope: 'col' }, 'x'),
                        ...functions.map((_, index) =>
                            h('th', { scope: 'col' }, `${nameOf(index)}(x)`),
                        ),
                    ),
                ),
                h(
                    'tbody',
                    {},
                    ...rowsOf(TABLE_ROWS).map(([x = 0, ...values]) =>
                        h(
                            'tr',
                            {},
                            h('th', { scope: 'row' }, format(x)),
                            ...values.map((value) =>
                                h('td', {}, Number.isNaN(value) ? '–' : format(value)),
                            ),
                        ),
                    ),
                ),
            ),
        );
    };

    const exportCsv = (): void => {
        downloadCsv(
            toCsv([
                ['x', ...functions.map((_, index) => nameOf(index))],
                ...rowsOf(EXPORT_ROWS).map((values) =>
                    values.map((value) => (Number.isNaN(value) ? '' : formatNumber(value))),
                ),
            ]),
            'plot-data.csv',
        );
    };

    const exportImage = async (): Promise<void> => {
        const image = await chart?.toBlob();
        if (image !== null && image !== undefined) downloadFile(image, PNG_NAME);
    };

    // --- Ablauf ---

    const discard = (): void => {
        window.clearTimeout(pending);
        chart?.destroy();
        chart = null;
        functions = [];
        discussions = null;
        intersections = [];
    };

    const render = (): void => {
        const isEmpty = functions.length === 0;
        examples.hidden = !isEmpty;
        for (const element of [toolbar, inspection, body]) element.hidden = isEmpty;
        canvas.setAttribute(
            'aria-label',
            `Graph von ${functions.map(({ source }) => source).join(', ')}. Alle besonderen Punkte stehen unter „Diskussion“.`,
        );
        renderDiscussion();
        renderValues();
    };

    const readRange = (): Range => {
        const [min, max] = [
            readConstant(minimum, '„von“', session.ans),
            readConstant(maximum, '„bis“', session.ans),
        ];
        if (min >= max) {
            throw new CalculatorError(
                'input',
                'Intervall ungültig: „von“ muss kleiner als „bis“ sein',
            );
        }
        return { min, max };
    };

    const plot = (): void => {
        discard();
        try {
            const sources = splitExpressions(expression.value);
            if (sources.length === 0) {
                throw new CalculatorError('input', 'Bitte eine Funktion eingeben, z. B. sin(x).');
            }
            range = readRange();
            const { min, max } = range;
            const created = sources.map((source) => createPlotFunction(source, session.ans));
            const empty = created.find(({ value }) =>
                Array.from({ length: EXPORT_ROWS + 1 }, (_, index) =>
                    value(min + ((max - min) * index) / EXPORT_ROWS),
                ).every((y) => Number.isNaN(y)),
            );
            if (empty !== undefined) {
                throw new CalculatorError(
                    'domain',
                    `${empty.source} hat im Intervall keine reellen Werte.`,
                );
            }
            functions = created;
            showStatus('');
        } catch (error) {
            showStatus(toUserMessage(error));
        }
        inspect();
        render();
        select('graph');
        if (functions.length === 0) return;
        canvas.setAttribute('aria-busy', 'true');
        // Die Kurve erscheint sofort, die Kurvendiskussion ergänzt danach Punkte und Asymptoten.
        pending = window.setTimeout(() => {
            discussions = functions.map((f) => discuss(f, { from: range.min, to: range.max }));
            renderDiscussion();
            draw();
            canvas.setAttribute('aria-busy', 'false');
        });
    };

    const reset = (): void => {
        discard();
        expression.value = '';
        minimum.value = DEFAULTS.from;
        maximum.value = DEFAULTS.to;
        inspected.value = DEFAULTS.position;
        layers = { first: false, second: false, tangent: false };
        active = expression;
        updateLayers();
        showStatus('');
        inspect();
        render();
        select('graph');
    };

    const controls = [
        h(
            'div',
            { class: 'plot-term' },
            expression,
            button('Zeichnen', plot, { 'data-plot-show': true }),
        ),
        h(
            'div',
            { class: 'plot-range' },
            h('label', {}, 'von', minimum),
            h('label', {}, 'bis', maximum),
            button('Zoom 1:1', () => chart?.resetZoom(), {
                title: 'Ausschnitt zurücksetzen',
                'data-plot-zoom-reset': true,
            }),
        ),
        h(
            'div',
            { class: 'submenu-keys' },
            h(
                'div',
                { role: 'group', 'aria-label': 'Einfügen' },
                ...INSERTIONS.map(([label, value, title]) =>
                    button(
                        label,
                        () => {
                            insertText(active, value);
                        },
                        {
                            title,
                            'aria-label': `${title}: ${label}`,
                            'data-plot-insert': value.trim(),
                        },
                    ),
                ),
            ),
        ),
    ];

    status.before(
        h(
            'div',
            {
                class: 'report-tabs',
                role: 'tablist',
                'aria-label': 'Graph, Kurvendiskussion und Wertetabelle',
            },
            ...tabs,
        ),
        ...Object.values(panels),
    );

    inspected.addEventListener('input', () => {
        inspect();
        draw();
    });
    document.addEventListener('themechange', () => {
        chart?.destroy();
        chart = null;
        draw();
    });
    canvas.addEventListener('dblclick', () => {
        // Der erste Klick des Doppelklicks hat schon eine Stelle gewählt.
        inspected.value = beforePick;
        inspect();
        chart?.show(sceneOf());
        chart?.resetZoom();
    });
    for (const field of [expression, minimum, maximum]) {
        field.addEventListener('keydown', (event) => {
            if (event.key === 'Enter' && !event.isComposing) plot();
        });
    }
    for (const field of [expression, minimum, maximum, inspected]) {
        field.addEventListener('focus', () => {
            active = field;
        });
    }
    reset();

    return {
        // Das Feld für x gehört zum Graphen und ist ohne ihn nicht zu sehen.
        field: () => (active === inspected && panels.graph.hidden ? expression : active),
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
            draw();
        },
        execute: plot,
        clear: reset,
        reset,
    };
}
