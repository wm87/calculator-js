import { requireElement } from './ui/dom.ts';
import { createIntro } from './ui/intro.ts';
import { deleteBackward, insertText, setText } from './ui/text-field.ts';
import { setupTheme } from './ui/theme.ts';
import { createConverterView } from './views/converter.ts';
import { createLazyView } from './views/lazy.ts';
import { createMatrixView } from './views/matrix.ts';
import { createNumberBaseView } from './views/number-base.ts';
import { createStandardView } from './views/standard.ts';
import { createTrigonometryView } from './views/trigonometry.ts';
import type { Session, View, ViewContext, ViewId } from './views/view.ts';

const HOME = 'view0';

/** Modi mit eigenen Eingabefeldern (`panel`) verzichten auf die gemeinsame Eingabezeile. */
const VIEW_LAYOUTS: Readonly<Record<Exclude<ViewId, typeof HOME>, 'display' | 'panel'>> = {
    view1: 'panel',
    view2: 'display',
    view3: 'panel',
    view4: 'display',
    view5: 'panel',
    view6: 'panel',
};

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
        view1: createMatrixView(),
        view2: createNumberBaseView(context),
        view3: createLazyView('view3', 'Plot', async () =>
            (await import('./plot/plot-view.ts')).createPlotView(context),
        ),
        view4: createTrigonometryView(context),
        view5: createConverterView(context),
        view6: createLazyView('view6', 'Fraktal', async () =>
            (await import('./fractal/fractal-view.ts')).createFractalView(context),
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
        for (const tab of tabs) {
            const isSelected = tab.dataset['target'] === id;
            tab.setAttribute('aria-selected', String(isSelected));
            tab.tabIndex = isSelected ? 0 : -1;
            if (isSelected) wrapper.setAttribute('aria-labelledby', tab.id);
        }

        submenu.hidden = true;
        submenu.classList.remove('plot-submenu');
        submenu.replaceChildren();
        syncLayout();
        views[id].activate();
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

    tabs.forEach((tab, index) => {
        tab.addEventListener('click', () => {
            const id = tab.dataset['target'];
            if (id !== undefined && Object.hasOwn(views, id)) showView(id as ViewId);
        });
        tab.addEventListener('keydown', (event) => {
            const target = {
                ArrowRight: tabs[(index + 1) % tabs.length],
                ArrowLeft: tabs.at(index - 1),
                Home: tabs[0],
                End: tabs.at(-1),
            }[event.key];
            if (target === undefined) return;
            event.preventDefault();
            target.focus();
            target.click();
        });
    });

    for (const key of keypad.querySelectorAll<HTMLButtonElement>('.btn[data-value]')) {
        key.addEventListener('click', () => {
            withField((field) => {
                insertText(field, key.dataset['value'] ?? '');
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

    setupTheme();
    setPower(true);
}
