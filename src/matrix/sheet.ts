import { CalculatorError } from '../core/errors.ts';
import type { Entry, Matrix } from '../core/matrix/field.ts';
import { formatForEditing, formatForSheet, parseTable } from '../core/matrix/format.ts';
import { build, entryAt, MAX_SIZE } from '../core/matrix/matrix.ts';
import type { MatrixName } from '../core/matrix/syntax.ts';
import { button, downloadCsv, h, isBrowserShortcut, setFlag } from '../ui/dom.ts';
import { svg } from '../ui/svg.ts';
import { insertText, setText } from '../ui/text-field.ts';
import {
    contentOf,
    filled,
    identityText,
    INITIAL,
    isSameContent,
    ORIGIN,
    pasteInto,
    randomText,
    readResultTables,
    visibleTexts,
    withText,
    zeroText,
    type Content,
    type Position,
    type Texts,
} from './content.ts';
import { describeFault } from './fault.ts';
import { UndoHistory, type Direction, type Selection, type SideEffect, type Step } from './undo.ts';

const SIZES = Array.from({ length: MAX_SIZE }, (_, index) => index + 1);

/** Nur bei diesen Funktionen hängt der Wert einer Zelle vom Winkelmaß ab. */
const ANGLE_PATTERN = /(?:sin|cos|tan)(?!h)|cot|sec|csc|°/i;
/** Solche Änderungen sind immer ein eigener Schritt; Tippen und Löschen fassen sich zusammen. */
const SEPARATE_INPUT = /Paste|Drop|Cut/;

const SEVERAL_RESULTS =
    'Die Auswahl enthält mehrere Matrizen. Bitte nur eine markieren und kopieren.';

export interface SheetHandlers {
    readonly parse: (source: string) => Entry;
    /** Nach jeder Änderung an Einträgen oder Größe */
    readonly onChange: () => void;
    readonly onResize: () => void;
    readonly onFocus: () => void;
    readonly onMessage: (message: string) => void;
    /** Nach „Rückgängig“ über die Taste oder die Tastatur */
    readonly onRestore: (direction: Direction) => void;
}

/** Laufende Eingabe; was sie an derselben Stelle auf dieselbe Art fortsetzt, bleibt ein Schritt. */
interface Typing {
    readonly input: HTMLInputElement;
    readonly kind: string;
    /** Auswahl, bevor sie begann */
    readonly from: Selection;
    /** Wo die Schreibmarke nach der letzten Änderung stand */
    readonly caret: number;
    /** Ob es ihren Schritt schon gibt; bisher kam vielleicht nur derselbe Text heraus. */
    readonly isRecorded: boolean;
}

const selectionOf = ({ selectionStart, selectionEnd, value }: HTMLInputElement): Selection => [
    selectionStart ?? value.length,
    selectionEnd ?? value.length,
];

const createUndoIcon = (): SVGSVGElement =>
    svg(
        'svg',
        { class: 'matrix-undo-icon', viewBox: '0 0 16 16', 'aria-hidden': 'true' },
        svg('path', { d: 'M6 3 3 6l3 3M3 6h6.5a3.5 3.5 0 0 1 0 7H6' }),
    );

/** Eingabeblatt einer Matrix mit Tastaturbedienung wie in einer Tabellenkalkulation. */
export class MatrixSheet {
    readonly name: MatrixName;
    /** Werkzeugleiste und Tabelle, der Inhalt des Reiters */
    readonly elements: readonly HTMLElement[];
    readonly #handlers: SheetHandlers;
    readonly #table = h('table', { class: 'matrix-grid' });
    readonly #rowSelect: HTMLSelectElement;
    readonly #columnSelect: HTMLSelectElement;
    readonly #undoKey: HTMLButtonElement;
    readonly #history = new UndoHistory();
    #content = INITIAL;
    #inputs: HTMLInputElement[][] = [];
    #current = ORIGIN;
    #typing: Typing | null = null;
    /** Auswahl unmittelbar vor der nächsten Änderung einer Zelle, soweit bekannt */
    #selection: Selection | null = null;

