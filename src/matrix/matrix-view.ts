import { toCsv } from '../core/csv.ts';
import { toUserMessage } from '../core/errors.ts';
import {
    evaluate,
    parseEntry,
    type Report,
    type Scope,
    type Value,
} from '../core/matrix/evaluate.ts';
import type { Matrix } from '../core/matrix/field.ts';
import { reportToCells, reportToLatex, type NumberStyle } from '../core/matrix/format.ts';
import { fromNumber } from '../core/matrix/rational.ts';
import { MATRIX_NAMES, type MatrixName } from '../core/matrix/syntax.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, downloadCsv, h, requireElement } from '../ui/dom.ts';
import { enableTabKeys, markSelectedTab } from '../ui/tabs.ts';
import { insertText, setText } from '../ui/text-field.ts';
import type { View, ViewContext } from '../views/view.ts';
import { renderReport, summarize } from './report-view.ts';
import { MatrixSheet } from './sheet.ts';

type TabName = MatrixName | 'result';

interface HistoryEntry {
    readonly source: string;
    readonly report: Report;
}

interface Operation {
    readonly id: string;
    readonly title: string;
    readonly label: (name: MatrixName, next: MatrixName) => string;
    readonly source: (name: MatrixName, next: MatrixName) => string;
}

const MAX_HISTORY = 30;
/** Tabellenkalkulationen erwarten das Dezimalzeichen der eingestellten Sprache. */
const DECIMAL_SEPARATOR =
    new Intl.NumberFormat(navigator.language)
        .formatToParts(1.5)
        .find(({ type }) => type === 'decimal')?.value ?? '.';
const EMPTY_EXPRESSION = 'Bitte einen Ausdruck eingeben, z. B. 2A + B⁻¹.';

const OPERATIONS: readonly Operation[] = [
    { id: 'det', title: 'Determinante', label: (n) => `det ${n}`, source: (n) => `det(${n})` },
    { id: 'inverse', title: 'Inverse', label: (n) => `${n}⁻¹`, source: (n) => `${n}⁻¹` },
    { id: 'transpose', title: 'Transponierte', label: (n) => `${n}ᵀ`, source: (n) => `${n}ᵀ` },
    { id: 'rank', title: 'Rang', label: (n) => `rg ${n}`, source: (n) => `rg(${n})` },
    { id: 'trace', title: 'Spur', label: (n) => `sp ${n}`, source: (n) => `sp(${n})` },
    {
        id: 'solve',
        title: 'Gleichungssystem lösen',
        label: (n, next) => `${n}·x=${next}`,
        source: (n, next) => `solve(${n}, ${next})`,
    },
    {
        id: 'rref',
        title: 'Reduzierte Zeilenstufenform',
        label: () => 'RREF',
        source: (n) => `RREF(${n})`,
    },
    { id: 'kernel', title: 'Kern', label: () => 'Kern', source: (n) => `Kern(${n})` },
    { id: 'lu', title: 'LU-Zerlegung', label: () => 'LU', source: (n) => `LU(${n})` },
    { id: 'qr', title: 'QR-Zerlegung', label: () => 'QR', source: (n) => `QR(${n})` },
    {
        id: 'eigen',
        title: 'Eigenwerte und Eigenvektoren',
        label: () => 'λ, v',
        source: (n) => `eig(${n})`,
    },
    {
        id: 'condition',
        title: 'Konditionszahl',
        label: () => 'cond',
        source: (n) => `cond(${n})`,
    },
];

function nextName(name: MatrixName): MatrixName {
    return MATRIX_NAMES[(MATRIX_NAMES.indexOf(name) + 1) % MATRIX_NAMES.length] ?? 'A';
}

