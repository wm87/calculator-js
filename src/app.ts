import { requireElement } from './ui/dom.ts';
import { createIntro } from './ui/intro.ts';
import { deleteBackward, insertText, setText } from './ui/text-field.ts';
import { enableTabKeys, markSelectedTab } from './ui/tabs.ts';
import { setupTheme } from './ui/theme.ts';
import { createLazyView } from './views/lazy.ts';
import { createStandardView } from './standard/standard-view.ts';
import type { Session, View, ViewContext, ViewId } from './views/view.ts';

const HOME = 'view0';

/** Modi mit eigenen Eingabefeldern (`panel`) verzichten auf die gemeinsame Eingabezeile. */
const VIEW_LAYOUTS: Readonly<Record<Exclude<ViewId, typeof HOME>, 'display' | 'panel'>> = {
    view1: 'panel',
    view2: 'display',
    view3: 'panel',
    view4: 'panel',
    view5: 'panel',
    view6: 'panel',
    view7: 'panel',
};

function addressOf(tab: HTMLElement): string {
    return `#${tab.textContent.trim().toLowerCase()}`;
}

/** Verbindet Tastenfeld, Moduswahl und Ein/Aus-Zustand mit den einzelnen Modi. */
export function startApp(): void {
    const wrapper = requireElement('#content-wrapper', HTMLElement);
    const display = requireElement('#display', HTMLTextAreaElement);
    const submenu = requireElement('#submenu', HTMLElement);
    const led = requireElement('#status-led', HTMLElement);
    const power = requireElement('#power', HTMLButtonElement);
    const offLayer = requireElement('#off', HTMLElement);
    const keypad = requireElement('.keypad', HTMLElement);
    const tabs = Array.from(keypad.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

    const session: Session = { ans: null, angleUnit: 'DEG' };
    const context: ViewContext = { display, submenu, session };
    const views: Readonly<Record<ViewId, View>> = {
        view0: createStandardView(context),
        view1: createLazyView('view1', 'Matrizenrechner', async () =>
            (await import('./matrix/matrix-view.ts')).createMatrixView(context),
        ),
        view2: createLazyView('view2', 'Zahlensysteme', async () =>
            (await import('./radix/radix-view.ts')).createRadixView(context),
        ),
        view3: createLazyView('view3', 'Plot', async () =>
            (await import('./plot/plot-view.ts')).createPlotView(context),
        ),
        view4: createLazyView('view4', 'Trigonometrie', async () =>
            (await import('./trigonometry/trigonometry-view.ts')).createTrigonometryView(context),
        ),
        view5: createLazyView('view5', 'Konverter', async () =>
            (await import('./units/converter-view.ts')).createConverterView(context),
        ),
        view6: createLazyView('view6', 'Fraktal', async () =>
            (await import('./fractal/fractal-view.ts')).createFractalView(context),
        ),
        view7: createLazyView('view7', 'Analysis', async () =>
            (await import('./calculus/calculus-view.ts')).createCalculusView(context),
        ),
    };

    let isOn = false;
    let activeId: ViewId = HOME;

    // Die Bedeutung der Werte steht in styles/display.css.
    const syncLayout = (): void => {
        const homeLayout = intro.isDismissed() ? 'tape' : 'intro';
        wrapper.dataset['layout'] = activeId === HOME ? homeLayout : VIEW_LAYOUTS[activeId];
    };
    const intro = createIntro(syncLayout);

    const showView = (id: ViewId): void => {
        activeId = id;
        if (id !== HOME) intro.dismiss();

        // #view0 ist nur der Startbildschirm; dessen Sichtbarkeit steuert das Intro.
        for (const section of wrapper.querySelectorAll<HTMLElement>('.view-content')) {
            if (section.id !== HOME) section.hidden = section.id !== id;
        }
        const tab = tabs.find(({ dataset }) => dataset['target'] === id);
        if (tab !== undefined) {
            markSelectedTab(tabs, tab);
            wrapper.setAttribute('aria-labelledby', tab.id);
            // Die Adresse zeigt immer auf den offenen Modus und lässt sich so weitergeben.
            const { pathname, search } = location;
            history.replaceState(null, '', id === HOME ? pathname + search : addressOf(tab));
        }

        submenu.hidden = true;
        submenu.className = '';
        submenu.replaceChildren();
        syncLayout();
        views[id].activate();
    };

    /** Öffnet den Modus zu `#frac` oder `#frac?…`; Unbekanntes bleibt ohne Wirkung. */
    const openAddress = (address: string): void => {
        const [name = '', query] = address.split('?');
        const tab = tabs.find((candidate) => addressOf(candidate) === name.toLowerCase());
        if (tab === undefined || !isOn) return;
        intro.dismiss();
        tab.click();
        if (query !== undefined) views[activeId].open?.(query);
    };

    const setPower = (next: boolean): void => {
        isOn = next;
        led.classList.toggle('on', isOn);
        led.classList.toggle('off', !isOn);
        led.setAttribute('aria-label', `Gerätestatus: ${isOn ? 'An' : 'Aus'}`);
        power.textContent = isOn ? 'OFF' : 'ON';
        offLayer.hidden = isOn;
        for (const key of keypad.querySelectorAll('button')) key.disabled = !isOn && key !== power;

        for (const section of wrapper.children) {
            if (section !== offLayer) section.toggleAttribute('inert', !isOn);
        }
        display.value = '';
        for (const view of Object.values(views)) view.reset();

        if (isOn) {
            showView(HOME);
            intro.start();
        } else {
            intro.cancel();
            submenu.hidden = true;
        }
    };

    const withField = (edit: (field: NonNullable<ReturnType<View['field']>>) => void): void => {
        intro.dismiss();
        const field = views[activeId].field();
        if (field !== null) edit(field);
    };

    enableTabKeys(tabs);
    for (const tab of tabs) {
        tab.addEventListener('click', () => {
            const id = tab.dataset['target'];
            if (id !== undefined && Object.hasOwn(views, id)) showView(id as ViewId);
        });
    }

    for (const key of keypad.querySelectorAll<HTMLButtonElement>('.btn[data-value]')) {
        key.addEventListener('click', () => {
            const value = key.dataset['value'] ?? '';
            withField((field) => {
                insertText(field, views[activeId].translateKey?.(value) ?? value);
            });
        });
    }

    const execute = (): void => {
        intro.dismiss();
        views[activeId].execute();
    };

    power.addEventListener('click', () => {
        setPower(!isOn);
    });
    requireElement('#clear', HTMLButtonElement).addEventListener('click', () => {
        withField((field) => {
            setText(field, '');
        });
        views[activeId].clear();
    });
    requireElement('#backspace', HTMLButtonElement).addEventListener('click', () => {
        withField(deleteBackward);
    });
    requireElement('#execute', HTMLButtonElement).addEventListener('click', execute);
    display.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' || event.shiftKey || event.isComposing) return;
        event.preventDefault();
        execute();
    });

    window.addEventListener('hashchange', () => {
        openAddress(location.hash);
    });

    setupTheme();
    const requested = location.hash;
    setPower(true);
    openAddress(requested);
}