    constructor(name: MatrixName, handlers: SheetHandlers, ...tools: readonly HTMLElement[]) {
        this.name = name;
        this.#handlers = handlers;
        this.#rowSelect = this.#sizeSelect('Zeilen');
        this.#columnSelect = this.#sizeSelect('Spalten');
        this.#undoKey = button(
            '',
            () => {
                this.undo();
            },
            { 'aria-label': `${name}: Rückgängig`, title: 'Rückgängig (Strg+Z)' },
        );
        this.#undoKey.append(createUndoIcon());
        const fill = (label: string, title: string, textAt: typeof identityText) =>
            button(
                label,
                () => {
                    this.#change({ ...this.#content, texts: filled(textAt) });
                },
                { title: `${name}: ${title}` },
            );
        this.elements = [
            h(
                'div',
                { class: 'matrix-toolbar' },
                this.#rowSelect,
                h('span', { 'aria-hidden': 'true' }, '×'),
                this.#columnSelect,
                fill('Einheit', 'Einheitsmatrix', identityText),
                fill('Null', 'alle Einträge 0', zeroText),
                fill('Zufall', 'ganze Zahlen von −9 bis 9', randomText),
                this.#undoKey,
                button(
                    'CSV',
                    () => {
                        this.#exportCsv();
                    },
                    { 'aria-label': `${name} als CSV exportieren` },
                ),
                ...tools,
            ),
            h('div', { class: 'matrix-scroll' }, this.#table),
        ];
        this.#table.addEventListener('keydown', (event) => {
            this.#handleKey(event);
        });
        this.#table.addEventListener('beforeinput', () => {
            this.beforeKey();
        });
        this.#table.addEventListener('paste', (event) => {
            this.#handlePaste(event);
        });
        this.#render(ORIGIN);
    }

    get size(): string {
        return `${this.#content.rows}×${this.#content.columns}`;
    }

    /** Einträge, wie sie in den Zellen stehen */
    get texts(): Texts {
        return visibleTexts(this.#content);
    }

    get usesAngle(): boolean {
        return this.texts.flat().some((text) => ANGLE_PATTERN.test(text));
    }

    /** Zelle, in die das Tastenfeld schreibt. */
    get cell(): HTMLInputElement | null {
        return this.#inputAt(this.#current);
    }

    /** Liest alle Einträge. Scheitert einer, ist seine Zelle danach die aktuelle. */
    read(): Matrix {
        return this.#inputs.map((inputs, row) =>
            inputs.map((input, column) => {
                const entry = this.#validate(input);
                if (!(entry instanceof CalculatorError)) return entry;
                this.#current = { row, column };
                throw new CalculatorError('input', this.#describeFault(this.#current, entry));
            }),
        );
    }

    /** Prüft alle Zellen neu, etwa nach einem Wechsel des Winkelmaßes. */
    validate(): void {
        for (const input of this.#inputs.flat()) this.#validate(input);
    }

    focusCell(): void {
        this.#moveTo(this.#current);
    }

    write(matrix: Matrix): void {
        this.replace(matrix.map((row) => row.map(formatForEditing)));
    }

    /** Ersetzt die ganze Matrix; Strg+Z holt die vorige zurück. */
    replace(texts: Texts): void {
        this.#change(contentOf(texts));
    }

    /** Vor einer Taste, die gleich in die Zelle schreibt */
    beforeKey(): void {
        this.#selection = this.cell && selectionOf(this.cell);
    }

    /** Leert die aktuelle Zelle; `side` ist, was AC sonst noch geleert hat. */
    clearCell(side: SideEffect | null): void {
        const { cell } = this;
        if (cell === null) return;
        if (cell.value !== '' || side !== null) {
            this.#record(this.#current, selectionOf(cell), side);
        }
        // Der Schritt steht damit schon fest; das Leeren selbst ist kein weiterer.
        this.#content = withText(this.#content, this.#current, '');
        this.#typing = null;
        setText(cell, '');
        this.#acceptEdit(cell);
    }

    reset(): void {
        this.#history.clear();
        this.#show(INITIAL, ORIGIN);
    }

    undo(): void {
        this.#restore('undo');
    }

    redo(): void {
        this.#restore('redo');
    }

    /**
     * Der Browser führt für alle Felder der Seite einen gemeinsamen Verlauf. Für die Zellen gilt der
     * des Blatts; ihre Schritte vergisst er, wenn sie einmal aus dem Dokument verschwinden. Sonst
     * änderte Strg+Z im Ausdruck irgendwann eine Matrix.
     */
    forgetBrowserHistory(): void {
        this.#table.replaceChildren(...this.#table.childNodes);
    }

    /** Springt zeilenweise zur nächsten Zelle, nach der letzten wieder zur ersten. */
    advance(): void {
        const { rows, columns } = this.#content;
        const index = (this.#current.row * columns + this.#current.column + 1) % (rows * columns);
        this.#moveTo({ row: Math.floor(index / columns), column: index % columns });
    }

    #sizeSelect(label: string): HTMLSelectElement {
        const select = h('select', { 'aria-label': `${label} von ${this.name}` });
        select.append(...SIZES.map((size) => h('option', {}, String(size))));
        select.addEventListener('change', () => {
            this.#change({
                ...this.#content,
                rows: Number(this.#rowSelect.value),
                columns: Number(this.#columnSelect.value),
            });
        });
        return select;
    }

    #describeFault({ row, column }: Position, error: CalculatorError): string {
        const place = `${this.name}, Zeile ${row + 1}, Spalte ${column + 1}`;
        return `${place}: ${describeFault(entryAt(this.#content.texts, row, column), error)}`;
    }

    /** Schreibt Zahlen statt der getippten Texte: 3/2 läse eine Tabellenkalkulation als Datum. */
    #exportCsv(): void {
        const faults: string[] = [];
        const cells = this.texts.map((texts, row) =>
            texts.map((text, column) => {
                const entry = this.#parse(text);
                if (!(entry instanceof CalculatorError)) return formatForSheet(entry);
                faults.push(this.#describeFault({ row, column }, entry));
                return text;
            }),
        );
        downloadCsv(cells, `matrix-${this.name}.csv`);
        this.#handlers.onMessage(faults[0] ?? '');
    }

    // --- Inhalt und Rückgängig ---

    #record(cell: Position, selection: Step['selection'], side: Step['side'] = null): void {
        this.#history.record({ content: this.#content, cell, selection, side });
        this.#undoKey.disabled = false;
    }

    /** Ändert viele Zellen oder die Größe in einem Schritt. */
    #change(content: Content, cell = ORIGIN): void {
        if (!isSameContent(content, this.#content)) this.#record(this.#current, null);
        this.#show(content, cell);
    }

    #restore(direction: Direction): void {
        const step = this.#history.next(direction);
        if (step === undefined) return;
        const input = this.#inputAt(step.cell);
        const selection = step.selection && input && selectionOf(input);
        this.#history.take(direction, { content: this.#content, selection });
        const { activeElement } = document;
        // Die Tabelle entsteht neu, und eine gesperrte Taste gäbe den Fokus an die Seite ab.
        const isLosingFocus =
            this.#table.contains(activeElement) ||
            (activeElement === this.#undoKey && !this.#history.canUndo);
        this.#show(step.content, step.cell, step.selection);
        // Anders als beim Wechsel der Zelle bleibt die Schreibmarke, wo die Eingabe weitergeht.
        if (isLosingFocus) this.cell?.focus();
        this.#handlers.onRestore(direction);
        step.side?.[direction]();
    }

    #show(content: Content, cell: Position, selection: Step['selection'] = null): void {
        this.#content = content;
        this.#typing = null;
        this.#selection = null;
        this.#render(cell, selection);
        this.#handlers.onResize();
        this.#handlers.onChange();
    }

    /** Baut die Tabelle zum Inhalt neu auf. */
    #render(cell: Position, selection: Step['selection'] = null): void {
        const { texts, rows, columns } = this.#content;
        this.#rowSelect.value = String(rows);
        this.#columnSelect.value = String(columns);
        this.#undoKey.disabled = !this.#history.canUndo;
        this.#inputs = build(rows, columns, (row, column) =>
            this.#createInput({ row, column }, entryAt(texts, row, column)),
        );
        const lines = this.#inputs.map((inputs) =>
            h('tr', {}, ...inputs.map((input) => h('td', {}, input))),
        );
        this.#table.replaceChildren(h('tbody', {}, ...lines));
        this.validate();
        // Wiederholtes Verkleinern kann die Zelle abschneiden, in der die Änderung begann.
        this.#current = {
            row: Math.min(cell.row, rows - 1),
            column: Math.min(cell.column, columns - 1),
        };
        // Ganz markiert überschreibt das Tastenfeld die Zelle. `select()` gäbe ihr den Fokus.
        const [start, end] = selection ?? [0, this.cell?.value.length ?? 0];
        this.cell?.setSelectionRange(start, end);
    }

    // --- Zellen ---

    #inputAt({ row, column }: Position): HTMLInputElement | null {
        return this.#inputs[row]?.[column] ?? null;
    }

    #createInput(position: Position, value: string): HTMLInputElement {
        const input = h('input', {
            type: 'text',
            // Auf Touchgeräten dient das Tastenfeld des Rechners zur Eingabe.
            inputmode: 'none',
            autocomplete: 'off',
            autocapitalize: 'none',
            autocorrect: 'off',
            spellcheck: 'false',
            placeholder: '0',
            'aria-label': `${this.name}, Zeile ${position.row + 1}, Spalte ${position.column + 1}`,
            value,
        });
        input.addEventListener('focus', () => {
            if (this.cell !== input) this.#typing = null;
            this.#current = position;
            this.#handlers.onFocus();
        });
        input.addEventListener('pointerdown', (event) => {
            // Der erste Klick markiert den Inhalt, ein weiterer setzt den Cursor.
            if (document.activeElement === input) return;
            event.preventDefault();
            this.#moveTo(position);
        });
        input.addEventListener('input', (event) => {
            this.#handleInput(event, input, position);
        });
        input.addEventListener('change', () => {
            this.#validate(input);
        });
        return input;
    }

    /** Übernimmt eine Eingabe in den Inhalt, als neuen Schritt oder als Teil des laufenden. */
    #handleInput(event: Event, input: HTMLInputElement, position: Position): void {
        const before = entryAt(this.#content.texts, position.row, position.column);
        const selection = this.#selection;
        this.#selection = null;
        // Auf Telefonen nennt das Tastenfeld die Art nicht, meldet aber alles außer ⌫ vorher an.
        const typed = selection === null ? 'deleteContentBackward' : 'insertText';
        const kind = event instanceof InputEvent ? event.inputType : typed;
        const isComposing = event instanceof InputEvent && event.isComposing;
        const running = this.#runningAt(input, kind, isComposing ? null : selection);
        const from = running?.from ?? selection ?? [before.length, before.length];
        let isRecorded = running?.isRecorded ?? false;
        // ⌫ in einer leeren Zelle oder eine 1 über einer 1 ändert nichts und ist kein Schritt.
        if (input.value !== before) {
            if (!isRecorded) this.#record(position, from);
            this.#content = withText(this.#content, position, input.value);
            isRecorded = !this.#history.dropIfUndone(this.#content);
            this.#undoKey.disabled = !this.#history.canUndo;
            this.#acceptEdit(input);
        }
        this.#typing = { input, kind, from, isRecorded, caret: selectionOf(input)[1] };
    }

    /** Die laufende Eingabe, wenn die neue sie dort fortsetzt, wo sie aufgehört hat */
    #runningAt(input: HTMLInputElement, kind: string, selection: Selection | null): Typing | null {
        const typing = this.#typing;
        if (typing?.input !== input || typing.kind !== kind || SEPARATE_INPUT.test(kind)) {
            return null;
        }
        const isThere = selection?.every((offset) => offset === typing.caret) ?? true;
        return isThere ? typing : null;
    }

    /** Während des Tippens gilt keine Zelle als falsch. */
    #acceptEdit(input: HTMLInputElement): void {
        setFlag(input, 'aria-invalid', false);
        this.#handlers.onChange();
    }

    #parse(text: string): CalculatorError | Entry {
        try {
            return this.#handlers.parse(text);
        } catch (error) {
            if (error instanceof CalculatorError) return error;
            throw error;
        }
    }

    #validate(input: HTMLInputElement): CalculatorError | Entry {
        const entry = this.#parse(input.value);
        setFlag(input, 'aria-invalid', entry instanceof CalculatorError);
        return entry;
    }

    #moveTo(position: Position): void {
        const input = this.#inputAt(position);
        if (input === null) return;
        input.focus();
        input.select();
        this.#current = position;
    }

    #handleKey(event: KeyboardEvent): void {
        const input = this.cell;
        // Während einer Komposition gehören Eingabe- und Pfeiltasten der Eingabemethode.
        if (input === null || event.isComposing || isBrowserShortcut(event)) return;
        // Mit der Umschalttaste markieren die Pfeiltasten Text.
        if (event.shiftKey && event.key.startsWith('Arrow')) return;
        const { row, column } = this.#current;
        const isAtStart = input.selectionStart === 0;
        const isAtEnd = input.selectionEnd === input.value.length;
        const moves: Readonly<Record<string, (() => void) | false>> = {
            Enter: () => {
                this.advance();
            },
            ArrowUp: () => {
                this.#moveTo({ row: row - 1, column });
            },
            ArrowDown: () => {
                this.#moveTo({ row: row + 1, column });
            },
            // Innerhalb des Textes bewegen die Pfeiltasten weiter den Cursor.
            ArrowLeft:
                isAtStart &&
                (() => {
                    this.#moveTo({ row, column: column - 1 });
                }),
            ArrowRight:
                isAtEnd &&
                (() => {
                    this.#moveTo({ row, column: column + 1 });
                }),
        };
        const move = Object.hasOwn(moves, event.key) && moves[event.key];
        if (typeof move !== 'function') return;
        event.preventDefault();
        move();
    }

    /** Fügt eine kopierte Tabelle ab der aktuellen Zelle ein und vergrößert die Matrix passend. */
    #handlePaste(event: ClipboardEvent): void {
        const source = event.clipboardData?.getData('text') ?? '';
        const html = event.clipboardData?.getData('text/html') ?? '';
        const results = readResultTables(html);
        // Tabellenkalkulationen legen ihre Zellen zusätzlich als HTML-Tabelle ab.
        const table = results[0] ?? parseTable(source, /<table/i.test(html));
        const [first = []] = table;
        if (results.length <= 1 && table.length <= 1 && first.length <= 1) {
            const text = first[0] ?? '';
            if (text === source.trim() || this.cell === null) return;
            event.preventDefault();
            this.#typing = null;
            this.beforeKey();
            insertText(this.cell, text);
            this.#typing = null;
            return;
        }
        event.preventDefault();
        if (results.length > 1) {
            this.#handlers.onMessage(SEVERAL_RESULTS);
            return;
        }
        const content = pasteInto(this.#content, this.#current, table);
        if (content === null) {
            this.#handlers.onMessage(
                `Die eingefügte Tabelle passt nicht: Höchstens ${MAX_SIZE}×${MAX_SIZE} Einträge.`,
            );
            return;
        }
        this.#change(content, this.#current);
        this.focusCell();
    }
}
