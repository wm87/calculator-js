import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startApp } from '../../src/app.ts';

const page = readFileSync('index.html', 'utf8');

// eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- wie querySelector
function query<T extends HTMLElement = HTMLElement>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (element === null) throw new Error(`Nicht gefunden: ${selector}`);
    return element;
}

const display = (): HTMLTextAreaElement => query('#display');
const click = (selector: string): void => {
    query(selector).click();
};
const openTab = (label: string): void => {
    const tab = [...document.querySelectorAll<HTMLElement>('[role=tab]')].find(
        (element) => element.textContent.trim() === label,
    );
    tab?.click();
};
const text = (selector: string): string => query(selector).textContent;
const type = (value: string, selector = '#display'): void => {
    const field = query<HTMLInputElement>(selector);
    field.value = value;
    field.dispatchEvent(new Event('input', { bubbles: true }));
};
const press = (element: HTMLElement, key: string): void => {
    element.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
};
const calculate = (expression: string): void => {
    type(expression);
    click('#execute');
};
const results = (): string[] =>
    [...document.querySelectorAll('.std-tape-res > span:first-child')].map((el) => el.textContent);
const cells = (matrix: 'A' | 'B'): string[] =>
    [...document.querySelectorAll<HTMLInputElement>(`#matrix${matrix} input`)].map(
        (el) => el.value,
    );
const fillMatrix = (matrix: 'A' | 'B', values: string[]): void => {
    document.querySelectorAll<HTMLInputElement>(`#matrix${matrix} input`).forEach((input, i) => {
        input.value = values[i] ?? '';
    });
};

let reducedMotion = false;
const downloads: { readonly name: string; readonly blob: Blob }[] = [];

beforeEach(() => {
    vi.useFakeTimers();
    reducedMotion = false;
    localStorage.clear();
    downloads.length = 0;
    vi.stubGlobal('matchMedia', () => ({
        get matches() {
            return reducedMotion;
        },
    }));

    let blob = new Blob();
    URL.createObjectURL = (source) => {
        blob = source as Blob;
        return 'blob:test';
    };
    URL.revokeObjectURL = () => undefined;
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
        this: HTMLAnchorElement,
    ) {
        downloads.push({ name: this.download, blob });
    });

    const parsed = new DOMParser().parseFromString(page, 'text/html');
    parsed.querySelectorAll('script').forEach((script) => {
        script.remove();
    });
    document.head.replaceChildren(...parsed.head.childNodes);
    document.body.replaceChildren(...parsed.body.childNodes);
    startApp();
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
});

describe('Start und Gerät', () => {
    it('zeigt das Intro und danach den Verlauf', () => {
        expect(query('#view0').hidden).toBe(false);
        vi.advanceTimersByTime(4300);
        expect(query('#view0').hidden).toBe(true);
        expect(query('#content-wrapper').dataset['layout']).toBe('tape');
    });

    it('überspringt das Intro bei reduzierter Bewegung', () => {
        reducedMotion = true;
        click('#power');
        click('#power');
        expect(query('#view0').hidden).toBe(true);
    });

    it('sperrt im ausgeschalteten Zustand alles außer dem Einschalter und vergisst die Sitzung', () => {
        calculate('2+3');
        click('#power');
        const enabled = [...document.querySelectorAll<HTMLButtonElement>('.keypad button')].filter(
            (key) => !key.disabled,
        );
        expect(enabled.map((key) => key.id)).toEqual(['power']);
        vi.advanceTimersByTime(10_000);
        expect(query('#off').hidden).toBe(false);

        click('#power');
        expect(query('#off').hidden).toBe(true);
        expect(display().value).toBe('');
        expect(text('[data-std-ans]')).toBe('ANS: –');
    });

    it('wechselt das Theme und merkt es sich', () => {
        expect(document.documentElement.dataset['theme']).toBe('dark');
        click('#theme-toggle');
        expect(document.documentElement.dataset['theme']).toBe('light');
        expect(localStorage.getItem('casio-fx-007-theme')).toBe('light');
        click('#theme-toggle');
        expect(document.documentElement.dataset['theme']).toBe('dark');
    });

    it('funktioniert auch bei gesperrtem Speicher', () => {
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new DOMException('gesperrt', 'SecurityError');
        });
        click('#theme-toggle');
        expect(document.documentElement.dataset['theme']).toBe('light');
    });

    it('bedient die Modi mit den Pfeiltasten', () => {
        press(query('#tab-view0'), 'ArrowLeft');
        expect(document.activeElement?.id).toBe('tab-view6');
        expect(query('#view6').hidden).toBe(false);
        press(query('#tab-view6'), 'ArrowRight');
        expect(query('#tab-view0').getAttribute('aria-selected')).toBe('true');
        expect(query('#tab-view6').tabIndex).toBe(-1);
        press(query('#tab-view0'), 'End');
        press(query('#tab-view6'), 'Home');
        press(query('#tab-view0'), 'a');
        expect(document.activeElement?.id).toBe('tab-view0');
    });
});

