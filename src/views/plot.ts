import { requireElement } from '../ui/dom.ts';
import type { View, ViewContext } from './view.ts';

/** Lädt Chart.js und mathjs erst, wenn der PLOT-Modus zum ersten Mal geöffnet wird. */
export function createLazyPlotView(context: ViewContext): View {
    const root = requireElement('#view3', HTMLElement);
    const status = requireElement('[data-plot-status]', HTMLElement);
    let view: View | null = null;
    let isLoading = false;

    const load = async (): Promise<void> => {
        isLoading = true;
        status.textContent = 'Plot wird geladen …';
        status.hidden = false;
        try {
            const { createPlotView } = await import('../plot/plot-view.ts');
            view = createPlotView(context);
            status.hidden = true;
            if (!root.hidden) view.activate();
        } catch (error) {
            status.textContent =
                'Plot konnte nicht geladen werden. Bitte Verbindung prüfen und PLOT erneut öffnen.';
            console.error('Plot-Modul konnte nicht geladen werden:', error);
        } finally {
            isLoading = false;
        }
    };

    return {
        field: () => view?.field() ?? null,
        activate: () => {
            if (view !== null) view.activate();
            else if (!isLoading) void load();
        },
        execute: () => view?.execute(),
        clear: () => view?.clear(),
        reset: () => view?.reset(),
    };
}
