import type { Matrix } from '../core/matrix/field.ts';
import { reportToCells, reportToLatex, type NumberStyle } from '../core/matrix/format.ts';
import type { MatrixName } from '../core/matrix/syntax.ts';
import { createClipboard } from '../ui/clipboard.ts';
import { button, decimalSeparator, downloadCsv, h, setFlag } from '../ui/dom.ts';
import { wrapLike } from '../ui/formula-copy.ts';
import { renderEmpty, renderHistory } from '../ui/report.ts';
import { describeChanges, titleOf, writeChanged, type HistoryEntry, type Inputs } from './entry.ts';
import { renderReport, summarize } from './report-view.ts';

/** In zwei Spalten stehen die Operationen rechts, sonst darunter; der Text gilt für beides. */
const EMPTY = 'Noch kein Ergebnis. Wähle eine Operation oder gib einen Ausdruck ein.';

const STYLES: readonly (readonly [NumberStyle, string])[] = [
    ['fraction', 'Bruch'],
    ['decimal', 'Dezimal'],
];

/** Komplexe Zahlen haben zwei Dezimalzeichen; der Punkt am Satzende ist keines. */
const writeDecimalSeparator = (cell: string): string =>
    cell.replace(/(\d)\.(?=\d)/g, `$1${decimalSeparator()}`);

/**
 * Markierte Ergebnisse gehen mit dem Minus der Tastatur in die Zwischenablage; „−2“ läse eine
 * Tabellenkalkulation als Text. Am HTML erkennt ein Blatt die Tabelle und ihre vollen Zahlen.
 */
function copySelection(event: ClipboardEvent): void {
    const { clipboardData } = event;
    const selection = document.getSelection();
    if (clipboardData === null || selection?.rangeCount !== 1) return;
    const plain = selection.toString();
    if (!plain.includes('−')) return;
    const toKeyboard = (text: string): string => text.replaceAll('−', '-');
    const range = selection.getRangeAt(0);
    const root = range.commonAncestorContainer;
    clipboardData.setData('text/plain', toKeyboard(plain));
    // Innerhalb einer Zelle zählt nur, was markiert ist.
    if (root instanceof Element && root.closest('td') === null) {
        const copy = wrapLike(range.cloneContents(), root);
        clipboardData.setData('text/html', toKeyboard(new XMLSerializer().serializeToString(copy)));
    }
    event.preventDefault();
}

/** Zellen für andere Programme, überall mit dem Dezimalzeichen der eingestellten Sprache */
const cellsOf = ({ report }: HistoryEntry): string[][] =>
    reportToCells(report).map((row) => row.map(writeDecimalSeparator));

interface Handlers {
    readonly history: () => readonly HistoryEntry[];
    /** Heutiger Stand der Eingaben */
    readonly inputs: () => Inputs;
    readonly onStore: (name: MatrixName, rows: Matrix) => void;
    readonly onChoose: (entry: HistoryEntry) => void;
    /** Soll die Eingaben von damals wieder einsetzen. */
    readonly onRestore: (entry: HistoryEntry) => void;
}

export interface ResultView {
    /** Zeigt eine Rechnung oder den leeren Zustand; Hinweis und Verlauf füllt erst `refresh`. */
    readonly show: (entry: HistoryEntry | null) => void;
    /** Bringt auf den neuen Stand, was von den Eingaben abhängt, sobald der Bereich offen ist. */
    readonly refresh: () => void;
    readonly summarize: (entry: HistoryEntry) => string;
    readonly reset: () => void;
}

