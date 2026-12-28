import * as fc from 'fast-check';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AngleUnit } from '../../src/core/expression/evaluator.ts';
import { parseEntry } from '../../src/core/matrix/evaluate.ts';
import {
    INITIAL,
    isSameEntries,
    pasteInto,
    readResultTables,
    writeTexts,
} from '../../src/matrix/content.ts';
import { describeAns, titleOf, type HistoryEntry } from '../../src/matrix/entry.ts';
import { MatrixSheet, type SheetHandlers } from '../../src/matrix/sheet.ts';
import { requestedStep } from '../../src/matrix/undo.ts';

const NO_SIDE = null;

function createSheet(unit: AngleUnit = 'DEG'): MatrixSheet {
    const handlers = {
        parse: (source: string) => parseEntry(source, unit),
        onChange: vi.fn(),
        onResize: vi.fn(),
        onFocus: vi.fn(),
        onMessage: vi.fn(),
        onRestore: vi.fn(),
    } satisfies SheetHandlers;
    const sheet = new MatrixSheet('A', handlers);
    document.body.replaceChildren(...sheet.elements);
    return sheet;
}

const inputs = (): HTMLInputElement[] => [...document.querySelectorAll('input')];

/** Schreibt wie die Tastatur in die aktuelle Zelle. */
function enter(sheet: MatrixSheet, text: string, inputType = 'insertText'): void {
    const { cell } = sheet;
    if (cell === null) throw new Error('Keine Zelle');
    cell.value = text;
    cell.dispatchEvent(new InputEvent('input', { inputType, bubbles: true }));
}

/** Schreibt wie die Tastatur an die Schreibmarke; `Backspace` löscht das Zeichen davor. */
function strike(sheet: MatrixSheet, ...keys: readonly string[]): void {
    for (const key of keys) {
        const { cell } = sheet;
        if (cell === null) throw new Error('Keine Zelle');
        const isDeleting = key === 'Backspace';
        const init = {
            inputType: isDeleting ? 'deleteContentBackward' : 'insertText',
            bubbles: true,
        };
        cell.dispatchEvent(new InputEvent('beforeinput', init));
        const [start, end] = [cell.selectionStart ?? 0, cell.selectionEnd ?? 0];
        const from = isDeleting && start === end ? Math.max(0, start - 1) : start;
        cell.setRangeText(isDeleting ? '' : key, from, end, 'end');
        cell.dispatchEvent(new InputEvent('input', init));
    }
}

/** Inhalt der aktuellen Zelle, darin `|` als Schreibmarke oder `[…]` um das Markierte */
function look({ cell }: MatrixSheet): string {
    const { value = '', selectionStart, selectionEnd } = cell ?? {};
    const [start, end] = [selectionStart ?? 0, selectionEnd ?? 0];
    const marked = start === end ? '|' : `[${value.slice(start, end)}]`;
    return value.slice(0, start) + marked + value.slice(end);
}

function clickButton(label: string): void {
    [...document.querySelectorAll('button')].find((key) => key.textContent === label)?.click();
}

function resize(rows: number, columns: number): void {
    const [rowSelect, columnSelect] = document.querySelectorAll('select');
    if (rowSelect === undefined || columnSelect === undefined) throw new Error('Keine Auswahl');
    rowSelect.value = String(rows);
    columnSelect.value = String(columns);
    rowSelect.dispatchEvent(new Event('change'));
}

afterEach(() => {
    document.body.replaceChildren();
});

