import { requireElement } from '../ui/dom.ts';
import type { View, ViewId } from './view.ts';

/**
 * Stellvertreter für einen umfangreichen Modus, dessen Code erst beim ersten Öffnen geladen wird.
 * Die Ansicht braucht ein Statuselement (`role="status"`) für Lade- und Fehlermeldungen.
 */
export function createLazyView(id: ViewId, name: string, load: () => Promise<View>): View {
    const root = requireElement(`#${id}`, HTMLElement);
    const status = requireElement(`#${id} > [role="status"]`, HTMLElement);
    let view: View | null = null;
    let isLoading = false;

    const open = async (): Promise<void> => {
        isLoading = true;
        status.textContent = `${name} wird geladen …`;
        status.hidden = false;
        try {
            view = await load();
            status.hidden = true;
            if (!root.hidden) view.activate();
        } catch (error) {
            status.textContent = `${name} konnte nicht geladen werden. Bitte Verbindung prüfen und den Modus erneut öffnen.`;
            console.error(`${name}-Modul konnte nicht geladen werden:`, error);
        } finally {
            isLoading = false;
        }
    };

    return {
        field: () => view?.field() ?? null,
        translateKey: (value) => view?.translateKey?.(value) ?? value,
        activate: () => {
            if (view !== null) view.activate();
            else if (!isLoading) void open();
        },
        execute: () => view?.execute(),
        clear: () => view?.clear(),
        reset: () => view?.reset(),
    };
}
