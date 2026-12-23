import { beforeEach, describe, expect, it, vi } from 'vitest';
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
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        expect(load).toHaveBeenCalledOnce();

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

    it('meldet Ladefehler und erlaubt einen neuen Versuch', async () => {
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

        lazy.activate();
        await vi.waitFor(() => {
            expect(view.activate).toHaveBeenCalledOnce();
        });
        report.mockRestore();
    });
});