describe('Rückgängig im Blatt', () => {
    it('führt über beliebige Änderungen zurück und wieder vor', async () => {
        const text = fc.constantFrom('1', '2/3', '√2', 'x', '', '≈1.4');
        const size = fc.integer({ min: 1, max: 8 });
        type Change = (sheet: MatrixSheet) => void;
        const change: fc.Arbitrary<Change> = fc.oneof(
            text.map((value): Change => (sheet) => {
                enter(sheet, value, 'insertFromPaste');
            }),
            // Löschen allein setzte ein früheres Löschen fort und ergäbe keinen eigenen Schritt.
            fc.constantFrom(['1'], ['2', '/', '3'], ['√', '2']).map((keys): Change => (sheet) => {
                strike(sheet, 'Backspace', ...keys);
            }),
            fc.constantFrom('Null', 'Einheit', 'Zufall').map((label): Change => () => {
                clickButton(label);
            }),
            fc.tuple(size, size).map(([rows, columns]): Change => () => {
                resize(rows, columns);
            }),
            fc
                .array(fc.array(text, { minLength: 2, maxLength: 2 }), {
                    minLength: 1,
                    maxLength: 3,
                })
                .map((rows): Change => (sheet) => {
                    sheet.replace(rows);
                }),
            fc.constant<Change>((sheet) => {
                sheet.clearCell(NO_SIDE);
            }),
            fc.constant<Change>((sheet) => {
                sheet.advance();
            }),
        );
        await fc.assert(
            fc.property(fc.array(change, { maxLength: 12 }), (changes) => {
                const sheet = createSheet();
                // Unabhängig vom Verlauf: der Inhalt nach jeder Änderung.
                const states = [sheet.texts];
                for (const apply of changes) {
                    apply(sheet);
                    states.push(sheet.texts);
                }
                const seenBack = [sheet.texts];
                const key = document.querySelector<HTMLButtonElement>('[title^="Rückgängig"]');
                while (key?.disabled === false) {
                    sheet.undo();
                    // Kein Schritt darf ohne sichtbare Wirkung bleiben.
                    expect(sheet.texts).not.toEqual(seenBack.at(-1));
                    seenBack.push(sheet.texts);
                }
                expect(sheet.texts).toEqual(states[0]);
                for (const state of states) expect(seenBack).toContainEqual(state);
                for (let step = 1; step < seenBack.length; step += 1) sheet.redo();
                expect(sheet.texts).toEqual(states.at(-1));
                // Was die Zellen zeigen, ist immer der gemerkte Inhalt.
                expect(inputs().map(({ value }) => value)).toEqual(sheet.texts.flat());
                expect(sheet.cell).not.toBeNull();
            }),
            { numRuns: 60 },
        );
    });

    it('fasst Tippen in einer Zelle zusammen, Löschen und Einfügen nicht', () => {
        const sheet = createSheet();
        for (const value of ['4', '42', '421']) enter(sheet, value);
        for (const value of ['42', '4']) enter(sheet, value, 'deleteContentBackward');
        for (const value of ['47', '477']) enter(sheet, value, 'insertFromPaste');
        const seen: string[] = [];
        for (let step = 0; step < 5; step += 1) {
            sheet.undo();
            seen.push(sheet.cell?.value ?? '');
        }
        expect(seen).toEqual(['47', '4', '421', '1', '1']);
    });

    it('beginnt nach einem Zellwechsel einen neuen Schritt', () => {
        const sheet = createSheet();
        enter(sheet, '5');
        sheet.advance();
        enter(sheet, '6');
        sheet.advance();
        sheet.undo();
        expect(sheet.texts).toEqual([
            ['5', '0'],
            ['0', '1'],
        ]);
        expect(document.activeElement).toBe(inputs()[1]);
        sheet.undo();
        expect(document.activeElement).toBe(inputs()[0]);
        sheet.redo();
        sheet.redo();
        // Auch vorwärts geht es dort weiter, wo die Änderung war.
        expect(document.activeElement).toBe(inputs()[1]);
    });

    it('setzt die Schreibmarke dorthin zurück, wo die Eingabe weitergeht', () => {
        const sheet = createSheet();
        // Die erste Ziffer steht schon da und ändert nichts; begonnen hat die Eingabe trotzdem mit ihr.
        strike(sheet, '1', '/', '3', '4', 'Backspace');
        const back = Array.from({ length: 3 }, () => {
            sheet.undo();
            return look(sheet);
        });
        // Ganz am Anfang war die Zelle markiert; die nächste Ziffer ersetzt sie wieder.
        expect(back).toEqual(['1/34|', '[1]', '[1]']);
        sheet.redo();
        expect(look(sheet)).toBe('1/34|');
        strike(sheet, '5');
        expect(look(sheet)).toBe('1/345|');
        sheet.clearCell(NO_SIDE);
        sheet.undo();
        strike(sheet, '6');
        expect(look(sheet)).toBe('1/3456|');
        clickButton('Null');
        sheet.undo();
        expect(look(sheet)).toBe('[1/3456]');
        // Woher eine Änderung kam, ist nicht immer bekannt; dann geht es am Ende weiter.
        enter(sheet, '7', 'deleteContentBackward');
        sheet.undo();
        expect(look(sheet)).toBe('1/3456|');
    });

    it('beginnt mitten im Text einen neuen Schritt', () => {
        const sheet = createSheet();
        strike(sheet, '1', '/', '3', '4');
        sheet.cell?.setSelectionRange(1, 1);
        strike(sheet, '2', '5');
        expect(look(sheet)).toBe('125|/34');
        sheet.undo();
        expect(look(sheet)).toBe('1|/34');
        sheet.redo();
        expect(look(sheet)).toBe('125|/34');
        sheet.undo();
        sheet.undo();
        expect(look(sheet)).toBe('[1]');
    });

    it('hält eine Komposition für einen einzigen Schritt', () => {
        const sheet = createSheet();
        const init = { inputType: 'insertCompositionText', isComposing: true, bubbles: true };
        for (const value of ['4', '42', '421']) {
            const { cell } = sheet;
            // Das Vorläufige ist dabei markiert.
            cell?.setSelectionRange(0, cell.value.length);
            cell?.dispatchEvent(new InputEvent('beforeinput', init));
            if (cell) cell.value = value;
            cell?.dispatchEvent(new InputEvent('input', init));
        }
        sheet.undo();
        expect(look(sheet)).toBe('[1]');
    });

    it('unterscheidet auch auf Telefonen Tippen und Löschen', () => {
        const sheet = createSheet();
        const { cell } = sheet;
        // Dort schreibt das Tastenfeld ohne Fokus, und die Ereignisse nennen keine Art.
        for (const [value, isDeleting] of [
            ['7', false],
            ['78', false],
            ['7', true],
        ] as const) {
            // prettier-ignore
            if (!isDeleting) sheet.beforeKey();
            cell?.setRangeText(value, 0, cell.value.length, 'end');
            cell?.dispatchEvent(new Event('input', { bubbles: true }));
        }
        sheet.undo();
        expect(look(sheet)).toBe('78|');
        sheet.undo();
        expect(look(sheet)).toBe('[1]');
    });

    it('hält Eingaben ohne Wirkung nicht für Schritte', () => {
        const sheet = createSheet();
        const key = document.querySelector<HTMLButtonElement>('[title^="Rückgängig"]');
        const select = () => sheet.cell?.setSelectionRange(0, sheet.cell.value.length);
        strike(sheet, '7');
        sheet.undo();
        // Eine 1 über einer 1: nichts zurückzunehmen, und die 7 lässt sich weiter wiederholen.
        strike(sheet, '1');
        expect(key?.disabled).toBe(true);
        sheet.redo();
        expect(look(sheet)).toBe('7|');

        sheet.clearCell(NO_SIDE);
        strike(sheet, 'Backspace');
        sheet.undo();
        expect(look(sheet)).toBe('7|');
        strike(sheet, '8');
        select();
        // Erst die zweite Ziffer stellt den alten Inhalt wieder her.
        strike(sheet, '7', '8');
        sheet.undo();
        expect(look(sheet)).toBe('7|');

        // Jenseits der Größe ändert „Null“ hier etwas, aber das sieht niemand.
        sheet.replace([['0', '0']]);
        clickButton('Null');
        sheet.undo();
        expect(sheet.texts.flat()).toEqual(['7', '0', '0', '1']);
    });

    it('bleibt auch dann in einer Zelle, wenn die geänderte beim Verkleinern entfällt', () => {
        const sheet = createSheet();
        for (let step = 0; step < 3; step += 1) sheet.advance();
        resize(1, 1);
        sheet.undo();
        expect(sheet.cell).toBe(inputs()[3]);
        sheet.redo();
        expect(sheet.cell).toBe(inputs()[0]);
    });

    it('bietet die Taste nur an, wenn es etwas zurückzunehmen gibt, und behält den Fokus', () => {
        const sheet = createSheet();
        const key = document.querySelector<HTMLButtonElement>('[aria-label="A: Rückgängig"]');
        expect(key?.disabled).toBe(true);
        clickButton('Null');
        expect(key?.disabled).toBe(false);
        key?.focus();
        key?.click();
        expect(sheet.texts.flat()).toEqual(['1', '0', '0', '1']);
        expect(key?.disabled).toBe(true);
        expect(document.activeElement).toBe(sheet.cell);
        // Eine Taste ohne Wirkung ergibt keinen leeren Schritt.
        clickButton('Einheit');
        expect(key?.disabled).toBe(true);
    });

    it('nimmt mit AC auch zurück, was es außerhalb geleert hat', () => {
        const sheet = createSheet();
        const side = { undo: vi.fn(), redo: vi.fn() };
        sheet.clearCell(side);
        expect(sheet.cell?.value).toBe('');
        sheet.undo();
        expect([sheet.cell?.value, side.undo.mock.calls.length]).toEqual(['1', 1]);
        sheet.redo();
        expect([sheet.cell?.value, side.redo.mock.calls.length]).toEqual(['', 1]);
    });

    it('vergisst beim Zurücksetzen auch den Verlauf', () => {
        const sheet = createSheet();
        enter(sheet, '5');
        sheet.reset();
        sheet.undo();
        expect(sheet.texts.flat()).toEqual(['1', '0', '0', '1']);
    });

    it.each([
        [{ key: 'z', ctrlKey: true }, 'undo'],
        [{ key: 'z', metaKey: true }, 'undo'],
        [{ key: 'Z', ctrlKey: true, shiftKey: true }, 'redo'],
        [{ key: 'y', ctrlKey: true }, 'redo'],
        [{ key: 'z' }, null],
        [{ key: 'z', ctrlKey: true, altKey: true }, null],
        [{ key: 'z', ctrlKey: true, isComposing: true }, null],
        [{ key: 'a', ctrlKey: true }, null],
    ])('versteht die Tasten %j', (init, direction) => {
        expect(requestedStep(new KeyboardEvent('keydown', init))).toBe(direction);
    });

    it.each([
        ['historyUndo', 'undo'],
        ['historyRedo', 'redo'],
        ['insertText', null],
    ])('versteht den Menübefehl %s', (inputType, direction) => {
        expect(requestedStep(new InputEvent('beforeinput', { inputType }))).toBe(direction);
    });
});