describe('STD', () => {
    it('rechnet über das Tastenfeld', () => {
        for (const value of ['5', '5', '−', '6']) click(`.btn[data-value="${value}"]`);
        click('#backspace');
        click('.btn[data-value="5"]');
        press(display(), 'Enter');
        expect(display().value).toBe('50');
        expect(results()).toEqual(['= 50']);
    });

    it('löscht mit ⌫ eine Auswahl', () => {
        type('12345');
        display().setSelectionRange(1, 4);
        click('#backspace');
        expect(display().value).toBe('15');
    });

    it('rechnet mit ANS in voller Genauigkeit weiter', () => {
        calculate('1÷3');
        calculate('×3');
        expect(display().value).toBe('1');
        calculate('10^21');
        calculate('Ans+1');
        expect(display().value).toBe('1E+21');
        calculate(`${display().value}×2`);
        expect(display().value).toBe('2E+21');
    });

    it('verändert eigenständige mod-Ausdrücke nicht durch ANS', () => {
        calculate('2');
        calculate('5 mod 3');
        expect(display().value).toBe('2');
    });

    it('zeigt Fehler an und behält die Eingabe', () => {
        calculate('5÷0');
        expect(display().value).toBe('5÷0');
        expect(text('.std-tape-status')).toBe('Division durch null');
        type('5÷1');
        expect(query('.std-tape-status').hidden).toBe(true);
        calculate('');
        expect(results()).toEqual([]);
    });

    it('blättert im Verlauf und übernimmt Einträge', () => {
        calculate('1+1');
        calculate('2+2');
        press(display(), 'ArrowUp');
        press(display(), 'ArrowUp');
        press(display(), 'ArrowUp');
        expect(display().value).toBe('1+1');
        press(display(), 'ArrowDown');
        expect(display().value).toBe('2+2');
        press(display(), 'ArrowDown');
        expect(display().value).toBe('');
        click('.std-tape-item');
        expect(display().value).toBe('2');
        click('#clear');
        expect(results()).toEqual([]);
    });
});

describe('MAT', () => {
    beforeEach(() => {
        openTab('MAT');
        fillMatrix('A', ['1', '2', '3', '4']);
    });

    it.each([
        ['add', ['2', '2', '3', '5']],
        ['sub', ['0', '2', '3', '3']],
        ['mul', ['1', '2', '3', '4']],
        ['transA', ['1', '3', '2', '4']],
        ['transB', ['1', '0', '0', '1']],
        ['invA', ['-2', '1', '1.5', '-0.5']],
        ['invB', ['1', '0', '0', '1']],
    ])('%s', (action, expected) => {
        click(`[data-mat-action=${action}]`);
        expect([...document.querySelectorAll('#result td')].map((el) => el.textContent)).toEqual(
            expected,
        );
    });

    it('zeigt Determinante und Verlauf', () => {
        click('[data-mat-action=detA]');
        expect(text('.result-scalar')).toBe('-2');
        expect(text('#history')).toContain('det(A)-2');
        click('#clearHistory');
        expect(text('#history')).toContain('Noch keine');
    });

    it('nennt den Grund eines Fehlers', () => {
        fillMatrix('A', ['1', '2', '2', '4']);
        click('[data-mat-action=invA]');
        expect(text('#result')).toContain('singulär');
        fillMatrix('A', ['1', 'abc', '2', '4']);
        click('[data-mat-action=add]');
        expect(text('#result')).toContain('A, Zeile 1, Spalte 2');
        click('#downloadA');
        expect(downloads).toHaveLength(0);
    });

    it('ändert Größe und Inhalt der Matrizen', () => {
        query<HTMLInputElement>('#rowsA').value = '99';
        query<HTMLInputElement>('#colsA').value = '1';
        click('[data-mat-action=resize]');
        expect(cells('A')).toEqual(['1', '3', '0', '0', '0', '0', '0', '0']);
        click('[data-mat-action=swap]');
        expect(cells('A')).toEqual(['1', '0', '0', '1']);
        expect(cells('B')).toHaveLength(8);
        click('[data-mat-action=random]');
        expect(cells('A').every((value) => Math.abs(Number(value)) <= 9)).toBe(true);
        click('[data-mat-action=identity]');
        expect(cells('A')).toEqual(['1', '0', '0', '1']);
    });

    it('übernimmt Ergebnisse, exportiert CSV und nimmt Tastenfeldeingaben an', async () => {
        fillMatrix('A', ['123456789,5', '0', '0', '1']);
        click('[data-mat-action=transA]');
        click('.result-actions button:last-child');
        expect(cells('B')[0]).toBe('123456789.5');
        click('#downloadB');
        expect(downloads[0]?.name).toBe('matrix-B.csv');
        expect(await downloads[0]?.blob.text()).toBe('123456789.5,0\r\n0,1');

        click('.btn[data-value="7"]');
        const cell = query<HTMLInputElement>('#matrixA td:nth-child(2) input');
        cell.focus();
        cell.select();
        click('.btn[data-value="7"]');
        expect(cells('A')[1]).toBe('7');
        click('#execute');
        click('#clear');
        expect(text('#result')).toBe('');
    });
});

