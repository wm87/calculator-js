import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    deleteBackward,
    insertText,
    replaceText,
    setText,
    setTexts,
    startAfresh,
} from '../../src/ui/text-field.ts';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    pressKeys,
    query,
    type,
    unmountApp,
} from './harness.ts';

/** Die nachgebildete Medienabfrage kennt nur eine Antwort für alle Fragen. */
const useFingers = (): void => {
    environment.prefersReducedMotion = true;
};
const target = (): Element | null => {
    const marked = document.querySelectorAll('.is-key-target');
    expect(marked.length).toBeLessThanOrEqual(1);
    return marked[0] ?? null;
};

beforeEach(() => {
    mountApp();
});
afterEach(unmountApp);

describe('Schreiben mit dem Tastenfeld', () => {
    /** Bildet den Befehl nach: Er ändert das Feld mit Fokus und meldet das selbst. */
    const installEditing = () => {
        const execCommand = vi.fn((_command: string, _ui: boolean, text: string) => {
            const field = document.activeElement as HTMLTextAreaElement;
            field.setRangeText(text, field.selectionStart, field.selectionEnd, 'end');
            field.dispatchEvent(new Event('input', { bubbles: true }));
            return true;
        });
        Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true });
        return execCommand;
    };
    afterEach(() => {
        Reflect.deleteProperty(document, 'execCommand');
    });

    it('geht durch den Verlauf des Browsers und meldet jede Änderung einmal', () => {
        const execCommand = installEditing();
        const onInput = vi.fn();
        display().addEventListener('input', onInput);
        insertText(display(), '12');
        insertText(display(), '+');
        deleteBackward(display());
        setText(display(), '7');
        expect(display().value).toBe('7');
        expect(execCommand.mock.calls).toEqual([
            ['insertText', false, '12'],
            ['insertText', false, '+'],
            ['delete', false, ''],
            ['insertText', false, '7'],
        ]);
        expect(onInput).toHaveBeenCalledTimes(4);
    });

    it('meldet auch das Leeren eines leeren Felds, das der Browser nicht meldet', () => {
        const execCommand = installEditing();
        const onInput = vi.fn();
        display().addEventListener('input', onInput);
        setText(display(), '');
        expect(execCommand).not.toHaveBeenCalled();
        expect(onInput).toHaveBeenCalledTimes(1);
    });

    it('setzt mehrere Felder zurück, das letzte mit Fokus, und lässt richtige unberührt', () => {
        const execCommand = installEditing();
        const [first, second] = [document.createElement('input'), document.createElement('input')];
        document.body.append(first, second);
        [first.value, second.value] = ['7', '0'];
        display().value = '1+2';
        setTexts([
            [first, '10'],
            [second, '0'],
            [display(), ''],
        ]);
        expect([first.value, second.value, display().value]).toEqual(['10', '0', '']);
        expect(execCommand.mock.calls).toEqual([
            ['insertText', false, '10'],
            ['delete', false, ''],
        ]);
        expect(document.activeElement).toBe(display());

        // Auch ein Feld, an dem nichts zu ändern ist, bekommt am Ende den Fokus.
        setTexts([
            [display(), ''],
            [second, '0'],
        ]);
        expect(document.activeElement).toBe(second);
    });

    it.each([
        ['ANA', '[data-calculus-expression]', '[data-calculus-to]', '1'],
        ['PLOT', '[data-plot-expr]', '[data-plot-max]', '10'],
        ['CONV', '[data-conv-input]', '[data-conv-custom-to]', 'g'],
    ])('leert mit AC in %s kein Feld am Verlauf vorbei', async (mode, main, second, expected) => {
        openTab(mode);
        await vi.waitFor(() => query(main), { timeout: 20_000 });
        if (mode === 'CONV') {
            query<HTMLSelectElement>('[data-conv-cat]').value = 'custom';
            query('[data-conv-cat]').dispatchEvent(new Event('change'));
            type('kg', '[data-conv-custom-from]');
        }
        type('2', main);
        type(mode === 'CONV' ? 'g' : '3', second);
        installEditing();
        const written = new Map<Element, string>();
        query('#calculator').addEventListener('input', ({ target }) => {
            if (target instanceof HTMLInputElement) written.set(target, target.value);
        });
        query(second).focus();
        click('#clear');
        expect(written.get(query(main))).toBe('');
        expect(query<HTMLInputElement>(second).value).toBe(expected);
        // Eine behaltene Einheit wird gar nicht erst geschrieben.
        expect(written.get(query(second))).toBe(mode === 'CONV' ? undefined : expected);
        expect(document.activeElement).toBe(query(main));
    });

    it('ersetzt einen Text, ohne Platz und Fokus des Felds zu ändern', () => {
        const siblings = [...(display().parentElement?.childNodes ?? [])];
        const onRemove = vi.spyOn(display(), 'replaceWith');
        const onInput = vi.fn();
        display().addEventListener('input', onInput);
        replaceText(display(), '1+2');
        expect(display().value).toBe('1+2');
        // Nur ein entferntes Feld vergisst seine Schritte für Strg+Z.
        expect(onRemove).toHaveBeenCalledOnce();
        expect([...(display().parentElement?.childNodes ?? [])]).toEqual(siblings);
        expect(document.activeElement).not.toBe(display());
        expect(onInput).not.toHaveBeenCalled();

        display().focus();
        replaceText(display(), '3');
        expect(document.activeElement).toBe(display());
        replaceText(display(), '3');
        expect(onRemove).toHaveBeenCalledTimes(2);
        // Anders beim Wechsel des Modus: Derselbe Text gehört dann nicht mehr zu denselben Schritten.
        startAfresh(display(), '3');
        expect(onRemove).toHaveBeenCalledTimes(3);
        expect(document.activeElement).toBe(display());

        const loose = document.createElement('input');
        replaceText(loose, '7');
        expect(loose.value).toBe('7');
        expect(loose.isConnected).toBe(false);
    });

    it('schreibt ohne Fokus unmittelbar in das Feld', () => {
        const execCommand = installEditing();
        useFingers();
        insertText(display(), '12');
        expect(execCommand).not.toHaveBeenCalled();
        expect(display().value).toBe('12');
        expect(document.activeElement).not.toBe(display());
    });
});