export function createMatrixView({ submenu, session }: ViewContext): View {
    const root = requireElement('#view1', HTMLElement);
    const clipboard = createClipboard();

    let selected: TabName = 'A';
    let activeName: MatrixName = 'A';
    let isExpressionActive = false;
    let style: NumberStyle = 'fraction';
    let current: Report | null = null;
    let ans: Value | null = null;
    let history: readonly HistoryEntry[] = [];
    let recalled: number | null = null;

    const message = h('p', { class: 'matrix-message', role: 'alert', hidden: true });
    const announcement = h('p', { class: 'sr-only', role: 'status' });
    const showMessage = (text: string): void => {
        message.textContent = text;
        message.hidden = text === '';
    };

    const sheets = Object.fromEntries(
        MATRIX_NAMES.map((name) => [
            name,
            new MatrixSheet(name, {
                parse: (source) => parseEntry(source, session.angleUnit),
                onResize: () => {
                    updateTabs();
                },
                onFocus: () => {
                    isExpressionActive = false;
                },
                onMessage: showMessage,
            }),
        ]),
    ) as Record<MatrixName, MatrixSheet>;

    const resultPanel = h('div', {
        id: 'matrix-panel-result',
        class: 'matrix-panel matrix-result',
        role: 'tabpanel',
        'aria-labelledby': 'matrix-tab-result',
        tabindex: 0,
    });

    const createTab = (name: TabName): HTMLButtonElement =>
        button(
            '',
            () => {
                showMessage('');
                select(name);
            },
            {
                id: `matrix-tab-${name}`,
                role: 'tab',
                'aria-controls': `matrix-panel-${name}`,
            },
        );
    const tabs = new Map<TabName, HTMLButtonElement>(
        ([...MATRIX_NAMES, 'result'] as const).map((name) => [name, createTab(name)]),
    );
    enableTabKeys([...tabs.values()]);

    const updateTabs = (): void => {
        for (const name of MATRIX_NAMES) {
            tabs.get(name)?.replaceChildren(name, h('small', {}, sheets[name].size));
        }
        tabs.get('result')?.replaceChildren('Ergebnis');
    };

    const operationButtons = OPERATIONS.map(({ id, title, source }) =>
        button(
            '',
            () => {
                const expressionText = source(activeName, nextName(activeName));
                expression.value = expressionText;
                compute(expressionText);
            },
            { title, 'data-matrix-operation': id },
        ),
    );

    const select = (name: TabName): void => {
        selected = name;
        if (name !== 'result') activeName = name;
        isExpressionActive = name === 'result';
        const tab = tabs.get(name);
        if (tab !== undefined) markSelectedTab([...tabs.values()], tab);
        for (const sheet of Object.values(sheets)) sheet.panel.hidden = sheet.name !== name;
        resultPanel.hidden = name !== 'result';
        OPERATIONS.forEach(({ title, label }, index) => {
            const element = operationButtons[index];
            if (element === undefined) return;
            element.textContent = label(activeName, nextName(activeName));
            element.setAttribute('aria-label', `${title}: ${element.textContent} (${activeName})`);
        });
    };

    const expression = h('input', {
        type: 'text',
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'z. B. 2A·B⁻¹ + E',
        'aria-label': 'Matrix-Ausdruck',
        'data-matrix-expression': true,
    });

    const scope: Scope = {
        get ans(): Value | null {
            if (ans !== null || session.ans === null) return ans;
            return { type: 'scalar', value: fromNumber(session.ans) };
        },
        matrix: (name) => {
            try {
                return sheets[name].read();
            } catch (error) {
                // Die fehlerhafte Zelle soll sichtbar sein, bevor die Meldung erscheint.
                select(name);
                throw error;
            }
        },
    };

    const show = (report: Report): void => {
        current = report;
        showMessage('');
        renderResult();
        select('result');
        resultPanel.scrollTop = 0;
        announcement.textContent = `${report.label}: ${summarize(report, style)}`;
    };

    const compute = (source: string): void => {
        recalled = null;
        if (source.trim() === '') {
            showMessage(EMPTY_EXPRESSION);
            return;
        }
        try {
            const report = evaluate(source, scope);
            history = [{ source, report }, ...history].slice(0, MAX_HISTORY);
            ans = report.value ?? ans;
            show(report);
        } catch (error) {
            showMessage(toUserMessage(error));
        }
    };

    const store = (name: MatrixName, rows: Matrix): void => {
        sheets[name].write(rows);
        select(name);
        announcement.textContent = `In ${name} gespeichert`;
    };

    const styleButtons = (
        [
            ['fraction', 'Bruch'],
            ['decimal', 'Dezimal'],
        ] as const
    ).map(([value, label]) =>
        button(
            label,
            () => {
                style = value;
                renderResult();
            },
            { 'data-matrix-style': value },
        ),
    );
    const title = h('h2', {});
    const content = h('div', { class: 'matrix-content' });
    const historyDetails = h('details', { class: 'matrix-details' });
    const exportButtons = [
        button(
            'Tabelle',
            () => {
                if (current === null) return;
                const cells = reportToCells(current).map((row) =>
                    row.map((cell) => cell.replace('.', DECIMAL_SEPARATOR)).join('\t'),
                );
                void clipboard.copy(cells.join('\n'));
            },
            { title: 'Für Tabellenkalkulationen kopieren' },
        ),
        button(
            'LaTeX',
            () => {
                if (current !== null) void clipboard.copy(reportToLatex(current, style));
            },
            { title: 'Als LaTeX kopieren' },
        ),
        button(
            'CSV',
            () => {
                if (current === null) return;
                downloadCsv(toCsv(reportToCells(current)), 'matrix-ergebnis.csv');
            },
            { title: 'Als CSV-Datei speichern' },
        ),
    ];
    const resultBody = [
        h(
            'div',
            { class: 'matrix-header' },
            title,
            h(
                'div',
                { class: 'segmented', role: 'group', 'aria-label': 'Zahlendarstellung' },
                ...styleButtons,
            ),
        ),
        content,
        h(
            'div',
            { class: 'matrix-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
            ...exportButtons,
            clipboard.feedback,
        ),
        historyDetails,
    ];

    const renderHistory = (): void => {
        historyDetails.replaceChildren(
            h('summary', {}, `Verlauf (${history.length})`),
            h(
                'ul',
                {},
                ...history.map(({ source, report }) => {
                    const item = button('', () => {
                        expression.value = source;
                        show(report);
                    });
                    item.append(
                        h('span', {}, report.label),
                        h('strong', {}, summarize(report, style)),
                    );
                    return h('li', {}, item);
                }),
            ),
        );
    };

    const renderResult = (): void => {
        for (const element of styleButtons) {
            element.setAttribute('aria-pressed', String(element.dataset['matrixStyle'] === style));
        }
        if (current === null) {
            resultPanel.replaceChildren(
                h(
                    'p',
                    { class: 'matrix-empty' },
                    'Noch kein Ergebnis. Wähle unten eine Operation oder gib einen Ausdruck ein.',
                ),
            );
            return;
        }
        // Aufgeklappte Abschnitte bleiben beim Wechsel der Darstellung offen.
        const wasOpen = content.querySelector('details')?.open ?? false;
        title.textContent = current.label;
        content.replaceChildren(...renderReport(current, style, store));
        const derivation = content.querySelector('details');
        if (derivation !== null) derivation.open = wasOpen;
        renderHistory();
        if (!resultPanel.contains(title)) resultPanel.replaceChildren(...resultBody);
    };

    expression.addEventListener('focus', () => {
        isExpressionActive = true;
    });
    expression.addEventListener('input', () => {
        recalled = null;
        showMessage('');
    });
    expression.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
            compute(expression.value);
            return;
        }
        const step = { ArrowUp: 1, ArrowDown: -1 }[event.key];
        if (step === undefined || history.length === 0) return;
        event.preventDefault();
        const index = Math.min(history.length - 1, (recalled ?? -1) + step);
        setText(expression, history[index]?.source ?? '');
        recalled = index < 0 ? null : index;
    });

    const nameKeys = [...MATRIX_NAMES, 'E'].map((name) =>
        button(
            name,
            () => {
                isExpressionActive = true;
                insertText(expression, name);
            },
            {
                class: 'matrix-name-key',
                title: name === 'E' ? 'Einheitsmatrix einfügen' : `Matrix ${name} einfügen`,
            },
        ),
    );
    const controls = [
        h('div', { class: 'matrix-expression' }, expression, ...nameKeys),
        h(
            'div',
            { class: 'matrix-operations', role: 'group', 'aria-label': 'Operationen' },
            ...operationButtons,
        ),
    ];

    requireElement('#view1 > [role="status"]', HTMLElement).before(
        h(
            'div',
            { class: 'matrix-tabs', role: 'tablist', 'aria-label': 'Matrizen und Ergebnis' },
            ...tabs.values(),
        ),
        message,
        ...Object.values(sheets).map(({ panel }) => panel),
        resultPanel,
        announcement,
    );

    const discardResult = (): void => {
        current = null;
        showMessage('');
        renderResult();
        select(activeName);
    };

    updateTabs();
    discardResult();

    return {
        field: () => (isExpressionActive ? expression : sheets[activeName].cell),
        activate: () => {
            submenu.replaceChildren(...controls);
            submenu.classList.add('matrix-submenu');
            submenu.hidden = false;
        },
        // Beim Ausfüllen einer Matrix führt „=“ zur nächsten Zelle, sonst wird gerechnet.
        execute: () => {
            if (isExpressionActive) compute(expression.value);
            else sheets[activeName].advance();
        },
        clear: () => {
            if (selected === 'result') discardResult();
            else showMessage('');
        },
        reset: () => {
            for (const sheet of Object.values(sheets)) sheet.reset();
            history = [];
            ans = null;
            style = 'fraction';
            expression.value = '';
            activeName = 'A';
            discardResult();
            root.scrollTop = 0;
        },
    };
}
