import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';
import { readResultTables } from '../../src/matrix/content.ts';

const EXPRESSION = '[data-matrix-expression]';

const sheet = (name: string): string => `#matrix-panel-${name}`;
const inputs = (name: string): HTMLInputElement[] => [
    ...query(sheet(name)).querySelectorAll('input'),
];
const cells = (name: string): string[] => inputs(name).map(({ value }) => value);
const cell = (name: string, index: number): HTMLInputElement => {
    const input = inputs(name)[index];
    if (input === undefined) throw new Error(`Zelle ${index} fehlt`);
    return input;
};
const selectedTab = (): string => query('.report-tabs [aria-selected="true"]').id.slice(11);
const operate = (id: string): void => {
    click(`[data-matrix-operation="${id}"]`);
};

function fill(name: string, values: readonly string[]): void {
    click(`#matrix-tab-${name}`);
    values.forEach((value, index) => {
        const input = cell(name, index);
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
}

function resize(name: string, rows: number, columns: number): void {
    query(sheet(name))
        .querySelectorAll('select')
        .forEach((select, index) => {
            select.value = String(index === 0 ? rows : columns);
            select.dispatchEvent(new Event('change', { bubbles: true }));
        });
}

function compute(expression: string): void {
    type(expression, EXPRESSION);
    press(query(EXPRESSION), 'Enter');
}

/** Zeilen der ersten angezeigten Ergebnismatrix. */
const resultRows = (): string[] =>
    [...query('.matrix-content .matrix-value').querySelectorAll('tr')].map((row) =>
        [...row.children].map((entry) => entry.textContent).join(' '),
    );

const field = (): HTMLInputElement => query(EXPRESSION);
const message = (): string => text('.report-message');
/** Was ein Vorleseprogramm zuletzt von sich aus gesagt hat */
const spoken = (): string => text('#view1 > .sr-only[role="status"]');
/** Zeilen des Verlaufs: Titel und Ergebnis */
const entries = (): HTMLElement[] => [
    ...document.querySelectorAll<HTMLElement>('.report-details ul button'),
];
const titles = (): string[] =>
    entries().map((entry) => entry.querySelector('span')?.textContent ?? '');
const undo = (target: HTMLElement): boolean => press(target, 'z', { ctrlKey: true });

/** Strg+Z im Ausdruck: Der Browser setzt den Text selbst zurück und meldet nur, dass er es tat. */
function restoreExpression(source: string, inputType: 'historyRedo' | 'historyUndo'): void {
    field().value = source;
    field().dispatchEvent(new InputEvent('input', { inputType, bubbles: true }));
}

function paste(input: HTMLInputElement, content: string, html = ''): boolean {
    input.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    const getData = (type: string): string => (type === 'text/html' ? html : content);
    Object.assign(event, { clipboardData: { getData } });
    input.dispatchEvent(event);
    return event.defaultPrevented;
}

beforeEach(async () => {
    mountApp('#mat');
    await vi.waitFor(() => query('#matrix-tab-A'), { timeout: 10_000 });
    fill('A', ['1', '2', '3', '4']);
});

afterEach(unmountApp);

describe('Matrizen eingeben', () => {
    it('füllt sich allein über das Tastenfeld, „=“ springt weiter', () => {
        click('#matrix-tab-B');
        pressKeys('5', '=', '−', '6', '=', '7', '÷', '2', '=', '1', '2', '=');
        expect(cells('B')).toEqual(['5', '−6', '7÷2', '12']);
        expect(document.activeElement).toBe(cell('B', 0));
        operate('det');
        expect(text('.matrix-scalar')).toBe('81');
    });

    it('bewegt sich mit Pfeiltasten und Eingabetaste durch die Zellen', () => {
        cell('A', 0).focus();
        press(cell('A', 0), 'ArrowDown');
        expect(document.activeElement).toBe(cell('A', 2));
        press(cell('A', 2), 'ArrowRight');
        expect(document.activeElement).toBe(cell('A', 3));
        press(cell('A', 3), 'ArrowUp');
        press(cell('A', 1), 'ArrowLeft');
        press(cell('A', 0), 'Enter');
        expect(document.activeElement).toBe(cell('A', 1));
        press(cell('A', 1), 'ArrowUp');
        expect(document.activeElement).toBe(cell('A', 1));
        expect(press(cell('A', 1), 'x')).toBe(false);
    });

    it('lässt den Cursor innerhalb eines Textes in Ruhe', () => {
        const input = cell('A', 0);
        input.focus();
        input.value = '123';
        input.setSelectionRange(1, 1);
        expect(press(input, 'ArrowRight')).toBe(false);
        expect(press(input, 'ArrowLeft')).toBe(false);
        expect(document.activeElement).toBe(input);
    });

    it('markiert den Inhalt beim ersten Antippen', () => {
        const input = cell('A', 3);
        input.dispatchEvent(new MouseEvent('pointerdown', { bubbles: true, cancelable: true }));
        expect([document.activeElement, input.selectionStart, input.selectionEnd]).toEqual([
            input,
            0,
            1,
        ]);
        pressKeys('9');
        expect(cells('A')).toEqual(['1', '2', '3', '9']);
        // Zurückgenommen ist er wieder markiert, damit die nächste Ziffer ihn ersetzt.
        undo(input);
        const { value, selectionStart, selectionEnd } = cell('A', 3);
        expect([value, selectionStart, selectionEnd]).toEqual(['4', 0, 1]);
        pressKeys('9');
        click('#backspace');
        expect(cell('A', 3).value).toBe('');
        operate('trace');
        expect(text('.matrix-scalar')).toBe('1');
    });

    it('verliert beim Verkleinern und Vergrößern nichts', () => {
        resize('A', 1, 1);
        expect(cells('A')).toEqual(['1']);
        expect(text('#matrix-tab-A')).toBe('A1×1');
        resize('A', 3, 2);
        expect(cells('A')).toEqual(['1', '2', '3', '4', '0', '0']);
    });

    it('fügt Tabellen ein und vergrößert die Matrix passend', () => {
        expect(paste(cell('A', 3), '5,5\t6\n7\t8')).toBe(true);
        expect(cells('A')).toEqual(['1', '2', '0', '3', '5,5', '6', '0', '7', '8']);
        expect(text('#matrix-tab-A')).toBe('A3×3');
        expect(paste(cell('A', 0), '42')).toBe(false);
        paste(cell('A', 8), '1 2 3 4 5 6 7');
        expect(text('.report-message')).toContain('Höchstens 8×8');
    });

    it('liest Dezimalkommas und leere Zellen aus Tabellenkalkulationen richtig', () => {
        expect(paste(cell('A', 0), '1,5\r\n')).toBe(false);
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
        paste(cell('A', 0), '1,5\r\n2,5\r\n');
        expect(cells('A')).toEqual(['1,5', '2', '2,5', '4']);
        paste(cell('A', 0), '\t2\r\n3\t\r\n');
        expect(cells('A')).toEqual(['', '2', '3', '']);
        paste(cell('A', 0), '1 000\r\n5\r\n', '<table><tr><td>1 000</td></tr></table>');
        expect(cells('A')).toEqual(['1 000', '2', '5', '']);
        paste(cell('A', 0), '[[1, 2], [3, 4]]');
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
        // Andere Programme schreiben Zehnerpotenzen klein, hier hieße das 2·e + 3.
        cell('A', 0).select();
        expect(paste(cell('A', 0), '2e+3')).toBe(true);
        expect(cells('A')).toEqual(['2E+3', '2', '3', '4']);
    });

    it('räumt Meldungen weg, sobald sich die Matrix ändert', () => {
        const message = () => query('.report-message');
        fill('A', ['1/0']);
        operate('det');
        expect(message().textContent).toContain('„1/0“ ist keine gültige Zahl');
        fill('A', ['5']);
        expect(message().hidden).toBe(true);

        resize('A', 2, 3);
        operate('det');
        expect(message().textContent).toContain('diese ist 2×3');
        resize('A', 2, 2);
        expect(message().hidden).toBe(true);

        paste(cell('A', 0), '1\n'.repeat(9));
        expect(message().textContent).toContain('Höchstens 8×8');
        paste(cell('A', 0), '−1\t2·3\n√2\tπ');
        expect(message().hidden).toBe(true);
    });

    it('fügt ein angezeigtes Ergebnis in eine einzige Zelle ein', () => {
        compute('√2');
        const shown = text('.matrix-scalar');
        expect(shown).toBe('≈ 1.4142136');
        click('#matrix-tab-A');
        cell('A', 0).select();
        pressKeys('1', '2');
        expect(paste(cell('A', 0), `+ ${shown}\r\n\r\n`)).toBe(true);
        expect(cells('A')[0]).toBe('12+ ≈1.4142136');
        // Einfügen ist auch neben Getipptem ein eigener Schritt.
        undo(cell('A', 0));
        expect(cells('A')[0]).toBe('12');
        cell('A', 0).select();
        expect(paste(cell('A', 0), `${shown}\r\n\r\n`)).toBe(true);
        expect(cells('A')).toEqual(['≈1.4142136', '2', '3', '4']);
        // Unverändert fügt der Browser selbst ein.
        expect(paste(cell('A', 0), '1 + 2')).toBe(false);
        expect(paste(cell('A', 0), '1\n'.repeat(130_000))).toBe(true);
        expect(message()).toContain('Höchstens 8×8');
        expect(cells('A')).toEqual(['≈1.4142136', '2', '3', '4']);
    });

    it('übernimmt eine markierte Ergebnismatrix mit allem, was über sie feststeht', () => {
        fill('A', ['√2', '1/3', '2', '3']);
        compute('A');
        // So legt der Browser ab, was samt dem ≈ davor markiert ist.
        const { outerHTML } = query('.matrix-content .matrix-value');
        click('#matrix-tab-C');
        paste(cell('C', 0), '≈\r\n1.41421\t0.333333\r\n2\t3', `<span>≈</span>${outerHTML}`);
        const pasted = ['≈1.4142135623731', '1/3', '2', '3'];
        expect(cells('C')).toEqual(pasted);
        expect(text('#matrix-tab-C')).toBe('C2×2');
        // Welche von mehreren gemeint ist, kann niemand wissen.
        expect(paste(cell('C', 0), '1\t2', outerHTML + outerHTML)).toBe(true);
        expect(message()).toContain('Bitte nur eine markieren');
        expect(cells('C')).toEqual(pasted);
    });

    it.each([
        ['Null', ['0', '0', '0', '0']],
        ['Einheit', ['1', '0', '0', '1']],
    ])('nimmt %s mit Strg+Z zurück, wo auch immer der Fokus gerade ist', (label, filled) => {
        const key = [...query(sheet('A')).querySelectorAll('button')].find(
            (element) => element.textContent === label,
        );
        const initial = ['1', '2', '3', '4'];
        for (const target of [
            () => key ?? cell('A', 0),
            () => cell('A', 2),
            () => query('#matrix-tab-A'),
            () => document.body,
        ]) {
            key?.click();
            expect(cells('A')).toEqual(filled);
            expect(undo(target())).toBe(true);
            expect(cells('A')).toEqual(initial);
            expect(spoken()).toBe('Änderung an A zurückgenommen');
            expect(press(target(), 'Z', { ctrlKey: true, shiftKey: true })).toBe(true);
            expect(cells('A')).toEqual(filled);
            const init = { inputType: 'historyUndo', bubbles: true, cancelable: true };
            cell('A', 0).dispatchEvent(new InputEvent('beforeinput', init));
            expect(cells('A')).toEqual(initial);
        }
    });

    it('nimmt Einfügen und Speichern mit Strg+Z zurück, samt Größe', () => {
        paste(cell('A', 0), '9\t8\t7\n6\t5\t4\n3\t2\t1');
        expect(text('#matrix-tab-A')).toBe('A3×3');
        undo(cell('A', 0));
        expect([text('#matrix-tab-A'), ...cells('A')]).toEqual(['A2×2', '1', '2', '3', '4']);
        compute('2A');
        query('.matrix-store button:nth-child(2)').click();
        expect(cells('B')).toEqual(['2', '4', '6', '8']);
        undo(query('#matrix-tab-B'));
        expect(cells('B')).toEqual(['1', '0', '0', '1']);
    });

    it('überlässt Strg+Z im Ausdruck und beim Ergebnis dem Browser', () => {
        expect(undo(field())).toBe(false);
        operate('det');
        expect(undo(query('#matrix-panel-result'))).toBe(false);
        openTab('STD');
        expect(undo(document.body)).toBe(false);
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
    });

    it('prüft die Zellen nach dem Wechsel des Winkelmaßes neu', () => {
        fill('A', ['tan(90)']);
        cell('A', 0).dispatchEvent(new Event('change'));
        expect(cell('A', 0).getAttribute('aria-invalid')).toBe('true');
        click(`${sheet('A')} [data-matrix-angle]`);
        expect(cell('A', 0).hasAttribute('aria-invalid')).toBe(false);
        // Auch wenn STD es umstellt.
        openTab('STD');
        click('[data-std-angle]');
        click('[data-std-angle]');
        openTab('MAT');
        expect(cell('A', 0).getAttribute('aria-invalid')).toBe('true');
    });

    it('nennt das Winkelmaß der Zellen und schaltet es mit STD zusammen um', () => {
        const key = () => query(`${sheet('A')} [data-matrix-angle]`);
        fill('A', ['cos(60)', '0', '0', '1']);
        operate('det');
        expect(text('.matrix-scalar')).toBe('1/2');
        expect(text('.report-header h2')).toBe('det(A) DEG');
        expect(text('.report-details li span')).toBe('det(A) (DEG)');

        click('#matrix-tab-A');
        expect(key().textContent).toBe('DEG');
        key().click();
        expect(key().getAttribute('aria-label')).toBe('Winkelmaß umschalten: RAD');
        operate('det');
        expect(text('.matrix-scalar')).toBe('≈ −0.95241298');
        expect(text('.report-header h2')).toBe('det(A) RAD');
        operate('trace');
        fill('A', ['1']);
        operate('det');
        expect(text('.report-header h2')).toBe('det(A)');

        openTab('STD');
        expect(text('[data-std-unit]')).toBe('RAD');
        click('[data-std-angle]');
        openTab('MAT');
        click('#matrix-tab-A');
        expect(key().textContent).toBe('GON');
    });

    it('belegt Matrizen vor und exportiert sie', async () => {
        const press = (label: string) => {
            const target = [...query(sheet('A')).querySelectorAll('button')].find(
                (element) => element.textContent === label,
            );
            target?.click();
        };
        press('CSV');
        expect(await environment.downloads[0]?.blob.text()).toBe('1,2\r\n3,4');
        // 3/2 läse eine Tabellenkalkulation als Datum.
        fill('A', ['3/2', '-1/2', '√2', 'abc']);
        press('CSV');
        expect(await environment.downloads[1]?.blob.text()).toBe('1.5,-0.5\r\n1.4142135623731,abc');
        expect(text('.report-message')).toContain('Spalte 2: „abc“ ist keine gültige Zahl');
        press('Zufall');
        expect(cells('A').every((value) => /^-?\d$/.test(value))).toBe(true);
        press('Null');
        expect(cells('A')).toEqual(['0', '0', '0', '0']);
        press('Einheit');
        expect(cells('A')).toEqual(['1', '0', '0', '1']);
    });

    it('zeigt die fehlerhafte Zelle an', () => {
        fill('B', ['1', 'abc', '3', '4']);
        cell('B', 1).dispatchEvent(new Event('change'));
        expect(cell('B', 1).getAttribute('aria-invalid')).toBe('true');
        compute('A+B');
        expect(text('.report-message')).toContain('B, Zeile 1, Spalte 2: „abc“');
        expect(selectedTab()).toBe('B');
        expect(document.activeElement).toBe(cell('B', 1));
        fill('B', ['1', '2', '3', '4']);
        expect(cell('B', 1).hasAttribute('aria-invalid')).toBe(false);
    });

    it('kennzeichnet den Ausdruck, wenn die Meldung von ihm handelt', () => {
        const state = (): (string | null)[] => [
            field().getAttribute('aria-invalid'),
            field().getAttribute('aria-describedby'),
        ];
        compute('A+');
        expect(state()).toEqual(['true', 'matrix-message']);
        expect(text('#matrix-message')).toBe('Ausdruck unvollständig');
        type('A+B', EXPRESSION);
        expect(state()).toEqual([null, null]);
        compute('');
        expect(state()[0]).toBe('true');
        // Mit der Meldung verschwindet auch die Kennzeichnung.
        fill('A', ['1/0']);
        expect(state()[0]).toBeNull();
        compute('2A');
        expect(message()).toContain('A, Zeile 1, Spalte 1');
        expect(state()[0]).toBeNull();
    });
});

describe('Rechnen', () => {
    it.each([
        ['inverse', 'A⁻¹', ['−2 1', '3/2 −1/2']],
        ['transpose', 'Aᵀ', ['1 3', '2 4']],
        ['rref', 'RREF(A)', ['1 0', '0 1']],
        ['solve', 'A·x = B', ['−2 1', '3/2 −1/2']],
        ['lu', 'LU(A)', ['1 0', '3 1']],
        ['qr', 'QR(A)', ['0.316228 0.948683', '0.948683 −0.316228']],
    ])('führt %s aus und zeigt sofort das Ergebnis', (id, label, rows) => {
        operate(id);
        expect(selectedTab()).toBe('result');
        expect(text('.report-header h2')).toBe(label);
        expect(resultRows()).toEqual(rows);
    });

    it.each([
        ['det', '−2'],
        ['rank', '2'],
        ['trace', '5'],
        ['condition', '≈ 14.933034'],
    ])('bestimmt %s', (id, value) => {
        operate(id);
        expect(text('.matrix-scalar')).toBe(value);
    });

    it('bezieht die Operationen auf die zuletzt geöffnete Matrix', () => {
        click('#matrix-tab-C');
        expect(text('[data-matrix-operation="det"]')).toBe('det C');
        expect(text('[data-matrix-operation="solve"]')).toBe('C·x=D');
        operate('det');
        expect(field().value).toBe('det(C)');
        click('#matrix-tab-D');
        expect(text('[data-matrix-operation="solve"]')).toBe('D·x=A');
    });

    it('wertet Ausdrücke aus, auch mit Namenstasten und Tastenfeld eingegeben', () => {
        const name = (letter: string) => {
            [...document.querySelectorAll<HTMLElement>('.matrix-name-key')]
                .find((key) => key.textContent === letter)
                ?.click();
        };
        name('A');
        pressKeys('×');
        name('A');
        pressKeys('−', '2');
        name('E');
        expect(field().value).toBe('A×A−2E');
        pressKeys('=');
        expect(text('.report-header h2')).toBe('A·A − 2E');
        expect(resultRows()).toEqual(['5 10', '15 20']);
    });

    it('schaltet zwischen Bruch und Dezimalzahl um', () => {
        operate('inverse');
        query<HTMLDetailsElement>('.matrix-content details').open = true;
        click('[data-matrix-style="decimal"]');
        expect(resultRows()).toEqual(['−2 1', '1.5 −0.5']);
        expect(query<HTMLDetailsElement>('.matrix-content details').open).toBe(true);
        expect(query('.matrix-value td').title).toBe('−2');
        click('[data-matrix-style="fraction"]');
        expect(resultRows()).toEqual(['−2 1', '3/2 −1/2']);
        // Die Wahl gilt auch für den Verlauf.
        compute('sp(A)/2');
        const listed = () => text('.report-details ul strong');
        expect(listed()).toBe('5/2');
        click('[data-matrix-style="decimal"]');
        expect(listed()).toBe('2.5');
    });

    it('zeigt unhandliche Brüche einheitlich gerundet', () => {
        fill('A', ['123457/99991', '1', '0', '1']);
        compute('A·A');
        expect(text('.matrix-content .matrix-name')).toBe('≈');
        expect(resultRows()).toEqual(['1.52444 2.23468', '0 1']);
        expect(query('.matrix-value td').title).toMatch(/^\d+\/\d+$/);
    });

    it('schreibt genau ein Relationszeichen, und ≈ nur vor Gerundetem', () => {
        fill('A', ['1234567', '1', '1', '1']);
        click('[data-matrix-operation="det"]');
        click('[data-matrix-style="decimal"]');
        compute('2A');
        expect(resultRows()).toEqual(['2469134 2', '2 2']);
        expect(document.querySelector('.matrix-content .matrix-name')).toBeNull();
        compute('A/3');
        expect(text('.matrix-content .matrix-name')).toBe('≈');
        click('[data-matrix-style="fraction"]');

        fill('A', ['12.3456', '5.6789', '2.3456', '56.7891']);
        operate('inverse');
        expect(text('.matrix-content .matrix-note')).toMatch(/^det\(A\) ≈ \d+\.\d+$/);
        fill('A', ['1234567890123.5', '0', '0', '1']);
        operate('eigen');
        expect(text('.matrix-eigenvalue p')).toBe('λ ≈ 1234567900000');
    });

    it('rechnet Norm und Kondition auch bei sehr großen Einträgen', () => {
        resize('A', 4, 4);
        const rows = ['1E40 2E40 0 0', '3E40 4E40 1E40 0', '0 1E40 2E40 1E40', '0 0 1E40 3E40'];
        fill('A', rows.join(' ').split(' '));
        operate('condition');
        expect(query('.report-message').hidden).toBe(true);
        expect(text('.matrix-scalar')).toBe('≈ 11.975382');
        compute('norm(A)');
        expect(text('.matrix-scalar')).toBe('≈ 5.6937996E+40');
    });

    it('erklärt den Rechenweg', () => {
        operate('inverse');
        const steps = [...document.querySelectorAll('.report-details ol p')];
        expect(text('.matrix-content summary')).toBe('Rechenweg (3 Schritte)');
        expect(steps.map((step) => step.textContent)).toEqual([
            'Ausgangslage',
            'Z₂ − 3·Z₁',
            'Z₂ ÷ (−2)',
            'Z₁ − 2·Z₂',
        ]);
        expect(document.querySelectorAll('.is-split')).toHaveLength(8);
    });

    it('beschreibt Eigenwerte mit Vielfachheit und Eigenvektoren', () => {
        fill('A', ['2', '1', '0', '2']);
        operate('eigen');
        expect(text('.matrix-eigenvalue p')).toBe('λ = 2Vielfachheit 2');
        expect(text('.matrix-content')).toContain('Nicht diagonalisierbar');
        fill('A', ['0', '-1', '1', '0']);
        operate('eigen');
        expect(document.querySelectorAll('.matrix-eigenvalue .matrix-value')).toHaveLength(0);
        expect(text('.matrix-eigenvalue p')).toBe('λ = i');
        click('[data-matrix-style="decimal"]');
        expect(text('.matrix-eigenvalue p')).toBe('λ = i');
    });

    it('meldet Fehler, ohne das letzte Ergebnis zu verlieren', () => {
        operate('det');
        compute('A+');
        expect(text('.report-message')).toBe('Ausdruck unvollständig');
        expect(text('.matrix-scalar')).toBe('−2');
        compute('');
        expect(text('.report-message')).toContain('Bitte einen Ausdruck eingeben');
        click('#matrix-tab-A');
        expect(query('.report-message').hidden).toBe(true);
    });
});

describe('Weiterverwenden', () => {
    it('speichert Ergebnisse exakt in einer Matrix', () => {
        operate('inverse');
        query('.matrix-store button:nth-child(4)').click();
        expect(selectedTab()).toBe('D');
        expect(cells('D')).toEqual(['-2', '1', '3/2', '-1/2']);
        compute('A·D');
        expect(resultRows()).toEqual(['1 0', '0 1']);
    });

    it('verliert beim Speichern nicht, dass Zahlen gerundet sind', () => {
        fill('A', ['√2', '1', '2', '√2']);
        compute('3A');
        query('.matrix-store button:nth-child(2)').click();
        expect(cells('B')).toEqual([
            expect.stringMatching(/^≈4\.2426406871/),
            '3',
            '6',
            expect.stringMatching(/^≈4\.2426406871/),
        ]);
        operate('rank');
        expect(text('.matrix-scalar')).toBe('1');
        expect(text('.matrix-content')).toContain('Numerisch bestimmt');
        operate('inverse');
        expect(text('.report-message')).toContain('B ist numerisch singulär');
    });

    it('setzt ein gerundetes ANS erkennbar gerundet in eine Zelle', () => {
        openTab('STD');
        type('√2');
        click('#execute');
        openTab('MAT');
        fill('A', ['', '1', '2', '']);
        for (const index of [0, 3]) {
            cell('A', index).focus();
            pressKeys('Ans');
        }
        expect(cells('A')[0]).toMatch(/^≈1\.41421356/);
        operate('det');
        expect(text('.matrix-scalar')).toBe('≈ 0');
    });

    it('behält den Fokus beim Speichern und im Verlauf', () => {
        operate('inverse');
        const store = query('.matrix-store button:nth-child(2)');
        store.focus();
        store.click();
        expect(document.activeElement).toBe(query('#matrix-tab-B'));
        operate('det');
        const entry = query('.report-details ul button');
        entry.focus();
        entry.click();
        expect(document.activeElement).toBe(query('#matrix-panel-result'));
    });

    it('rechnet mit ANS weiter, zunächst mit dem Ergebnis aus STD', () => {
        openTab('STD');
        type('0.5');
        click('#execute');
        expect(display().value).toBe('0.5');
        openTab('MAT');
        compute('Ans·A');
        expect(resultRows()).toEqual(['1/2 1', '3/2 2']);
        compute('Ans·2');
        expect(resultRows()).toEqual(['1 2', '3 4']);
    });

    it('erfindet beim Weiterrechnen mit einem ungenauen ANS keine Ziffern', () => {
        fill('A', ['√2', '1', '2', '√2+1E-14']);
        operate('det');
        expect(text('.matrix-scalar')).toBe('≈ 1E−14');
        compute('Ans');
        expect(text('.matrix-scalar')).toBe('≈ 1E−14');
        compute('1000·Ans');
        expect(text('.matrix-scalar')).toBe('≈ 1E−11');
        fill('A', ['']);
        cell('A', 0).focus();
        pressKeys('Ans');
        // Die Zelle nennt nur Ziffern, auf die der wahre Wert gerundet ist: 0 ± 5E-11.
        expect(cells('A')[0]).toBe('(≈0E-10)');
        // Ein neueres Ergebnis aus einem anderen Modus gilt auch hier.
        openTab('STD');
        type('0.5');
        click('#execute');
        openTab('MAT');
        compute('Ans');
        expect(text('.matrix-scalar')).toBe('1/2');
    });

    it('führt einen Verlauf zum Anklicken und Blättern', () => {
        operate('det');
        operate('inverse');
        operate('eigen');
        expect(entries().map((entry) => entry.textContent)).toEqual([
            'eig(A)≈ 5.3722813; −0.37228132',
            'A⁻¹2×2-Matrix',
            'det(A)−2',
        ]);
        entries()[2]?.click();
        expect(text('.matrix-scalar')).toBe('−2');

        press(field(), 'ArrowUp');
        press(field(), 'ArrowUp');
        expect(field().value).toBe('A⁻¹');
        press(field(), 'ArrowDown');
        expect(field().value).toBe('eig(A)');
        press(field(), 'ArrowDown');
        expect(field().value).toBe('');
    });

    it('behält beim Blättern, was gerade getippt wird', () => {
        expect(press(field(), 'ArrowUp')).toBe(false);
        compute('det(A)');
        compute('2A');
        type('A^2+3B', EXPRESSION);
        // Ohne vorheriges ↑ gibt es nach unten nichts.
        expect(press(field(), 'ArrowDown')).toBe(false);
        expect(field().value).toBe('A^2+3B');
        for (const modifiers of [{ isComposing: true }, { shiftKey: true }, { altKey: true }]) {
            expect(press(field(), 'ArrowUp', modifiers)).toBe(false);
        }
        expect(field().value).toBe('A^2+3B');
        const seen = ['ArrowUp', 'ArrowUp', 'ArrowUp', 'ArrowDown', 'ArrowDown'].map((key) => {
            expect(press(field(), key)).toBe(true);
            return field().value;
        });
        expect(seen).toEqual(['2A', 'det(A)', 'det(A)', '2A', 'A^2+3B']);
        expect(press(field(), 'ArrowDown')).toBe(false);
        press(field(), 'Enter');
        expect(titles()[0]).toBe('A² + 3B');
    });

    it('nennt im Verlauf, womit gerechnet wurde', () => {
        openTab('STD');
        type('7');
        click('#execute');
        openTab('MAT');
        for (let count = 0; count < 2; count += 1) compute('Ans·2');
        compute('√2·Ans');
        compute('Ans+1');
        compute('A');
        compute('Ans·A');
        expect(titles()).toEqual([
            'Ans·A (Ans = [1 2; 3 4])',
            'A',
            expect.stringMatching(/^Ans \+ 1 \(Ans ≈ 39\.59/),
            '√(2)·Ans (Ans = 28)',
            'Ans·2 (Ans = 14)',
            'Ans·2 (Ans = 7)',
        ]);
        expect(text('.report-header h2')).toBe('Ans·A Ans = [1 2; 3 4]');
    });

    it('sagt, wenn sich eine benutzte Matrix geändert hat, und setzt die alte wieder ein', () => {
        const changes = () => query('.matrix-changes');
        operate('det');
        expect(changes().hidden).toBe(true);
        fill('A', ['5']);
        click('#matrix-tab-result');
        expect(text('.matrix-changes p')).toBe('A wurde seitdem geändert.');
        operate('det');
        expect(changes().hidden).toBe(true);
        expect(entries().map((entry) => entry.textContent)).toEqual([
            'det(A)14',
            'det(A) (A = [1 2; 3 4])−2',
        ]);

        entries()[1]?.click();
        expect(text('.matrix-scalar')).toBe('−2');
        expect(spoken()).toBe('det(A) (A = [1 2; 3 4]): −2');
        const restore = query('.matrix-changes button');
        expect(restore.title).toBe('A = [1 2; 3 4]');
        restore.focus();
        restore.click();
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
        expect(changes().hidden).toBe(true);
        expect(document.activeElement).toBe(query('#matrix-panel-result'));
        expect(titles()).toEqual(['det(A) (A = [5 2; 3 4])', 'det(A)']);
        // Auch das lässt sich zurücknehmen.
        click('#matrix-tab-A');
        undo(query('#matrix-tab-A'));
        expect(cells('A')).toEqual(['5', '2', '3', '4']);
    });

    it.each([
        ['Größe', () => { resize('A', 3, 3); }], // prettier-ignore
        ['Speichern', () => { query('.matrix-store button').click(); }], // prettier-ignore
        ['Einfügen', () => { paste(cell('A', 0), '9\t9'); }], // prettier-ignore
    ])('bemerkt auch eine Änderung durch %s', (_name, change) => {
        compute('2A');
        change();
        click('#matrix-tab-result');
        expect(query('.matrix-changes').hidden).toBe(false);
    });

    it('stellt mit einer früheren Rechnung auch ihr Winkelmaß wieder her', () => {
        fill('A', ['cos(60)', '0', '0', '1']);
        compute('A+B');
        click('#matrix-tab-B');
        fill('B', ['2']);
        openTab('STD');
        click('[data-std-angle]');
        openTab('MAT');
        click('#matrix-tab-result');
        expect(text('.matrix-changes p')).toBe(
            'B wurde seitdem geändert. Das Winkelmaß ist jetzt RAD.',
        );
        // Auch wenn das Ergebnis beim Wechsel zurück schon offen ist.
        openTab('STD');
        click('[data-std-angle]');
        openTab('MAT');
        expect(selectedTab()).toBe('result');
        expect(text('.matrix-changes p')).toContain('Das Winkelmaß ist jetzt GON.');
        fill('A', ['3']);
        click('#matrix-tab-result');
        expect(text('.matrix-changes p')).toContain('A und B wurden seitdem geändert.');
        click('.matrix-changes button');
        expect(cells('A')[0]).toBe('cos(60)');
        expect(text(`${sheet('A')} [data-matrix-angle]`)).toBe('DEG');
        expect(query('.matrix-changes').hidden).toBe(true);
    });

    it('hält eine geleerte 0 nicht für eine Änderung', () => {
        fill('A', ['1', '0', '0', '1']);
        operate('det');
        fill('A', ['1', '', ' 0', '1']);
        click('#matrix-tab-result');
        expect(query('.matrix-changes').hidden).toBe(true);
        expect(titles()).toEqual(['det(A)']);
    });

    it('füllt den Verlauf je Rechnung nur einmal', () => {
        compute('7');
        const observer = new MutationObserver(() => undefined);
        observer.observe(query('#matrix-panel-result'), { childList: true });
        compute('Ans·2');
        const added = observer.takeRecords().flatMap(({ addedNodes }) => [...addedNodes]);
        observer.disconnect();
        const isHistory = (node: Node) =>
            node instanceof HTMLElement && node.classList.contains('report-history');
        expect(added.filter(isHistory)).toHaveLength(1);
        expect(titles()).toEqual(['Ans·2 (Ans = 7)', '7']);
    });

    it('holt mit Strg+Z zum Text auch sein ANS und seine Stelle im Verlauf zurück', () => {
        compute('7');
        compute('Ans·2');
        const recalled = 'Ans = 7 wie in der früheren Rechnung';
        // Ein Entwurf meint das heutige ANS, auch nach dem Umweg über eine frühere Zeile.
        type('Ans+1', EXPRESSION);
        press(field(), 'ArrowUp');
        expect([field().value, message()]).toEqual(['Ans·2', recalled]);
        restoreExpression('Ans+1', 'historyUndo');
        expect(message()).toBe('');
        restoreExpression('Ans·2', 'historyRedo');
        expect(message()).toBe(recalled);
        press(field(), 'ArrowUp');
        expect(field().value).toBe('7');
        restoreExpression('Ans·2', 'historyUndo');
        expect(message()).toBe(recalled);
        // Von dort geht es im Verlauf weiter, und ↓ führt noch immer zum Entwurf.
        press(field(), 'ArrowDown');
        expect([field().value, message()]).toEqual(['Ans+1', '']);
        press(field(), 'Enter');
        expect(titles()[0]).toBe('Ans + 1 (Ans = 14)');

        // Dieselbe Schreibweise mit anderem ANS
        compute('Ans·2');
        type('Ans·2', EXPRESSION);
        press(field(), 'ArrowUp');
        expect(message()).toBe('Ans = 15 wie in der früheren Rechnung');
        restoreExpression('Ans·2', 'historyUndo');
        expect(message()).toBe('');

        // Was vor der letzten Rechnung im Feld stand, meint wieder das heutige.
        press(field(), 'ArrowUp');
        press(field(), 'Enter');
        restoreExpression('Ans·2+1', 'historyUndo');
        expect(message()).toBe('');
        press(field(), 'ArrowUp');
        press(field(), 'ArrowDown');
        expect(field().value).toBe('Ans·2+1');
        press(field(), 'Enter');
        expect(titles()[0]).toBe('Ans·2 + 1 (Ans = 30)');
    });

    it('stellt nach AC mit der Zeile auch ihr ANS wieder her', () => {
        const recalled = 'Ans = 7 wie in der früheren Rechnung';
        compute('7');
        compute('Ans·2');
        press(field(), 'ArrowUp');
        field().focus();
        click('#clear');
        expect([field().value, message()]).toEqual(['', '']);
        restoreExpression('Ans·2', 'historyUndo');
        expect(message()).toBe(recalled);

        click('#matrix-tab-A');
        cell('A', 0).focus();
        click('#clear');
        expect([field().value, message()]).toEqual(['', '']);
        undo(cell('A', 0));
        expect([field().value, message()]).toEqual(['Ans·2', recalled]);
        press(field(), 'Enter');
        expect(titles()[0]).toBe('Ans·2 (Ans = 7)');
    });

    it('rechnet eine wieder geöffnete Zeile mit ihrem ANS, bis sie überschrieben ist', () => {
        compute('7');
        compute('Ans·2');
        compute('Ans·2');
        // ANS ist jetzt 28.
        press(field(), 'ArrowUp');
        press(field(), 'ArrowUp');
        expect(message()).toBe('Ans = 7 wie in der früheren Rechnung');
        press(field(), 'Enter');
        expect(query('.report-message').hidden).toBe(true);
        expect(text('.matrix-scalar')).toBe('14');
        // Danach rechnet sie wie jede andere mit dem neuesten ANS weiter.
        press(field(), 'Enter');
        expect(titles()[0]).toBe('Ans·2 (Ans = 14)');
        field().setSelectionRange(0, field().value.length);
        pressKeys('Ans');
        press(field(), 'ArrowUp');
        press(field(), 'ArrowUp');
        click('#backspace');
        expect([field().value, message()]).toEqual([
            'Ans·',
            'Ans = 7 wie in der früheren Rechnung',
        ]);
        compute('14');

        entries()[1]?.click();
        type('Ans·3', EXPRESSION);
        expect(message()).toBe('Ans = 14 wie in der früheren Rechnung');
        press(field(), 'Enter');
        expect(titles()[0]).toBe('Ans·3 (Ans = 14)');

        for (const leave of [
            () => {
                type('', EXPRESSION);
            },
            () => {
                field().setSelectionRange(0, field().value.length);
                field().dispatchEvent(new InputEvent('beforeinput', { inputType: 'insertText' }));
            },
            () => {
                field().setSelectionRange(0, field().value.length);
                pressKeys('Ans');
            },
            () => {
                click('#clear');
            },
        ]) {
            compute('1');
            compute('Ans+1');
            compute('5');
            entries()[1]?.click();
            leave();
            compute('Ans+1');
            expect(titles()[0]).toBe('Ans + 1 (Ans = 5)');
        }
    });

    it('kopiert als Tabelle und LaTeX und speichert CSV', async () => {
        const written: string[] = [];
        const writeText = vi.fn((content: string) => {
            written.push(content);
            return Promise.resolve();
        });
        vi.stubGlobal('navigator', { language: 'de', clipboard: { writeText } });
        operate('inverse');
        const buttons = [...document.querySelectorAll<HTMLElement>('.report-export button')];
        buttons[0]?.click();
        buttons[1]?.click();
        // Zwischenablage und CSV richten sich nach derselben Sprache.
        expect(written[0]).toBe('-2\t1\n1,5\t-0,5\n\n-2');
        expect(written[1]).toContain('\\frac{3}{2}');
        await vi.waitFor(() => {
            expect(text('.copy-feedback')).toBe('Kopiert');
        });
        vi.advanceTimersByTime(3000);
        expect(text('.copy-feedback')).toBe('');

        writeText.mockRejectedValueOnce(new Error('verboten'));
        buttons[0]?.click();
        await vi.waitFor(() => {
            expect(text('.copy-feedback')).toBe('Kopieren nicht erlaubt');
        });

        fill('A', ['1.5', '-2.5', '2.5', '1.5']);
        operate('eigen');
        buttons[0]?.click();
        expect(written.at(-1)).toBe('1,5 + 2,5i\n\n1,5 - 2,5i');
        fill('A', ['1', '2', '3', '4']);
        operate('kernel');
        buttons[0]?.click();
        buttons[1]?.click();
        expect(written.slice(-2)).toEqual(['Nur der Nullvektor', '\\text{Nur der Nullvektor}']);
        operate('inverse');

        buttons[2]?.click();
        expect(environment.downloads[0]?.name).toBe('matrix-ergebnis.csv');
        expect(await environment.downloads[0]?.blob.text()).toBe('-2;1\r\n1,5;-0,5\r\n\r\n-2');
    });

    it('schreibt komplexe Eigenwerte auch in der CSV-Datei mit dem Dezimalkomma', async () => {
        vi.stubGlobal('navigator', { language: 'de', clipboard: { writeText: vi.fn() } });
        fill('A', ['1', '-2', '1', '1']);
        operate('eigen');
        query('.report-export button:nth-child(3)').click();
        const content = await environment.downloads[0]?.blob.text();
        expect(content).toBe('1 + 1,4142135623731i\r\n\r\n1 - 1,4142135623731i');
    });

    it('schreibt auch Werte mit Schranke mit dem Dezimalkomma', async () => {
        vi.stubGlobal('navigator', { language: 'de', clipboard: { writeText: vi.fn() } });
        fill('A', ['≈1', '0', '0', '≈1']);
        compute('A - 0.7E');
        query('.report-export button:nth-child(3)').click();
        const content = await environment.downloads[0]?.blob.text();
        expect(content).toBe('0,3 ± 0,5;0\r\n0;0,3 ± 0,5');
    });

    it('zeigt im Tooltip nur Ziffern, die feststehen', () => {
        const tooltips = () =>
            [...document.querySelectorAll<HTMLElement>('.matrix-value td')].map(
                ({ title }) => title,
            );
        fill('A', ['≈1.41', '1', '1', '≈1.4']);
        compute('A²');
        expect(tooltips()[0]).toBe(`≈ ${text('.matrix-value td')}`);
        fill('A', ['√(2)*1E-7', '1', '1', '1/3']);
        compute('2A');
        expect(tooltips()).toEqual(['≈ 2.8284271247462E−7', '2', '2', '≈ 0.666666666666667']);
    });

    it('liest beide Minuszeichen und zeigt überall dasselbe', () => {
        fill('A', ['−2', '-3', '1', '–1/2']);
        operate('det');
        expect(text('.matrix-scalar')).toBe('4');
        compute('Ans·(-1)');
        operate('transpose');
        expect(resultRows()).toEqual(['−2 1', '−3 −1/2']);
        fill('A', ['1', '−1', '−1', '-1']);
        operate('eigen');
        expect(text('.matrix-content')).toContain('λ = −√2 ≈ −1.4142136');
        compute('-Ans');
        const shown = [...document.querySelectorAll('.matrix-content, .report-details ul, h2')];
        // Nur das Wort „2×2-Matrix“ hat einen Bindestrich.
        expect(shown.map(({ textContent }) => textContent).join()).not.toMatch(/-(?!Matrix)/);
    });

    it('kopiert markierte Ergebnisse mit dem Minus der Tastatur', () => {
        operate('inverse');
        const copied = new Map<string, string>();
        const copy = (first: Element, last: Element): boolean => {
            copied.clear();
            document.getSelection()?.setBaseAndExtent(first, 0, last, last.childNodes.length);
            const clipboardData = {
                setData: (kind: string, data: string) => copied.set(kind, data),
            };
            const event = new Event('copy', { bubbles: true, cancelable: true });
            first.dispatchEvent(Object.assign(event, { clipboardData }));
            return event.defaultPrevented;
        };
        const fields = [...document.querySelectorAll('.matrix-content .matrix-value td')];
        const [first, second, , last] = fields;
        if (first === undefined || second === undefined || last === undefined) throw new Error('3');
        expect(copy(first, last)).toBe(true);
        expect(copied.get('text/plain')).toMatch(/^-2\s*1\s*3\/2\s*-1\/2$/);
        expect(readResultTables(copied.get('text/html') ?? '')).toEqual([
            [
                ['-2', '1'],
                ['3/2', '-1/2'],
            ],
        ]);
        // Wer schon in der Überschrift beginnt, bekommt dieselben Zahlen.
        expect(copy(query('.report-header h2'), last)).toBe(true);
        expect(copied.get('text/plain')).toMatch(/-2\s*1\s*3\/2\s*-1\/2$/);
        // Eine einzelne Zelle geht so weiter, wie sie markiert ist, und ohne Minus kopiert der Browser.
        expect(copy(first, first)).toBe(true);
        expect([...copied]).toEqual([['text/plain', '-2']]);
        expect(copy(second, second)).toBe(false);
    });

    it('sagt an, was gespeichert ist, und behält nach AC und OFF/ON nichts davon', () => {
        operate('inverse');
        query('.matrix-store button:nth-child(2)').click();
        expect(spoken()).toBe('In B gespeichert');
        for (const keys of [['#clear'], ['#power', '#power']]) {
            fill('A', ['1', '2', '3', '4']);
            operate('det');
            expect(spoken()).toBe('det(A): −2');
            keys.forEach(click);
            openTab('MAT');
            expect(spoken()).toBe('');
        }
    });

    it('leert mit AC auch vom Blatt aus Ausdruck und Ergebnis', () => {
        const isEmpty = (): boolean => {
            const isBlank = field().value === '';
            click('#matrix-tab-result');
            return isBlank && document.querySelector('#matrix-panel-result .report-empty') !== null;
        };
        operate('det');
        click('#matrix-tab-A');
        cell('A', 0).focus();
        click('#clear');
        expect(selectedTab()).toBe('A');
        expect(document.activeElement).toBe(cell('A', 0));
        expect(cells('A')).toEqual(['', '2', '3', '4']);
        // Strg+Z nimmt AC als Ganzes zurück, Strg+Y wiederholt es.
        undo(cell('A', 0));
        expect([field().value, cells('A')[0]]).toEqual(['det(A)', '1']);
        press(cell('A', 0), 'y', { ctrlKey: true });
        expect([field().value, cells('A')[0]]).toEqual(['', '']);
        expect(isEmpty()).toBe(true);
        // Der Verlauf gehört nicht zur laufenden Rechnung.
        expect(titles()).toEqual(['det(A) (A = [1 2; 3 4])']);

        // Im Ausdruck gilt AC nicht für die Matrix, das alte Ergebnis verschwindet trotzdem.
        fill('A', ['1']);
        operate('det');
        click('#matrix-tab-A');
        field().focus();
        click('#clear');
        expect(selectedTab()).toBe('A');
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
        expect(isEmpty()).toBe(true);
    });

    it('überschreibt mit Strg+Z nach AC keinen neuen Ausdruck', () => {
        operate('det');
        click('#matrix-tab-A');
        cell('A', 0).focus();
        click('#clear');
        type('2B', EXPRESSION);
        undo(cell('A', 0));
        expect([field().value, cells('A')[0]]).toEqual(['2B', '1']);
    });

    it('leert mit AC das Ergebnis und setzt sich beim Ausschalten zurück', () => {
        operate('det');
        click('#clear');
        expect(selectedTab()).toBe('A');
        expect(field().value).toBe('');
        click('#matrix-tab-result');
        expect(text('.report-empty')).toContain('Noch kein Ergebnis');
        // Je nach Anordnung stehen die Operationen darunter oder daneben.
        expect(text('.report-empty')).not.toMatch(/oben|unten|links|rechts|neben/);

        // Der geleerte Ausdruck bleibt das Ziel des Tastenfelds.
        compute('2A');
        query(EXPRESSION).focus();
        click('#clear');
        pressKeys('7');
        expect(field().value).toBe('7');
        expect(cells('A')).toEqual(['1', '2', '3', '4']);
        for (let count = 0; count < 2; count += 1) {
            query('#clear').focus();
            click('#clear');
            expect([field().value, document.activeElement]).toEqual(['', field()]);
        }

        click('#matrix-tab-A');
        cell('A', 1).focus();
        click('#clear');
        expect(cells('A')).toEqual(['1', '', '3', '4']);

        click('#power');
        click('#power');
        openTab('MAT');
        expect(cells('A')).toEqual(['1', '0', '0', '1']);
        expect(selectedTab()).toBe('A');
    });

    it.each([
        ['1', false],
        ['-12345/6788', true],
    ])('macht eine Matrix aus %s genau dann rollbar, wenn sie zu breit wird', (entry, isWide) => {
        fill('A', [entry, entry, '0', '1']);
        compute('A');
        const scroller = query('.matrix-content .matrix-overflow');
        expect(scroller.getAttribute('tabindex')).toBe(isWide ? '0' : null);
        expect(scroller.getAttribute('aria-label')).toBe(isWide ? 'Scrollbare Matrix' : null);
    });
});
