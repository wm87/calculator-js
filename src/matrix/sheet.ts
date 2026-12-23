import { toCsv } from '../core/csv.ts';
import { CalculatorError } from '../core/errors.ts';
import type { Entry, Matrix } from '../core/matrix/field.ts';
import { formatForEditing, parseTable } from '../core/matrix/format.ts';
import { build, columnsOf, entryAt, MAX_SIZE } from '../core/matrix/matrix.ts';
import type { MatrixName } from '../core/matrix/syntax.ts';
import { button, downloadCsv, h } from '../ui/dom.ts';

const DEFAULT_SIZE = 2;
const RANDOM_LIMIT = 9;
const SIZES = Array.from({ length: MAX_SIZE }, (_, index) => index + 1);

const identityText = (row: number, column: number): string => (row === column ? '1' : '0');
const randomText = (): string =>
    String(Math.floor(Math.random() * (2 * RANDOM_LIMIT + 1)) - RANDOM_LIMIT);

export interface SheetHandlers {
    readonly parse: (source: string) => Entry;
    readonly onResize: () => void;
    readonly onFocus: () => void;
    readonly onMessage: (message: string) => void;
}

/** Eingabeblatt einer Matrix mit Tastaturbedienung wie in einer Tabellenkalkulation. */
export class MatrixSheet {
    readonly name: MatrixName;
    readonly panel: HTMLElement;
    readonly #handlers: SheetHandlers;
    readonly #table = h('table', { class: 'matrix-grid' });
    readonly #rowSelect: HTMLSelectElement;
    readonly #columnSelect: HTMLSelectElement;
    /** Alle Zellen bis zur Höchstgröße, damit Verkleinern und Vergrößern nichts verliert. */
    #texts = build(MAX_SIZE, MAX_SIZE, identityText);
    #inputs: HTMLInputElement[][] = [];
    #rows = DEFAULT_SIZE;
    #columns = DEFAULT_SIZE;
    #current = { row: 0, column: 0 };

