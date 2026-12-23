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
const selectedTab = (): string => query('.matrix-tabs [aria-selected="true"]').id.slice(11);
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

function paste(input: HTMLInputElement, content: string): boolean {
    input.focus();
    const event = new Event('paste', { bubbles: true, cancelable: true });
    Object.assign(event, { clipboardData: { getData: () => content } });
    input.dispatchEvent(event);
    return event.defaultPrevented;
}

beforeEach(async () => {
    mountApp();
    openTab('MAT');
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
        expect(text('.matrix-message')).toContain('Höchstens 8×8');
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
        expect(text('.matrix-message')).toContain('B, Zeile 1, Spalte 2: „abc“');
        expect(selectedTab()).toBe('B');
        expect(document.activeElement).toBe(cell('B', 1));
        fill('B', ['1', '2', '3', '4']);
        expect(cell('B', 1).hasAttribute('aria-invalid')).toBe(false);
    });
});

describe('Rechnen', () => {
    it.each([
        ['inverse', 'A⁻¹', ['-2 1', '3/2 -1/2']],
        ['transpose', 'Aᵀ', ['1 3', '2 4']],
        ['rref', 'RREF(A)', ['1 0', '0 1']],
        ['solve', 'A·x = B', ['-2 1', '3/2 -1/2']],
        ['lu', 'LU(A)', ['1 0', '3 1']],
        ['qr', 'QR(A)', ['0.316228 0.948683', '0.948683 -0.316228']],
    ])('führt %s aus und zeigt sofort das Ergebnis', (id, label, rows) => {
        operate(id);
        expect(selectedTab()).toBe('result');
        expect(text('.matrix-header h2')).toBe(label);
        expect(resultRows()).toEqual(rows);
    });

    it.each([
        ['det', '-2'],
        ['rank', '2'],
        ['trace', '5'],
        ['condition', '14.933034'],
    ])('bestimmt %s', (id, value) => {
        operate(id);
        expect(text('.matrix-scalar')).toBe(value);
    });

    it('bezieht die Operationen auf die zuletzt geöffnete Matrix', () => {
        click('#matrix-tab-C');
        expect(text('[data-matrix-operation="det"]')).toBe('det C');
        expect(text('[data-matrix-operation="solve"]')).toBe('C·x=D');
        operate('det');
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('det(C)');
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
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('A×A−2E');
        pressKeys('=');
        expect(text('.matrix-header h2')).toBe('A·A − 2E');
        expect(resultRows()).toEqual(['5 10', '15 20']);
    });

    it('schaltet zwischen Bruch und Dezimalzahl um', () => {
        operate('inverse');
        query<HTMLDetailsElement>('.matrix-content details').open = true;
        click('[data-matrix-style="decimal"]');
        expect(resultRows()).toEqual(['-2 1', '1.5 -0.5']);
        expect(query<HTMLDetailsElement>('.matrix-content details').open).toBe(true);
        expect(query('.matrix-value td').title).toBe('-2');
        click('[data-matrix-style="fraction"]');
        expect(resultRows()).toEqual(['-2 1', '3/2 -1/2']);
    });

    it('zeigt unhandliche Brüche einheitlich gerundet', () => {
        fill('A', ['123457/99991', '1', '0', '1']);
        compute('A·A');
        expect(text('.matrix-content .matrix-name')).toBe('≈');
        expect(resultRows()).toEqual(['1.52444 2.23468', '0 1']);
        expect(query('.matrix-value td').title).toMatch(/^\d+\/\d+$/);
    });

    it('erklärt den Rechenweg', () => {
        operate('inverse');
        const steps = [...document.querySelectorAll('.matrix-details ol p')];
        expect(text('.matrix-content summary')).toBe('Rechenweg (3 Schritte)');
        expect(steps.map((step) => step.textContent)).toEqual([
            'Ausgangslage',
            'Z₂ − 3·Z₁',
            'Z₂ ÷ (-2)',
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
        expect(text('.matrix-message')).toBe('Ausdruck unvollständig');
        expect(text('.matrix-scalar')).toBe('-2');
        compute('');
        expect(text('.matrix-message')).toContain('Bitte einen Ausdruck eingeben');
        click('#matrix-tab-A');
        expect(query('.matrix-message').hidden).toBe(true);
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

    it('führt einen Verlauf zum Anklicken und Blättern', () => {
        operate('det');
        operate('inverse');
        operate('eigen');
        const entries = () => [
            ...document.querySelectorAll<HTMLElement>('.matrix-details ul button'),
        ];
        expect(entries().map((entry) => entry.textContent)).toEqual([
            'eig(A)5.3722813; -0.37228132',
            'A⁻¹2×2-Matrix',
            'det(A)-2',
        ]);
        entries()[2]?.click();
        expect(text('.matrix-scalar')).toBe('-2');

        const field = query<HTMLInputElement>(EXPRESSION);
        press(field, 'ArrowUp');
        press(field, 'ArrowUp');
        expect(field.value).toBe('A⁻¹');
        press(field, 'ArrowDown');
        expect(field.value).toBe('eig(A)');
        press(field, 'ArrowDown');
        expect(field.value).toBe('');
    });

    it('kopiert als Tabelle und LaTeX und speichert CSV', async () => {
        const written: string[] = [];
        const writeText = vi.fn((content: string) => {
            written.push(content);
            return Promise.resolve();
        });
        vi.stubGlobal('navigator', { language: 'de', clipboard: { writeText } });
        operate('inverse');
        const buttons = [...document.querySelectorAll<HTMLElement>('.matrix-export button')];
        buttons[0]?.click();
        buttons[1]?.click();
        expect(written[0]).toMatch(/^-2\t1\n1[.,]5\t-0[.,]5\n\n-2$/);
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

        buttons[2]?.click();
        expect(environment.downloads[0]?.name).toBe('matrix-ergebnis.csv');
        expect(await environment.downloads[0]?.blob.text()).toBe('-2,1\r\n1.5,-0.5\r\n\r\n-2');
    });

    it('leert mit AC das Ergebnis und setzt sich beim Ausschalten zurück', () => {
        operate('det');
        click('#clear');
        expect(selectedTab()).toBe('A');
        expect(query<HTMLInputElement>(EXPRESSION).value).toBe('');
        click('#matrix-tab-result');
        expect(text('.matrix-empty')).toContain('Noch kein Ergebnis');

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
});
