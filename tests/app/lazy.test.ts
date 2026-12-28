import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createLazyView } from '../../src/views/lazy.ts';
import type { View } from '../../src/views/view.ts';

function createSpyView(): View {
    return {
        field: vi.fn(() => null),
        activate: vi.fn(),
        execute: vi.fn(),
        clear: vi.fn(),
        reset: vi.fn(),
    };
}

const status = (): Element | null => document.querySelector('[role="status"]');
const section = (): HTMLElement | null => document.querySelector('section');

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('createLazyView', () => {
    beforeEach(() => {
        const section = document.createElement('section');
        section.id = 'view6';
        const message = document.createElement('p');
        message.setAttribute('role', 'status');
        section.append(message);
        document.body.replaceChildren(section);
    });

    it('lädt den Modus genau einmal und reicht danach alles durch', async () => {
        const view = createSpyView();
        const load = vi.fn(() => Promise.resolve(view));
        const lazy = createLazyView('view6', 'Test', load);
        lazy.reset();
        lazy.execute();
        lazy.clear();
        expect(lazy.field()).toBeNull();
        expect(load).not.toHaveBeenCalled();

        lazy.activate();
        lazy.activate();
        expect(status()?.textContent).toBe('Test wird geladen …');
        // Laden ist kein Fehler und sieht auch nicht so aus.
        expect(status()?.classList.contains('is-loading')).toBe(true);
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        expect(load).toHaveBeenCalledOnce();
        // PLOT zeigt in derselben Zeile später seine Eingabefehler.
        expect(status()?.classList.contains('is-loading')).toBe(false);

        lazy.activate();
        lazy.execute();
        lazy.clear();
        lazy.reset();
        lazy.field();
        expect(view.activate).toHaveBeenCalledTimes(2);
        for (const spy of [view.execute, view.clear, view.reset, view.field]) {
            expect(spy).toHaveBeenCalledOnce();
        }
    });

    it('reicht Angaben aus der Adresse weiter, auch wenn sie vor dem Laden eintreffen', async () => {
        const open = vi.fn();
        const lazy = createLazyView('view6', 'Test', () =>
            Promise.resolve({ ...createSpyView(), open }),
        );
        lazy.activate();
        lazy.open?.('a=1');
        await vi.waitFor(() => {
            expect(open).toHaveBeenCalledExactlyOnceWith('a=1');
        });
        lazy.open?.('b=2');
        expect(open).toHaveBeenLastCalledWith('b=2');
    });

    it('erscheint nicht, wenn der Modus beim Eintreffen verlassen ist', async () => {
        const open = vi.fn();
        const view = { ...createSpyView(), open };
        let finish: (view: View) => void = () => undefined;
        const loading = new Promise<View>((resolve) => {
            finish = resolve;
        });
        const onShow = vi.fn();
        const lazy = createLazyView('view6', 'Test', () => loading, onShow);
        lazy.activate();
        lazy.open?.('a=1');
        section()?.toggleAttribute('hidden', true);
        finish(view);
        await loading;
        await Promise.resolve();
        expect(view.activate).not.toHaveBeenCalled();
        expect(onShow).not.toHaveBeenCalled();

        // Beim nächsten Öffnen gilt der Ausschnitt aus der Adresse, genau einmal.
        section()?.toggleAttribute('hidden', false);
        lazy.activate();
        lazy.activate();
        expect(open).toHaveBeenCalledExactlyOnceWith('a=1');
    });

    it('vergisst beim Ausschalten die Angaben aus der Adresse', async () => {
        const open = vi.fn();
        const onShow = vi.fn();
        const view = { ...createSpyView(), open };
        const lazy = createLazyView('view6', 'Test', () => Promise.resolve(view), onShow);
        lazy.activate();
        lazy.open?.('a=1');
        lazy.reset();
        await vi.waitFor(() => {
            expect(onShow).toHaveBeenCalledOnce();
        });
        expect(open).not.toHaveBeenCalled();
    });

    it('fragt den geladenen Modus nach seinen Tasten', async () => {
        const accepts = vi.fn((value: string) => value !== 'x');
        const view = { ...createSpyView(), accepts };
        const lazy = createLazyView('view6', 'Test', () => Promise.resolve(view));
        expect(lazy.accepts?.('x')).toBe(true);
        lazy.activate();
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        expect(lazy.accepts?.('x')).toBe(false);
        expect(lazy.accepts?.('7')).toBe(true);
    });

    it('überlässt der App das Leeren, solange der Modus es nicht selbst erledigt', async () => {
        const clearFields = vi.fn(() => true);
        const view = { ...createSpyView(), clearFields };
        const lazy = createLazyView('view6', 'Test', () => Promise.resolve(view));
        expect(lazy.clearFields?.()).toBe(false);
        lazy.activate();
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        expect(lazy.clearFields?.()).toBe(true);
        expect(clearFields).toHaveBeenCalledOnce();
    });

    it('meldet Ladefehler, bietet Neuladen an und erlaubt einen neuen Versuch', async () => {
        const reload = vi.fn();
        vi.stubGlobal('location', { reload });
        const report = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const view = createSpyView();
        const load = vi
            .fn<() => Promise<View>>()
            .mockRejectedValueOnce(new Error('offline'))
            .mockResolvedValueOnce(view);
        const lazy = createLazyView('view6', 'Test', load);

        lazy.activate();
        await vi.waitFor(() => {
            expect(status()?.textContent).toContain('konnte nicht geladen werden');
        });
        expect(report).toHaveBeenCalledOnce();
        expect(status()?.classList.contains('is-loading')).toBe(false);
        expect(status()?.textContent).toContain('neue Version');
        expect(reload).not.toHaveBeenCalled();
        status()?.querySelector('button')?.click();
        expect(reload).toHaveBeenCalledOnce();

        lazy.activate();
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        expect(status()?.querySelector('button')).toBeNull();
        report.mockRestore();
    });
});