describe('Zellen', () => {
    const faultOf = (text: string): string => {
        const sheet = createSheet();
        enter(sheet, text);
        try {
            sheet.read();
        } catch (error) {
            return error instanceof Error
                ? error.message.replace('A, Zeile 1, Spalte 1: ', '')
                : '';
        }
        return '';
    };

    it.each([
        ['1/0', '„1/0“ ist keine gültige Zahl: Division durch null.'],
        ['ln(0)', '„ln(0)“ ist keine gültige Zahl: Logarithmus nur für Werte > 0.'],
        ['1+', '„1+“ ist keine gültige Zahl: Ausdruck unvollständig.'],
        ['log3(9)', expect.stringContaining('ist keine gültige Zahl: Eine andere Basis')],
        ['1 2', '„1 2“ ist keine gültige Zahl: Operator fehlt vor „2“.'],
        // Diese Zahlen gibt es, nur nicht als Eintrag.
        ['e^800', '„e^800“ lässt sich nicht berechnen: Zahl zu groß.'],
        // Zuweisen kann man in Zellen nichts.
        ['x', '„x“ ist keine gültige Zahl.'],
        ['abc', '„abc“ ist keine gültige Zahl.'],
        ['Ans', '„Ans“ ist keine gültige Zahl.'],
        ['@'.repeat(5000), expect.stringMatching(/^„@{39}…“ ist keine gültige Zahl: .{1,60}$/)],
        // Ein Zeichen aus zwei Hälften bleibt beim Kürzen ganz.
        [`${'@'.repeat(38)}😀@@`, expect.stringMatching(/^„@{38}😀…“ ist keine gültige Zahl/u)],
    ])('nennt zu %j den Grund', (text, message) => {
        expect(faultOf(text)).toEqual(message);
    });

    it.each(['1E1000', '1E-1000'])('nimmt auch %s genau', (text) => {
        expect(faultOf(text)).toBe('');
    });

    it('kennzeichnet falsche Einträge auch nach Einfügen und Größenwechsel', () => {
        const sheet = createSheet();
        sheet.replace([['1', 'abc']]);
        const flags = (): (string | null)[] =>
            inputs().map((input) => input.getAttribute('aria-invalid'));
        expect(flags()).toEqual([null, 'true']);
        sheet.undo();
        expect(flags()).toEqual([null, null, null, null]);
        sheet.redo();
        expect(flags()).toEqual([null, 'true']);
    });

    it.each([
        ['sinh(1)', false],
        ['cosh(1)+tanh(1)', false],
        ['sin(1)', true],
        ['30°', true],
    ])('weiß, ob %s vom Winkelmaß abhängt', (text, expected) => {
        const sheet = createSheet();
        enter(sheet, text);
        expect(sheet.usesAngle).toBe(expected);
    });

    it('lässt Tastenkürzel, Textmarkierung und Eingabemethoden in Ruhe', () => {
        const sheet = createSheet();
        sheet.focusCell();
        const { cell } = sheet;
        for (const init of [
            { key: 'Enter', isComposing: true },
            { key: 'ArrowDown', isComposing: true },
            { key: 'ArrowRight', shiftKey: true },
            { key: 'ArrowDown', altKey: true },
            { key: 'ArrowRight', ctrlKey: true },
            { key: 'ArrowLeft', metaKey: true },
        ]) {
            const event = new KeyboardEvent('keydown', {
                ...init,
                bubbles: true,
                cancelable: true,
            });
            cell?.dispatchEvent(event);
            expect([event.defaultPrevented, sheet.cell]).toEqual([false, cell]);
        }
    });
});

