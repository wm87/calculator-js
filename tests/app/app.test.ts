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

describe('Eingabezeile', () => {
    it('löscht mit ⌫ eine Auswahl', () => {
        type('12345');
        display().setSelectionRange(1, 4);
        click('#backspace');
        expect(display().value).toBe('15');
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
