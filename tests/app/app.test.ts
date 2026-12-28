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
    visit,
} from './harness.ts';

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
        type('2+3');
        click('#execute');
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

    it('beginnt nach dem Einschalten im Gradmaß, auch wenn TRIG nie offen war', () => {
        click('[data-std-angle]');
        expect(text('[data-std-unit]')).toBe('RAD');
        click('#power');
        click('#power');
        expect(text('[data-std-unit]')).toBe('DEG');
        type('sin(30)');
        click('#execute');
        expect(display().value).toBe('0.5');
    });

    it('bleibt aus, wenn ein Modus erst danach fertig geladen ist', async () => {
        openTab('BIN');
        click('#power');
        await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
        await Promise.resolve();
        const submenu = query('#submenu');
        expect(submenu.hidden).toBe(true);
        expect(submenu.hasAttribute('inert')).toBe(true);
        expect(submenu.children).toHaveLength(0);
        expect(query('#view2').hidden).toBe(true);
        click('#power');
        expect(submenu.hasAttribute('inert')).toBe(false);
        openTab('BIN');
        expect(query('[data-radix-insert="XOR"]').isConnected).toBe(true);
        expect(submenu.hidden).toBe(false);
    });

    it('beendet das Intro mit jeder Taste des Untermenüs', () => {
        click('[data-std-insert="sin("]');
        expect(query('#content-wrapper').dataset['layout']).toBe('tape');
        type(`${display().value}30)`);
        expect(query('[data-std-preview]').hidden).toBe(false);
        click('#power');
        click('#power');
        click('[data-std-memory="M+"]');
        expect(query('#content-wrapper').dataset['layout']).toBe('tape');
        expect(query('.std-shell [role="alert"]').hidden).toBe(false);
    });

    it('beendet den Startbildschirm mit dem ersten getippten Zeichen und schreibt es ins Feld', () => {
        for (const [key, modifiers] of [
            ['Shift', {}],
            ['Enter', {}],
            [' ', {}],
            ['r', { ctrlKey: true }],
            ['d', { altKey: true }],
        ] as const) {
            expect(press(document.body, key, modifiers)).toBe(false);
            expect(query('#view0').hidden, key).toBe(false);
        }
        // Der Browser schreibt das Zeichen danach in das Feld, das jetzt den Fokus hat.
        expect(press(document.body, '1')).toBe(false);
        expect(query('#view0').hidden).toBe(true);
        expect(document.activeElement).toBe(display());

        // AltGr meldet sich unter Windows als Strg und Alt.
        click('#power');
        query('#power').focus();
        press(query('#power'), '7');
        expect(query('#view0').hidden).toBe(true);
        click('#power');
        press(query('#power'), '|', { ctrlKey: true, altKey: true, modifierAltGraph: true });
        expect(query('#view0').hidden).toBe(true);
        expect(document.activeElement).toBe(display());

        // Ausgeschaltet nimmt das Gerät nichts an, auch wenn der Startbildschirm noch lief.
        click('#power');
        click('#power');
        click('#power');
        query('#power').focus();
        press(query('#power'), '7');
        expect(query('#view0').hidden).toBe(false);
        expect(document.activeElement).toBe(query('#power'));
    });

    it('stellt die Schreibmarke nach dem Laden ins Eingabefeld, ohne jemandem den Fokus zu nehmen', async () => {
        expect(document.activeElement).toBe(document.body);
        vi.advanceTimersByTime(4300);
        expect(document.activeElement).toBe(display());
        for (const [address, field] of [
            ['#std', '#display'],
            ['#ana', '[data-calculus-expression]'],
        ] as const) {
            unmountApp();
            mountApp(address);
            await vi.waitFor(
                () => {
                    expect(document.activeElement).toBe(query(field));
                },
                { timeout: 20_000 },
            );
        }

        unmountApp();
        mountApp();
        query('#theme-toggle').focus();
        vi.advanceTimersByTime(4300);
        expect(document.activeElement).toBe(query('#theme-toggle'));

        // Auf Telefonen öffnete der Fokus die Bildschirmtastatur; die Abfrage kennt nur eine Antwort.
        unmountApp();
        mountApp();
        environment.prefersReducedMotion = true;
        vi.advanceTimersByTime(4300);
        expect(document.activeElement).toBe(document.body);
    });

    it('gibt den Fokus nach „Zurück“ und „Vorwärts“ dem Feld des Modus', async () => {
        unmountApp();
        mountApp('#std');
        const expectFocus = (selector: string): Promise<void> =>
            vi.waitFor(
                () => {
                    expect(document.activeElement).toBe(query(selector));
                },
                { timeout: 20_000 },
            );
        await expectFocus('#display');
        const modes = [
            ['#ana', '[data-calculus-expression]'],
            ['#trig', '[data-trig-input]'],
            ['', '#display'],
        ] as const;
        // In der zweiten Runde sind die Modi schon geladen und erscheinen sofort.
        for (const [address, field] of [...modes, ...modes]) {
            visit(address);
            await expectFocus(field);
        }

        // Wer den Modus über das Tastenfeld wechselt oder woanders steht, bleibt dort.
        query('#theme-toggle').focus();
        visit('#ana');
        expect(document.activeElement).toBe(query('#theme-toggle'));
    });

    it('nimmt den Hinweis auf einen Ladefehler weg, sobald die App läuft', () => {
        expect(document.querySelector('.boot-failure')).toBeNull();
        expect(query('#view0').hidden).toBe(false);
    });

    it('druckt immer in hellen Farben und kehrt danach zur Auswahl zurück', () => {
        const themes: (string | undefined)[] = [];
        const note = (): void => {
            themes.push(document.documentElement.dataset['theme']);
        };
        // Graphen zeichnen sich auf dieses Ereignis hin neu.
        document.addEventListener('themechange', note);
        window.dispatchEvent(new Event('beforeprint'));
        expect(query('#theme-toggle').getAttribute('aria-pressed')).toBe('false');
        window.dispatchEvent(new Event('afterprint'));
        document.removeEventListener('themechange', note);
        expect(themes).toEqual(['light', 'dark']);
        expect(localStorage).toHaveLength(0);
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

    it('streicht Angaben aus der Adresse, die der Modus nicht liest', () => {
        unmountApp();
        mountApp('#plot?x');
        expect(query('#view3').hidden).toBe(false);
        expect(location.hash).toBe('#plot');
        visit('#plot?f=julia');
        expect(location.hash).toBe('#plot');
        visit('#bin?x');
        expect(location.hash).toBe('#bin');
        visit('#std?x');
        expect(location.hash).toBe('');
    });

    it('ignoriert unbekannte Adressen', () => {
        unmountApp();
        mountApp('#unbekannt');
        expect(query('#view0').hidden).toBe(false);
        expect(location.hash).toBe('');
    });

    it('folgt „Zurück“ bis zur Adresse ohne Zusatz und berichtigt unbekannte', () => {
        visit('#mat');
        expect(query('#view1').hidden).toBe(false);
        visit('#gibtsnicht');
        expect(query('#view1').hidden).toBe(false);
        expect(location.hash).toBe('#mat');
        visit('');
        expect(query('#tab-view0').getAttribute('aria-selected')).toBe('true');
        expect(query('#view1').hidden).toBe(true);
        expect(location.hash).toBe('');
        click('#power');
        visit('#gibtsnicht');
        expect(location.hash).toBe('#gibtsnicht');
        expect(query('#off').hidden).toBe(false);
    });

    it('überlässt Tastenkürzel mit Pfeilen dem Browser', async () => {
        openTab('TRIG');
        await vi.waitFor(() => query('.circle-handle'), { timeout: 20_000 });
        openTab('BIN');
        await vi.waitFor(() => query('[data-base-converter]'), { timeout: 20_000 });
        type('5');
        for (const selector of ['#tab-view2', '[data-bit]', '.circle-handle']) {
            const target = query(selector);
            for (const modifier of ['altKey', 'ctrlKey', 'metaKey']) {
                expect(press(target, 'ArrowLeft', { [modifier]: true }), modifier).toBe(false);
            }
            expect(press(target, 'End', { shiftKey: true }), selector).toBe(true);
        }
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