describe('Inhalt', () => {
    it.each([
        [[['1', '']], [['1', '0']], true],
        [[['1', ' 0 ']], [['1', ' ']], true],
        [[['12']], [['1 2']], false],
        [[['1']], [['1', '0']], false],
        [[['1/2']], [['0.5']], false],
    ])('vergleicht %j und %j wie gerechnet wird', (left, right, expected) => {
        expect(isSameEntries(left, right)).toBe(expected);
    });

    it('findet jede kopierte Ergebnismatrix und sonst nichts', () => {
        const table = (...titles: readonly string[]) =>
            `<table class="matrix-value"><tr>${titles.map((title) => `<td title="${title}">x</td>`).join('')}</tr></table>`;
        expect(readResultTables('<table><tr><td title="1">1</td></tr></table>')).toEqual([]);
        expect(readResultTables(`<p>L =</p>${table('1', '≈ 1.5')}<p>U =</p>${table('2')}`)).toEqual(
            [[['1', '≈1.5']], [['2']]],
        );
    });

    it('schreibt ANS nur einmal, auch wenn der Verlauf oft neu entsteht', () => {
        const used = describeAns({ type: 'matrix', rows: [[{ n: 1n, d: 2n }, { n: 3n, d: 1n }]] }); // prettier-ignore
        expect(used.text).toBe('Ans = [1/2 3]');
        const entry: HistoryEntry = {
            source: 'Ans·A',
            report: { label: 'Ans·A', parts: [], value: null, derivation: null },
            unit: null,
            ans: {
                text: used.text,
                get value(): never {
                    throw new Error('Neu geschrieben');
                },
            },
            matrices: new Map(),
        };
        const title = titleOf(entry, { unit: 'DEG', textsOf: () => [] });
        expect(title).toBe('Ans·A (Ans = [1/2 3])');
    });

    it('lehnt Tabellen ab, die nicht hineinpassen, auch riesige', () => {
        const at = (row: number, column: number) => ({ row, column });
        const rows = (count: number): string[][] => Array.from({ length: count }, () => ['1']);
        expect(pasteInto(INITIAL, at(0, 0), rows(8))?.rows).toBe(8);
        expect(pasteInto(INITIAL, at(1, 0), rows(8))).toBeNull();
        expect(pasteInto(INITIAL, at(0, 7), [['1', '2']])).toBeNull();
        expect(pasteInto(INITIAL, at(0, 0), rows(200_000))).toBeNull();
    });

    it('schreibt Matrizen einzeilig und kürzt lange', () => {
        expect(writeTexts([['1 + 2', ''], ['3', '√2']])).toBe('[1+2 0; 3 √2]'); // prettier-ignore
        const long = writeTexts(
            Array.from({ length: 8 }, () => Array.from({ length: 8 }, () => '12')),
        );
        expect(long).toMatch(/^\[12 12 .*…\]$/);
        expect(long.length).toBeLessThan(45);
        expect(writeTexts([['1'.repeat(39)], ['2'.repeat(5000), '3']])).toBe(
            `[${'1'.repeat(39)};…]`,
        );
    });
});