describe('BIN', () => {
    const outputs = (): string[] =>
        [...document.querySelectorAll('[data-base-out]')].map((el) => el.textContent);

    it('zeigt alle Basen live und wechselt die Eingabebasis', () => {
        openTab('BIN');
        type('182');
        expect(outputs()).toEqual(['182', '10110110', '266', 'B6']);
        click('[data-base-mode=HEX]');
        expect(display().value).toBe('B6');
        type('ff');
        click('#execute');
        expect(display().value).toBe('FF');
        expect(outputs()[0]).toBe('255');
        type('xyz');
        expect(text('[data-base-status]')).toBe('Ungültige Ziffern für HEX');
        click('#execute');
        click('[data-base-mode=OCT]');
        expect(display().value).toBe('xyz');
        click('#clear');
        expect(text('[data-base-status]')).toBe('Aktive Basis: Oktal (8)');
    });

    it('rechnet jenseits der sicheren Ganzzahlen exakt', () => {
        openTab('BIN');
        type('18446744073709551615');
        expect(outputs()[3]).toBe('FFFFFFFFFFFFFFFF');
    });
});

describe('TRIG', () => {
    it('rechnet live in DEG und RAD', () => {
        openTab('TRIG');
        click('#submenu [data-value="sin("]');
        expect(text('[data-trig-result]')).toBe('Ausdruck unvollständig');
        expect(query('[data-trig-result]').classList).not.toContain('is-error');
        type('sin(30)');
        expect(text('[data-trig-result]')).toBe('= 0.5');
        click('[data-trig-unit=RAD]');
        expect(text('[data-trig-result]')).toBe('= -0.988031624093');
        click('[data-trig-unit=DEG]');
        click('#execute');
        expect(display().value).toBe('0.5');
        expect(text('[data-trig-expr]')).toBe('sin(30) (DEG)');
        calculate('tan(90)');
        expect(text('[data-trig-result]')).toBe('Tangens nicht definiert');
        expect(query('[data-trig-result]').classList).toContain('is-error');
        calculate('');
        expect(text('[data-trig-result]')).toBe('Bereit für Eingabe');
    });
});

describe('CONV', () => {
    const choose = (selector: string, value: string): void => {
        const select = query<HTMLSelectElement>(selector);
        select.value = value;
        select.dispatchEvent(new Event('change', { bubbles: true }));
    };
    const output = (): string => text('[data-conv-output]');

    it('rechnet live, tauscht Einheiten und führt einen Verlauf', () => {
        openTab('CONV');
        expect(output()).toBe('0.001 km');
        choose('[data-conv-cat]', 'temperature');
        choose('[data-conv-to]', 'F');
        type('0', '[data-conv-input]');
        expect(output()).toBe('32 °F');
        click('[data-conv-swap]');
        expect(output()).toBe('-17.7777777778 °C');
        click('.conv-history-item');
        expect(query<HTMLInputElement>('[data-conv-input]').value).toBe('-17.7777777778');
        type('-500', '[data-conv-input]');
        expect(text('[data-conv-status]')).toContain('Nullpunkts');
        type('abc', '[data-conv-input]');
        press(query('[data-conv-input]'), 'Enter');
        expect(text('[data-conv-status]')).toBe('Ungültige Zahl.');
        click('#clear');
        expect(output()).toBe('–');
        expect(document.querySelector('.conv-history-item')).toBeNull();
    });

    it('übernimmt ANS und Tastenfeldeingaben', () => {
        openTab('CONV');
        click('[data-conv-ans]');
        expect(text('[data-conv-status]')).toBe('Noch kein ANS-Ergebnis vorhanden.');
        openTab('STD');
        calculate('2×21');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(output()).toBe('0.042 km');
        click('.btn[data-value="0"]');
        click('#execute');
        expect(output()).toBe('0.42 km');
    });
});
