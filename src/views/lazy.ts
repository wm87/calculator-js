import { button, requireElement } from '../ui/dom.ts';
import type { View, ViewId } from './view.ts';

/**
 * Meldet einen gescheiterten Ladeversuch. Nach einer neuen Veröffentlichung gibt es die alten
 * Dateien nicht mehr; dann hilft nur Neuladen. Es geschieht nicht von selbst, weil dabei alle
 * Eingaben verloren gehen.
 */
function showLoadError(status: HTMLElement, name: string): void {
    status.classList.remove('is-loading');
    status.replaceChildren(
        `${name} konnte nicht geladen werden. Bitte Verbindung prüfen und den Modus erneut öffnen. `,
        'Hilft das nicht, gibt es eine neue Version der Seite. ',
        button(
            'Neu laden',
            () => {
                location.reload();
            },
            { title: 'Seite neu laden; Eingaben und Verlauf gehen verloren' },
        ),
    );
}

/**
 * Stellvertreter für einen umfangreichen Modus, dessen Code erst beim ersten Öffnen geladen wird.
 * Die Ansicht braucht ein Statuselement (`role="status"`) für Lade- und Fehlermeldungen.
 * `onShow` meldet der App, dass der Modus nach dem Laden erschienen ist.
 */
export function createLazyView(
    id: ViewId,
    name: string,
    load: () => Promise<View>,
    onShow: () => void = () => undefined,
): View {
    const root = requireElement(`#${id}`, HTMLElement);
    const status = requireElement(`#${id} > [role="status"]`, HTMLElement);
    let view: View | null = null;
    let isLoading = false;
    /** Angaben aus der Adresse, die vor dem ersten Erscheinen eingetroffen sind */
    let pendingQuery: string | null = null;

    const show = (loaded: View): void => {
        const query = pendingQuery;
        pendingQuery = null;
        loaded.activate();
        if (query !== null) loaded.open?.(query);
    };

    const open = async (): Promise<void> => {
        isLoading = true;
        status.textContent = `${name} wird geladen …`;
        status.classList.add('is-loading');
        try {
            view = await load();
            status.textContent = '';
            status.classList.remove('is-loading');
            // Inzwischen kann ein anderer Modus offen oder das Gerät ausgeschaltet sein.
            if (root.hidden) return;
            show(view);
            onShow();
        } catch (error) {
            showLoadError(status, name);
            console.error(`${name}-Modul konnte nicht geladen werden:`, error);
        } finally {
            isLoading = false;
        }
    };

    return {
        field: () => view?.field() ?? null,
        accepts: (value) => view?.accepts?.(value) ?? true,
        handleKey: (value) => view?.handleKey?.(value) ?? false,
        translateKey: (value) => view?.translateKey?.(value) ?? value,
        activate: () => {
            if (view !== null) show(view);
            else if (!isLoading) void open();
        },
        execute: () => view?.execute(),
        clearFields: () => view?.clearFields?.() ?? false,
        clear: () => view?.clear(),
        open: (query) => {
            if (view === null) pendingQuery = query;
            else view.open?.(query);
        },
        reset: () => {
            pendingQuery = null;
            view?.reset();
        },
    };
}
