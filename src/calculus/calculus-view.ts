import { toLatex, toText } from '../core/calculus/notation.ts';
import {
    reportAntiderivative,
    reportDerivative,
    reportIntegral,
    reportTangent,
    type CalculusReport,
    type DerivativeOrder,
    type Fact,
} from '../core/calculus/reports.ts';
import { CalculatorError, toUserMessage } from '../core/errors.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, h, requireElement } from '../ui/dom.ts';
import { renderFormula } from '../ui/mathml.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import type { CalculusChart } from './graph.ts';

type OperationId = 'antiderivative' | 'first' | 'integral' | 'second' | 'tangent' | 'third';
type TabName = 'graph' | 'result' | 'steps';

interface Inputs {
    readonly expression: string;
    readonly position: string;
    readonly from: string;
    readonly to: string;
}

interface Operation {
    readonly id: OperationId;
    readonly label: string;
    readonly title: string;
    readonly run: (inputs: Inputs, ans: number | null) => CalculusReport;
}

interface HistoryEntry {
    readonly operation: Operation;
    readonly inputs: Inputs;
    readonly report: CalculusReport;
}

const MAX_HISTORY = 30;
const DEFAULTS = { position: '0', from: '0', to: '1' } as const;
const EMPTY_EXPRESSION = 'Bitte eine Funktion eingeben, z. B. x²·sin(x).';

const derive =
    (order: DerivativeOrder): Operation['run'] =>
    ({ expression }, ans) =>
        reportDerivative(expression, order, ans);

const OPERATIONS: readonly Operation[] = [
    { id: 'first', label: 'f′', title: 'Erste Ableitung', run: derive(1) },
    { id: 'second', label: 'f″', title: 'Zweite Ableitung', run: derive(2) },
    { id: 'third', label: 'f‴', title: 'Dritte Ableitung', run: derive(3) },
    {
        id: 'tangent',
        label: 'Tang.',
        title: 'Tangente und Normale bei x₀',
        run: ({ expression, position }, ans) => reportTangent(expression, position, ans),
    },
    {
        id: 'antiderivative',
        label: '∫ dx',
        title: 'Stammfunktion',
        run: ({ expression }, ans) => reportAntiderivative(expression, ans),
    },
    {
        id: 'integral',
        label: '∫ₐᵇ dx',
        title: 'Bestimmtes Integral von a bis b',
        run: ({ expression, from, to }, ans) => reportIntegral(expression, from, to, ans),
    },
];

const [FIRST_OPERATION] = OPERATIONS;

/** Bausteine, die auf dem Tastenfeld fehlen */
const INSERTIONS: readonly (readonly [label: string, value: string, title: string])[] = [
    ['sin', 'sin(', 'Sinus einfügen'],
    ['cos', 'cos(', 'Kosinus einfügen'],
    ['tan', 'tan(', 'Tangens einfügen'],
    ['eˣ', 'e^(', 'Exponentialfunktion einfügen'],
    ['|x|', '|', 'Betragsstrich einfügen'],
    ['∞', '∞', 'Unendlich einfügen'],
];

/** Einstieg für den leeren Zustand: je ein typischer Fall */
const EXAMPLES: readonly {
    readonly inputs: Partial<Inputs> & Pick<Inputs, 'expression'>;
    readonly operation: OperationId;
    readonly note: string;
}[] = [
    { inputs: { expression: 'x²·sin(3x)' }, operation: 'first', note: 'ableiten' },
    { inputs: { expression: '1/(2+cos(x))' }, operation: 'antiderivative', note: 'integrieren' },
    {
        inputs: { expression: 'e^(-x²)', from: '-∞', to: '∞' },
        operation: 'integral',
        note: 'von −∞ bis ∞',
    },
    { inputs: { expression: '√x', position: '4' }, operation: 'tangent', note: 'Tangente bei 4' },
];

const TABS: readonly (readonly [name: TabName, label: string])[] = [
    ['result', 'Ergebnis'],
    ['steps', 'Rechenweg'],
    ['graph', 'Graph'],
];

const TONE_LABELS: Readonly<Record<Fact['tone'], string>> = {
    neutral: '',
    proof: 'Bewiesen: ',
    warning: 'Achtung: ',
};

function renderFacts(facts: readonly Fact[]): HTMLElement {
    return h(
        'dl',
        { class: 'report-facts' },
        ...facts.flatMap(({ label, content, tone }) => [
            h(
                'dt',
                { class: `is-${tone}` },
                h(
                    'span',
                    { class: 'sr-only' },
                    label.startsWith('Bewiesen') ? '' : TONE_LABELS[tone],
                ),
                label,
            ),
            h('dd', {}, renderFormula(content)),
        ]),
    );
}

