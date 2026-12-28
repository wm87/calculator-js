import { isBrowserShortcut, requireElement, setFlag } from './ui/dom.ts';
import { enableFormulaCopy } from './ui/formula-copy.ts';
import { createIntro } from './ui/intro.ts';
import { createKeyTarget } from './ui/key-target.ts';
import { deleteBackward, focusField, insertText, setText, startAfresh } from './ui/text-field.ts';
import { enableTabKeys, markSelectedTab } from './ui/tabs.ts';
import { setupTheme } from './ui/theme.ts';
import { enableTouchKeys } from './ui/touch-keys.ts';
import { createLazyView } from './views/lazy.ts';
import { Session } from './views/session.ts';
import { createStandardView } from './standard/standard-view.ts';
import type { View, ViewContext, ViewId } from './views/view.ts';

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

/** Nur FRAC liest Angaben hinter dem Fragezeichen der Adresse; woanders hätten sie keine Wirkung. */
const LINKED_VIEW: ViewId = 'view6';

function addressOf(tab: HTMLElement): string {
    return `#${tab.textContent.trim().toLowerCase()}`;
}

/** Ob ein Tastendruck ein Zeichen schreibt; AltGr meldet sich unter Windows als Strg und Alt. */
const isCharacter = (event: KeyboardEvent): boolean =>
    event.key.length === 1 &&
    event.key !== ' ' &&
    (event.getModifierState('AltGraph') || !isBrowserShortcut(event));