    constructor(name: MatrixName, handlers: SheetHandlers) {
        this.name = name;
        this.#handlers = handlers;
        this.#rowSelect = this.#sizeSelect('Zeilen');
        this.#columnSelect = this.#sizeSelect('Spalten');
        const fill = (label: string, title: string, textAt: typeof identityText) =>
            button(
                label,
                () => {
                    this.#fill(textAt);
                },
                { title: `${name}: ${title}` },
            );
        this.panel = h(
            'div',
            {
                id: `matrix-panel-${name}`,
                class: 'matrix-panel',
                role: 'tabpanel',
                'aria-labelledby': `matrix-tab-${name}`,
            },
            h(
                'div',
                { class: 'matrix-toolbar' },
                this.#rowSelect,
                h('span', { 'aria-hidden': 'true' }, '×'),
                this.#columnSelect,
                fill('Einheit', 'Einheitsmatrix', identityText),
                fill('Null', 'alle Einträge 0', () => '0'),
                fill('Zufall', 'ganze Zahlen von -9 bis 9', randomText),
                button(
                    'CSV',
                    () => {
                        downloadCsv(toCsv(this.#visibleTexts()), `matrix-${name}.csv`);
                    },
                    { 'aria-label': `${name} als CSV exportieren` },
                ),
            ),
            h('div', { class: 'matrix-scroll' }, this.#table),
        );
        this.#table.addEventListener('keydown', (event) => {
            this.#handleKey(event);
        });
        this.#table.addEventListener('paste', (event) => {
            this.#handlePaste(event);
        });
        this.#render();
    }

    get size(): string {
        return `${this.#rows}×${this.#columns}`;
    }

    /** Zelle, in die das Tastenfeld schreibt. */
    get cell(): HTMLInputElement | null {
        return this.#inputs[this.#current.row]?.[this.#current.column] ?? null;
    }

    read(): Matrix {
        return this.#inputs.map((row, rowIndex) =>
            row.map((input, column) => {
                const entry = this.#validate(input);
                if (entry !== null) return entry;
                this.#moveTo(rowIndex, column);
                throw new CalculatorError(
                    'input',
                    `${this.name}, Zeile ${rowIndex + 1}, Spalte ${column + 1}: „${input.value}“ ist keine gültige Zahl.`,
                );
            }),
        );
    }

    write(matrix: Matrix): void {
        this.#texts = build(MAX_SIZE, MAX_SIZE, (row, column) =>
            row < matrix.length && column < columnsOf(matrix)
                ? formatForEditing(entryAt(matrix, row, column))
                : identityText(row, column),
        );
        this.#resize(matrix.length, columnsOf(matrix));
    }

    reset(): void {
        this.#texts = build(MAX_SIZE, MAX_SIZE, identityText);
        this.#resize(DEFAULT_SIZE, DEFAULT_SIZE);
    }

    /** Springt zeilenweise zur nächsten Zelle, nach der letzten wieder zur ersten. */
    advance(): void {
        const next = this.#current.row * this.#columns + this.#current.column + 1;
        const index = next % (this.#rows * this.#columns);
        this.#moveTo(Math.floor(index / this.#columns), index % this.#columns);
    }

    #sizeSelect(label: string): HTMLSelectElement {
        const select = h('select', { 'aria-label': `${label} von ${this.name}` });
        select.append(...SIZES.map((size) => h('option', {}, String(size))));
        select.addEventListener('change', () => {
            this.#resize(Number(this.#rowSelect.value), Number(this.#columnSelect.value));
        });
        return select;
    }

    #visibleTexts(): string[][] {
        return build(this.#rows, this.#columns, (row, column) => {
            const text = entryAt(this.#texts, row, column).trim();
            return text === '' ? '0' : text;
        });
    }

    #fill(textAt: typeof identityText): void {
        this.#texts = build(MAX_SIZE, MAX_SIZE, textAt);
        this.#render();
    }

    #resize(rows: number, columns: number): void {
        this.#rows = rows;
        this.#columns = columns;
        this.#render();
        this.#handlers.onResize();
    }

    #render(): void {
        this.#rowSelect.value = String(this.#rows);
        this.#columnSelect.value = String(this.#columns);
        this.#inputs = build(this.#rows, this.#columns, (row, column) =>
            this.#createInput(row, column),
        );
        const rows = this.#inputs.map((row) =>
            h('tr', {}, ...row.map((input) => h('td', {}, input))),
        );
        this.#table.replaceChildren(h('tbody', {}, ...rows));
        this.#current = { row: 0, column: 0 };
        // Das Tastenfeld soll die erste Zelle überschreiben. `select()` würde ihr den Fokus geben.
        this.cell?.setSelectionRange(0, this.cell.value.length);
    }

    #createInput(row: number, column: number): HTMLInputElement {
        const input = h('input', {
            type: 'text',
            // Auf Touchgeräten dient das Tastenfeld des Rechners zur Eingabe.
            inputmode: 'none',
            autocomplete: 'off',
            spellcheck: 'false',
            placeholder: '0',
            'aria-label': `${this.name}, Zeile ${row + 1}, Spalte ${column + 1}`,
            value: entryAt(this.#texts, row, column),
        });
        input.addEventListener('focus', () => {
            this.#current = { row, column };
            this.#handlers.onFocus();
        });
        input.addEventListener('pointerdown', (event) => {
            // Der erste Klick markiert den Inhalt, ein weiterer setzt den Cursor.
            if (document.activeElement === input) return;
            event.preventDefault();
            this.#moveTo(row, column);
        });
        input.addEventListener('input', () => {
            const texts = this.#texts[row];
            if (texts !== undefined) texts[column] = input.value;
            input.removeAttribute('aria-invalid');
        });
        input.addEventListener('change', () => {
            this.#validate(input);
        });
        return input;
    }

    #validate(input: HTMLInputElement): Entry | null {
        try {
            const entry = this.#handlers.parse(input.value);
            input.removeAttribute('aria-invalid');
            return entry;
        } catch (error) {
            if (!(error instanceof CalculatorError)) throw error;
            input.setAttribute('aria-invalid', 'true');
            return null;
        }
    }

    #moveTo(row: number, column: number): void {
        const input = this.#inputs[row]?.[column];
        if (input === undefined) return;
        input.focus();
        input.select();
        this.#current = { row, column };
    }

    #handleKey(event: KeyboardEvent): void {
        const input = this.cell;
        if (input === null || event.ctrlKey || event.metaKey || event.altKey) return;
        const { row, column } = this.#current;
        const isAtStart = input.selectionStart === 0;
        const isAtEnd = input.selectionEnd === input.value.length;
        const moves: Readonly<Record<string, (() => void) | false>> = {
            Enter: () => {
                this.advance();
            },
            ArrowUp: () => {
                this.#moveTo(row - 1, column);
            },
            ArrowDown: () => {
                this.#moveTo(row + 1, column);
            },
            // Innerhalb des Textes bewegen die Pfeiltasten weiter den Cursor.
            ArrowLeft:
                isAtStart &&
                (() => {
                    this.#moveTo(row, column - 1);
                }),
            ArrowRight:
                isAtEnd &&
                (() => {
                    this.#moveTo(row, column + 1);
                }),
        };
        const move = Object.hasOwn(moves, event.key) && moves[event.key];
        if (typeof move !== 'function') return;
        event.preventDefault();
        move();
    }

    /** Fügt eine kopierte Tabelle ab der aktuellen Zelle ein und vergrößert die Matrix passend. */
    #handlePaste(event: ClipboardEvent): void {
        const table = parseTable(event.clipboardData?.getData('text') ?? '');
        const width = Math.max(0, ...table.map((row) => row.length));
        if (table.length * width <= 1) return;
        event.preventDefault();

        const { row, column } = this.#current;
        if (row + table.length > MAX_SIZE || column + width > MAX_SIZE) {
            this.#handlers.onMessage(
                `Die eingefügte Tabelle passt nicht: Höchstens ${MAX_SIZE}×${MAX_SIZE} Einträge.`,
            );
            return;
        }
        table.forEach((texts, r) => {
            const target = this.#texts[row + r];
            for (let c = 0; c < width; c += 1) {
                if (target !== undefined) target[column + c] = texts[c] ?? '0';
            }
        });
        this.#resize(
            Math.max(this.#rows, row + table.length),
            Math.max(this.#columns, column + width),
        );
        this.#moveTo(row, column);
    }
}
