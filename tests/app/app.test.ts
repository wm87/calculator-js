import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    press,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

const calculate = (expression: string): void => {
    type(expression);
    click('#execute');
};
const results = (): string[] =>
    [...document.querySelectorAll('.std-tape-res > span:first-child')].map((el) => el.textContent);

beforeEach(() => {
    mountApp();
});
afterEach(unmountApp);

describe('Start und Gerät', () => {
    it('zeigt das Intro und danach den Verlauf', () => {
        expect(query('#view0').hidden).toBe(false);
        vi.advanceTimersByTime(4300);
        expect(query('#view0').hidden).toBe(true);
        expect(query('#content-wrapper').dataset['layout']).toBe('tape');
    });

    it('überspringt das Intro bei reduzierter Bewegung', () => {
        environment.prefersReducedMotion = true;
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

    it('führt die Adresse mit und öffnet Modi per Direktlink', () => {
        openTab('BIN');
        expect(location.hash).toBe('#bin');
        openTab('STD');
        expect(location.hash).toBe('');

        location.hash = '#conv';
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        expect(query('#view5').hidden).toBe(false);
        click('#power');
        location.hash = '#trig';
        window.dispatchEvent(new HashChangeEvent('hashchange'));
        expect(query('#view4').hidden).toBe(true);
    });

    it.each([
        ['#TRIG', '#view4'],
        ['#std', '#display'],
    ])('startet mit %s ohne Intro direkt im Modus', (address, selector) => {
        unmountApp();
        mountApp(address);
        expect(query('#view0').hidden).toBe(true);
        expect(query(selector).hidden).toBe(false);
    });

    it('ignoriert unbekannte Adressen', () => {
        unmountApp();
        mountApp('#unbekannt');
        expect(query('#view0').hidden).toBe(false);
        expect(location.hash).toBe('');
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