/** Verbindet Tastenfeld, Moduswahl und Ein/Aus-Zustand mit den einzelnen Modi. */
export function startApp(): void {
    const calculator = requireElement('#calculator', HTMLElement);
    const wrapper = requireElement('#content-wrapper', HTMLElement);
    const display = requireElement('#display', HTMLTextAreaElement);
    const submenu = requireElement('#submenu', HTMLElement);
    const led = requireElement('#status-led', HTMLElement);
    const power = requireElement('#power', HTMLButtonElement);
    const offLayer = requireElement('#off', HTMLElement);
    const keypad = requireElement('.keypad', HTMLElement);
    const tabs = Array.from(keypad.querySelectorAll<HTMLButtonElement>('[role="tab"]'));

    const session = new Session();
    const context: ViewContext = {
        display,
        submenu,
        session,
        writeDetails: (query) => {
            details = query;
            writeAddress();
        },
    };
    const lazy = (id: ViewId, name: string, load: () => Promise<View>): View =>
        createLazyView(id, name, load, () => {
            sync();
            focusIdle();
        });
    const views: Readonly<Record<ViewId, View>> = {
        view0: createStandardView(context),
        view1: lazy('view1', 'Matrizenrechner', async () =>
            (await import('./matrix/matrix-view.ts')).createMatrixView(context),
        ),
        view2: lazy('view2', 'Zahlensysteme', async () =>
            (await import('./radix/radix-view.ts')).createRadixView(context),
        ),
        view3: lazy('view3', 'Plot', async () =>
            (await import('./plot/plot-view.ts')).createPlotView(context),
        ),
        view4: lazy('view4', 'Trigonometrie', async () =>
            (await import('./trigonometry/trigonometry-view.ts')).createTrigonometryView(context),
        ),
        view5: lazy('view5', 'Konverter', async () =>
            (await import('./units/converter-view.ts')).createConverterView(context),
        ),
        view6: lazy('view6', 'Fraktal', async () =>
            (await import('./fractal/fractal-view.ts')).createFractalView(context),
        ),
        view7: lazy('view7', 'Analysis', async () =>
            (await import('./calculus/calculus-view.ts')).createCalculusView(context),
        ),
    };

    let isOn = false;
    let activeId: ViewId = HOME;
    /** Angaben hinter dem Fragezeichen der Adresse; sie gelten, bis der offene Modus eigene schreibt. */
    let details = '';
    /** Text der Eingabezeile je Modus. Dieselben Zeichen hießen im anderen womöglich etwas anderes. */
    const texts = new Map<ViewId, string>();

    // Die Bedeutung der Werte steht in styles/display.css.
    const syncLayout = (): void => {
        const homeLayout = intro.isDismissed() ? 'tape' : 'intro';
        wrapper.dataset['layout'] = activeId === HOME ? homeLayout : VIEW_LAYOUTS[activeId];
    };
    const intro = createIntro(() => {
        syncLayout();
        syncTarget();
        focusIdle();
    });
    /** Hat nichts den Fokus, etwa nach dem Laden oder nach „Zurück“, ginge Getipptes sonst verloren. */
    const focusIdle = (): void => {
        const field = views[activeId].field();
        if (field === null || !intro.isDismissed()) return;
        // Niedrige Fenster rollen; dort soll die Seite trotzdem oben beginnen.
        if (document.activeElement === document.body) focusField(field, { preventScroll: true });
    };

    const activeTab = (): HTMLButtonElement | undefined =>
        tabs.find(({ dataset }) => dataset['target'] === activeId);

    /** Sperrt Tasten, die der offene Modus gerade nicht lesen kann; ausgeschaltet alle. */
    const syncKeys = (): void => {
        const { accepts } = views[activeId];
        for (const key of keypad.querySelectorAll('button')) {
            const value = key.dataset['value'];
            const isReadable = value === undefined || (accepts?.(value) ?? true);
            const isUsable = key === power || (isOn && isReadable);
            // Eine gesperrte Taste verlöre den Fokus ins Leere.
            if (!isUsable && key === document.activeElement) (isOn ? activeTab() : power)?.focus();
            key.disabled = !isUsable;
        }
    };

    const followTarget = createKeyTarget();
    const syncTarget = (): void => {
        followTarget(isOn ? views[activeId].field() : null);
    };
    const sync = (): void => {
        syncKeys();
        syncTarget();
    };

    /** #view0 ist nur der Startbildschirm; dessen Sichtbarkeit steuert das Intro. */
    const showSection = (id: ViewId): void => {
        for (const section of wrapper.querySelectorAll<HTMLElement>('.view-content')) {
            if (section.id !== HOME) section.hidden = section.id !== id;
        }
    };

    /** Die Adresse zeigt immer auf den offenen Modus mit seinen Angaben und lässt sich so weitergeben. */
    const writeAddress = (): void => {
        const { pathname, search } = location;
        const tab = activeTab();
        const isHome = activeId === HOME || tab === undefined;
        const query = details === '' ? '' : `?${details}`;
        history.replaceState(null, '', isHome ? pathname + search : addressOf(tab) + query);
    };

    const showView = (id: ViewId): void => {
        // Wer einen Modus erneut öffnet, etwa weil er nicht geladen werden konnte, behält den Link.
        if (id !== activeId) {
            details = '';
            texts.set(activeId, display.value);
            // Auch bei gleichem Text gehören die Schritte für Strg+Z zum anderen Modus.
            startAfresh(display, texts.get(id) ?? '');
        }
        activeId = id;
        if (id !== HOME) intro.dismiss();

        showSection(id);
        const tab = activeTab();
        if (tab !== undefined) {
            markSelectedTab(tabs, tab);
            wrapper.setAttribute('aria-labelledby', tab.id);
        }
        writeAddress();

        // Der Fehler gehörte zur Eingabe des anderen Modus.
        setFlag(display, 'aria-invalid', false);
        submenu.hidden = true;
        submenu.className = '';
        submenu.replaceChildren();
        syncLayout();
        // Verborgene Felder vergessen, wie weit sie gerollt waren; das Ziel beginnt deshalb neu.
        followTarget(null);
        views[id].activate();
        sync();
    };

    /** Öffnet den Modus zu `#frac` oder `#frac?…` und meldet, ob es ihn gibt. */
    const openAddress = (address: string): boolean => {
        const [name = '', query] = address.split('?');
        const tab = tabs.find((candidate) => addressOf(candidate) === name.toLowerCase());
        if (tab === undefined) return false;
        tab.click();
        intro.dismiss();
        if (query !== undefined && activeId === LINKED_VIEW) {
            // Schon jetzt: Lädt der Modus noch oder scheitert er, hilft Neuladen sonst nicht weiter.
            details = query;
            writeAddress();
            views[activeId].open?.(query);
        }
        sync();
        return true;
    };

    const setPower = (next: boolean): void => {
        isOn = next;
        led.classList.toggle('on', isOn);
        led.classList.toggle('off', !isOn);
        led.setAttribute('aria-label', `Gerätestatus: ${isOn ? 'An' : 'Aus'}`);
        power.textContent = isOn ? 'OFF' : 'ON';
        offLayer.hidden = isOn;

        for (const section of [...wrapper.children, submenu]) {
            if (section !== offLayer) section.toggleAttribute('inert', !isOn);
        }
        session.reset();
        texts.clear();
        startAfresh(display, '');
        for (const view of Object.values(views)) view.reset();

        if (isOn) {
            activeId = HOME;
            showView(HOME);
            intro.start();
        } else {
            intro.cancel();
            submenu.hidden = true;
            // Ein Modus, der noch lädt, erkennt daran, dass er nicht mehr erscheinen soll.
            showSection(HOME);
            sync();
        }
    };

    const withField = (edit: (field: NonNullable<ReturnType<View['field']>>) => void): void => {
        intro.dismiss();
        const field = views[activeId].field();
        if (field !== null) edit(field);
    };

    enableTabKeys(tabs);
    enableTouchKeys(keypad, submenu);
    for (const tab of tabs) {
        tab.addEventListener('click', () => {
            const id = tab.dataset['target'];
            if (id !== undefined && Object.hasOwn(views, id)) showView(id as ViewId);
        });
    }

    for (const key of keypad.querySelectorAll<HTMLButtonElement>('.btn[data-value]')) {
        key.addEventListener('click', () => {
            const value = key.dataset['value'] ?? '';
            const { handleKey, translateKey } = views[activeId];
            withField((field) => {
                if (handleKey?.(value) === true) return;
                insertText(field, translateKey?.(value) ?? value);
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
            if (views[activeId].clearFields?.() !== true) setText(field, '');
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
    // Schon vor der Taste selbst, damit sie nicht in die verdeckte Eingabezeile schreibt.
    submenu.addEventListener('click', intro.dismiss, { capture: true });
    // Feld, Auswahl, Basis und ANS bestimmen mit, welche Tasten lesbar sind.
    for (const type of ['click', 'change', 'focusin', 'keyup'] as const) {
        calculator.addEventListener(type, sync);
    }
    calculator.addEventListener('focusout', syncTarget);

    // Auch die Tastatur beendet den Startbildschirm; ihr erstes Zeichen kommt schon im Feld an.
    window.addEventListener('keydown', (event) => {
        if (!isOn || intro.isDismissed() || !isCharacter(event)) return;
        intro.dismiss();
        display.focus({ preventScroll: true });
    });

    window.addEventListener('hashchange', () => {
        if (!isOn) return;
        // STD steht ohne Zusatz in der Adresse, auch nach „Zurück“.
        const { hash } = location;
        if (hash === '') showView(HOME);
        else if (!openAddress(hash)) writeAddress();
        // Was jetzt verborgen ist, gäbe den Fokus sonst erst ab, wenn neu gezeichnet ist. Die
        // gemeinsame Eingabezeile behält ihn; auf Telefonen schlösse sich mit ihm die Tastatur.
        const focused = document.activeElement;
        const isHidden = wrapper.contains(focused) && focused?.getClientRects().length === 0;
        if (isHidden && focused instanceof HTMLElement) focused.blur();
        focusIdle();
    });

    enableFormulaCopy();
    setupTheme();
    const requested = location.hash;
    setPower(true);
    openAddress(requested);
    // Bis hierher ist alles gut gegangen; mit OFF und ON erscheint der Startbildschirm noch einmal.
    requireElement('.boot-failure', HTMLElement).remove();
}