export function createCalculusView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view7', HTMLElement);
    const clipboard = createClipboard();
    let current: HistoryEntry | null = null;
    let history: readonly HistoryEntry[] = [];
    let last: Operation | undefined = FIRST_OPERATION;
    let chart: CalculusChart | null = null;
    /** Zählt die Ergebnisse, damit ein verspätet geladener Graph keinen neueren überschreibt. */
    let version = 0;

    const message = h('p', { class: 'report-message', role: 'alert', hidden: true });
    const announcement = h('p', { class: 'sr-only', role: 'status' });
    const showMessage = (content: string): void => {
        message.textContent = content;
        message.hidden = content === '';
    };

    // --- Eingaben ---

    const createField = (name: string, label: string, value = ''): HTMLInputElement =>
        h('input', {
            type: 'text',
            autocomplete: 'off',
            autocapitalize: 'none',
            spellcheck: 'false',
            value,
            'aria-label': label,
            [`data-calculus-${name}`]: true,
        });
    const expression = createField('expression', 'Funktionsterm f(x)');
    expression.placeholder = 'z. B. x²·sin(x)';
    const position = createField('position', 'Stelle x₀ der Tangente', DEFAULTS.position);
    const from = createField('from', 'Untere Grenze a', DEFAULTS.from);
    const to = createField('to', 'Obere Grenze b', DEFAULTS.to);
    let active = expression;

    const readInputs = (): Inputs => ({
        expression: expression.value,
        position: position.value,
        from: from.value,
        to: to.value,
    });
    const writeInputs = (inputs: Inputs): void => {
        expression.value = inputs.expression;
        position.value = inputs.position;
        from.value = inputs.from;
        to.value = inputs.to;
    };

    // --- Ausgabe ---

    const createPanel = (name: TabName): HTMLElement =>
        h('div', {
            id: `calculus-panel-${name}`,
            class: `report-panel ${name === 'graph' ? 'calculus-graph' : 'report-result'}`,
            role: 'tabpanel',
            'aria-labelledby': `calculus-tab-${name}`,
            ...(name !== 'graph' && { tabindex: 0 }),
        });
    const panels: Readonly<Record<TabName, HTMLElement>> = {
        result: createPanel('result'),
        steps: createPanel('steps'),
        graph: createPanel('graph'),
    };
    const tabs = TABS.map(([name, label]) =>
        button(
            label,
            () => {
                select(name);
            },
            {
                id: `calculus-tab-${name}`,
                role: 'tab',
                'aria-controls': `calculus-panel-${name}`,
            },
        ),
    );
    enableTabKeys(tabs);

    const drawGraph = async (): Promise<void> => {
        if (current === null || chart !== null) return;
        const { graph, result } = current.report;
        const requested = version;
        try {
            const { createCalculusChart } = await import('./graph.ts');
            if (requested !== version || panels.graph.hidden) return;
            const canvas = h('canvas', {
                role: 'img',
                'aria-label': `Graph zu ${toText(result)}`,
            });
            panels.graph.replaceChildren(h('div', { class: 'calculus-canvas' }, canvas));
            chart = createCalculusChart(canvas, graph);
        } catch (error) {
            panels.graph.replaceChildren(
                h('p', { class: 'report-empty' }, 'Der Graph konnte nicht geladen werden.'),
            );
            console.error('Graph konnte nicht geladen werden:', error);
        }
    };

    const select = (name: TabName): void => {
        const tab = tabs[TABS.findIndex(([candidate]) => candidate === name)];
        if (tab !== undefined) markSelectedTab(tabs, tab);
        for (const [candidate] of TABS) panels[candidate].hidden = candidate !== name;
        if (name === 'graph') void drawGraph();
    };

    const renderHistory = (): HTMLElement =>
        h(
            'details',
            { class: 'report-details' },
            h('summary', {}, `Verlauf (${history.length})`),
            h(
                'ul',
                {},
                ...history.map((entry) => {
                    const item = button('', () => {
                        writeInputs(entry.inputs);
                        last = entry.operation;
                        show(entry);
                    });
                    item.append(
                        h('span', {}, `${entry.report.title}  ${entry.inputs.expression}`),
                        h('strong', {}, toText(entry.report.result).split(' = ').at(-1) ?? ''),
                    );
                    return h('li', {}, item);
                }),
            ),
        );

    const renderExamples = (): HTMLElement =>
        h(
            'div',
            { class: 'report-examples' },
            h(
                'p',
                { class: 'report-empty' },
                'Gib unten eine Funktion ein oder starte mit einem Beispiel:',
            ),
            ...EXAMPLES.map(({ inputs, operation, note }) => {
                const item = button('', () => {
                    writeInputs({ ...readInputs(), ...inputs });
                    const chosen = findOperation(operation);
                    if (chosen !== undefined) run(chosen);
                });
                item.append(h('span', {}, inputs.expression), h('small', {}, note));
                return item;
            }),
        );

    const renderEmpty = (content: string): HTMLElement =>
        h('p', { class: 'report-empty' }, content);

    const render = (): void => {
        chart?.destroy();
        chart = null;
        version += 1;
        if (current === null) {
            panels.result.replaceChildren(renderExamples());
            panels.steps.replaceChildren(renderEmpty('Noch kein Rechenweg.'));
            panels.graph.replaceChildren(renderEmpty('Noch kein Graph.'));
            return;
        }
        const { result, facts, steps } = current.report;
        panels.result.replaceChildren(
            h('div', { class: 'calculus-result' }, renderFormula(result, 'formula is-result')),
            renderFacts(facts),
            h(
                'div',
                { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
                button('LaTeX', () => void clipboard.copy(toLatex(result)), {
                    title: 'Als LaTeX kopieren',
                }),
                button('Text', () => void clipboard.copy(toText(result)), {
                    title: 'Als Text kopieren',
                }),
                clipboard.feedback,
            ),
            renderHistory(),
        );
        panels.steps.replaceChildren(
            steps.length === 0
                ? renderEmpty('Zu diesem Ergebnis gibt es keinen Rechenweg.')
                : h(
                      'ol',
                      { class: 'report-steps' },
                      ...steps.map(({ rule, formula }) =>
                          h('li', {}, h('p', {}, rule), renderFormula(formula)),
                      ),
                  ),
        );
        panels.graph.replaceChildren();
        for (const panel of Object.values(panels)) panel.scrollTop = 0;
    };

    const show = (entry: HistoryEntry): void => {
        current = entry;
        showMessage('');
        render();
        select('result');
        announcement.textContent = toText(entry.report.result);
    };

    const run = (operation: Operation): void => {
        last = operation;
        const inputs = readInputs();
        try {
            if (inputs.expression.trim() === '') {
                throw new CalculatorError('input', EMPTY_EXPRESSION);
            }
            const report = operation.run(inputs, session.ans);
            const entry: HistoryEntry = { operation, inputs, report };
            history = [entry, ...history].slice(0, MAX_HISTORY);
            if (report.value !== null) session.ans = report.value;
            show(entry);
        } catch (error) {
            showMessage(toUserMessage(error));
        }
    };

    const findOperation = (id: OperationId): Operation | undefined =>
        OPERATIONS.find((operation) => operation.id === id);
    const runOnEnter = (field: HTMLInputElement, choose: () => Operation | undefined): void => {
        field.addEventListener('focus', () => {
            active = field;
        });
        field.addEventListener('input', () => {
            showMessage('');
        });
        field.addEventListener('keydown', (event) => {
            if (event.key !== 'Enter' || event.isComposing) return;
            const operation = choose();
            if (operation !== undefined) run(operation);
        });
    };
    runOnEnter(expression, () => last);
    runOnEnter(position, () => findOperation('tangent'));
    runOnEnter(from, () => findOperation('integral'));
    runOnEnter(to, () => findOperation('integral'));

    const controls = [
        h('label', { class: 'calculus-term' }, renderFormulaLabel(), expression),
        h(
            'div',
            { class: 'calculus-bounds' },
            h('label', {}, 'x₀', position),
            h('label', {}, 'a', from),
            h('label', {}, 'b', to),
        ),
        h(
            'div',
            { class: 'submenu-keys' },
            h(
                'div',
                { role: 'group', 'aria-label': 'Operationen' },
                ...OPERATIONS.map((operation) =>
                    button(
                        operation.label,
                        () => {
                            run(operation);
                        },
                        {
                            title: operation.title,
                            'aria-label': `${operation.title}: ${operation.label}`,
                            'data-calculus-operation': operation.id,
                        },
                    ),
                ),
            ),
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
                            'data-calculus-insert': value,
                        },
                    ),
                ),
            ),
        ),
    ];

    requireElement('#view7 > [role="status"]', HTMLElement).before(
        h(
            'div',
            {
                class: 'report-tabs',
                role: 'tablist',
                'aria-label': 'Ergebnis, Rechenweg und Graph',
            },
            ...tabs,
        ),
        message,
        ...Object.values(panels),
        announcement,
    );

    document.addEventListener('themechange', () => {
        chart?.destroy();
        chart = null;
        if (!panels.graph.hidden) void drawGraph();
    });

    const discard = (): void => {
        current = null;
        showMessage('');
        render();
        select('result');
    };
    discard();

    return {
        field: () => active,
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('is-stacked');
            submenu.hidden = false;
        },
        execute: () => {
            if (last !== undefined) run(last);
        },
        clear: discard,
        reset: () => {
            writeInputs({ expression: '', ...DEFAULTS });
            history = [];
            last = FIRST_OPERATION;
            active = expression;
            discard();
            root.scrollTop = 0;
        },
    };
}

function renderFormulaLabel(): HTMLElement {
    return h('span', { 'aria-hidden': 'true' }, 'f(x) =');
}
