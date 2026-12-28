import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProblemList } from '../../src/fractal/problems.ts';
import { mountApp, openTab, query, text, unmountApp } from './harness.ts';

/** Zusagen an Vorleseprogramme, die axe nicht prüfen kann: Es fehlte nur etwas, falsch wäre nichts. */
describe('Name des Inhaltsbereichs', () => {
    afterEach(unmountApp);

    it('folgt dem gewählten Modus', () => {
        mountApp();
        for (const label of ['STD', 'BIN', 'CONV', 'STD']) {
            openTab(label);
            const id = query('#content-wrapper').getAttribute('aria-labelledby') ?? '';
            expect(text(`#${id}`).trim()).toBe(label);
        }
    });
});

describe('Statuszeile der nachgeladenen Modi', () => {
    afterEach(unmountApp);

    it('bleibt auch leer im Dokument, sonst würde ihre nächste Meldung nicht vorgelesen', async () => {
        mountApp('#bin');
        const lines = [...document.querySelectorAll<HTMLElement>('.view-status')];
        expect(lines).toHaveLength(7);
        const line = query('#view2 > .view-status');
        expect(line.textContent).toBe('Zahlensysteme wird geladen …');
        await vi.waitFor(() => query('#submenu:not([hidden])'), { timeout: 20_000 });
        expect(line.textContent).toBe('');
        expect(lines.filter(({ hidden }) => hidden)).toEqual([]);
    });
});

describe('Liste der Probleme', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('schreibt dieselbe Meldung nicht noch einmal, sonst würde sie wieder vorgelesen', () => {
        const list = createProblemList();
        document.body.append(list.element);
        list.set('Feld', 'Fehler');
        const observer = new MutationObserver(() => undefined);
        observer.observe(list.element, { childList: true, characterData: true, subtree: true });
        list.set('Feld', 'Fehler');
        expect(observer.takeRecords()).toHaveLength(0);
        list.set('Feld', 'Anderer Fehler');
        expect(observer.takeRecords()).not.toHaveLength(0);
        observer.disconnect();
    });
});