/** jsdom ordnet nichts an. Hier ist jedes Zeichen vor einer Marke 10 Pixel breit, das Feld 60. */
const installLayout = (): void => {
    vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(60);
    vi.spyOn(HTMLElement.prototype, 'offsetLeft', 'get').mockImplementation(function (
        this: HTMLElement,
    ) {
        let width = 0;
        for (let node = this.previousSibling; node !== null; node = node.previousSibling) {
            width += 10 * (node.textContent?.length ?? 0);
        }
        return width;
    });
};

describe('Ziel des Tastenfelds auf Touchgeräten', () => {
    it('ist ohne Finger nie gekennzeichnet', () => {
        pressKeys('1', '2');
        expect(target()).toBeNull();
    });

    it('folgt dem Modus, dem Fokus und dem Einschalter', async () => {
        useFingers();
        pressKeys('1');
        expect(target()).toBe(display());
        display().focus();
        expect(target()).toBeNull();
        display().blur();
        expect(target()).toBe(display());

        openTab('ANA');
        await vi.waitFor(() => query('[data-calculus-expression]'), { timeout: 20_000 });
        expect(target()).toBe(query('[data-calculus-expression]'));
        query('[data-calculus-to]').focus();
        query('[data-calculus-to]').blur();
        pressKeys('3');
        expect(target()).toBe(query('[data-calculus-to]'));

        click('#power');
        expect(target()).toBeNull();
        expect(query('[data-calculus-to]').getAttribute('style')).toBe('');
    });

    it('zeigt eine Auswahl, die die nächste Taste ersetzt', () => {
        useFingers();
        installLayout();
        const mark = (name: string): string => display().style.getPropertyValue(`--mark-${name}`);
        pressKeys('1', '2', '+', '3');
        expect(mark('left')).toBe('40px');
        expect(target()?.classList.contains('has-key-selection')).toBe(false);
        pressKeys('=');
        expect(display().value).toBe('15');
        expect([mark('left'), mark('width')]).toEqual(['0px', '20px']);
        expect(target()?.classList.contains('has-key-selection')).toBe(true);
        pressKeys('9');
        expect(display().value).toBe('9');
        expect(target()?.classList.contains('has-key-selection')).toBe(false);
    });

    it('rollt zur Schreibmarke, am Ende wie in der Mitte', () => {
        useFingers();
        installLayout();
        pressKeys('1', '2', '3', '4', '5', '6', '7', '8', '9');
        expect(display().scrollLeft).toBe(30);
        display().setSelectionRange(1, 1);
        pressKeys('0');
        expect(display().value).toBe('1023456789');
        expect(display().scrollLeft).toBe(20);
    });
});