/** Bereich „Ergebnis“: Rechnung, Zahlendarstellung, Weitergabe und Verlauf */
export function createResultView(panel: HTMLElement, handlers: Handlers): ResultView {
    const { history, inputs, onStore, onChoose, onRestore } = handlers;
    let style: NumberStyle = 'fraction';
    let current: HistoryEntry | null = null;

    const styleButtons = STYLES.map(([value, label]) =>
        button(
            label,
            () => {
                style = value;
                render();
                refresh();
            },
            { 'data-matrix-style': value },
        ),
    );
    const title = h('h2', {});
    const content = h('div', { class: 'matrix-content' });
    // Am ganzen Bereich, denn eine Auswahl beginnt oft schon in der Überschrift.
    panel.addEventListener('copy', copySelection);
    const changes = h('div', { class: 'matrix-changes', hidden: true });
    let entries: readonly HTMLElement[] = [];
    const body = [
        h(
            'div',
            { class: 'report-header' },
            title,
            h(
                'div',
                { class: 'segmented', role: 'group', 'aria-label': 'Zahlendarstellung' },
                ...styleButtons,
            ),
        ),
        changes,
        content,
        createExport(() => (current === null ? null : { entry: current, style })),
    ];

    /** Warum dieselbe Rechnung heute etwas anderes ergäbe, und der Weg zurück */
    const renderChanges = (entry: HistoryEntry): void => {
        const text = describeChanges(entry, inputs());
        const [unit, ...matrices] = [entry.unit, ...writeChanged(entry, inputs())];
        const restore = button(
            'Damalige Eingaben einsetzen',
            () => {
                onRestore(entry);
            },
            { title: [...matrices, ...(unit === null ? [] : [unit])].join(', ') },
        );
        changes.hidden = text === '';
        changes.replaceChildren(h('p', {}, text), restore);
    };

    /** Ersetzt den Verlauf unter dem Ergebnis. */
    const renderEntries = (): void => {
        const next = renderHistory(
            history().map((entry) => ({
                title: titleOf(entry, inputs()),
                result: summarize(entry.report, style),
                onChoose: () => {
                    onChoose(entry);
                },
            })),
        );
        for (const element of entries) element.remove();
        panel.append(...next);
        entries = next;
    };

    const refresh = (): void => {
        if (current !== null) renderChanges(current);
        renderEntries();
    };

    const renderTitle = ({ report, unit, ans }: HistoryEntry): void => {
        const note = (label: string, text: string): readonly (Node | string)[] => [
            ' ',
            h('small', { title: label }, text),
        ];
        title.replaceChildren(
            report.label,
            ...(unit === null ? [] : note('Winkelmaß', unit)),
            ...(ans === null ? [] : note('Benutztes Ergebnis', ans.text)),
        );
    };

    const render = (): void => {
        for (const element of styleButtons) {
            setFlag(element, 'aria-pressed', element.dataset['matrixStyle'] === style);
        }
        if (current === null) {
            panel.replaceChildren(renderEmpty(EMPTY), ...entries);
            return;
        }
        renderTitle(current);
        // Aufgeklappte Abschnitte bleiben beim Wechsel der Darstellung offen.
        const wasOpen = content.querySelector('details')?.open ?? false;
        content.replaceChildren(...renderReport(current.report, style, onStore));
        const derivation = content.querySelector('details');
        if (derivation !== null) derivation.open = wasOpen;
        if (!panel.contains(title)) panel.replaceChildren(...body, ...entries);
    };

    return {
        show: (entry) => {
            current = entry;
            render();
            panel.scrollTop = 0;
        },
        refresh,
        summarize: ({ report }) => summarize(report, style),
        reset: () => {
            style = 'fraction';
            current = null;
            render();
            refresh();
        },
    };
}

/** Tasten, die das gezeigte Ergebnis an andere Programme weitergeben */
function createExport(
    shown: () => { readonly entry: HistoryEntry; readonly style: NumberStyle } | null,
): HTMLElement {
    const clipboard = createClipboard();
    const key = (
        label: string,
        title: string,
        pass: (entry: HistoryEntry, style: NumberStyle) => void,
    ): HTMLButtonElement =>
        button(
            label,
            () => {
                const target = shown();
                if (target !== null) pass(target.entry, target.style);
            },
            { title },
        );
    return h(
        'div',
        { class: 'report-export', role: 'group', 'aria-label': 'Ergebnis weitergeben' },
        key('Tabelle', 'Für Tabellenkalkulationen kopieren', (entry) => {
            const lines = cellsOf(entry).map((row) => row.join('\t'));
            void clipboard.copy(lines.join('\n'));
        }),
        key('LaTeX', 'Als LaTeX kopieren', ({ report }, style) => {
            void clipboard.copy(reportToLatex(report, style));
        }),
        key('CSV', 'Als CSV-Datei speichern', (entry) => {
            downloadCsv(cellsOf(entry), 'matrix-ergebnis.csv');
        }),
        clipboard.feedback,
    );
}
