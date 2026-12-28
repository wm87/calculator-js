import { CalculatorError } from '../core/errors.ts';
import { button, h } from './dom.ts';
import { enableTabKeys, markSelectedTab } from './tabs.ts';

export interface ReportTab<Name extends string> {
    readonly name: Name;
    readonly label: string;
    /** Eigene Klassen für Flächen, die nicht rollen und deshalb keinen Fokus brauchen */
    readonly className?: string;
}

export interface TabbedReport<Name extends string> {
    readonly tablist: HTMLElement;
    readonly tabs: Readonly<Record<Name, HTMLButtonElement>>;
    readonly panels: Readonly<Record<Name, HTMLElement>>;
    readonly selected: () => Name;
    readonly select: (name: Name) => void;
}

/**
 * Reiter mit ihren Bereichen nach dem ARIA-Muster. `prefix` macht die Kennungen eindeutig:
 * `plot-tab-graph` steuert `plot-panel-graph`. Der erste Reiter ist gewählt; `onSelect` meldet jede
 * spätere Wahl, nachdem der Bereich sichtbar ist.
 */
export function createTabbedReport<Name extends string>(
    prefix: string,
    label: string,
    definitions: readonly [ReportTab<Name>, ...ReportTab<Name>[]],
    onSelect: (name: Name) => void = () => undefined,
): TabbedReport<Name> {
    const tabId = (name: Name): string => `${prefix}-tab-${name}`;
    const panelId = (name: Name): string => `${prefix}-panel-${name}`;
    const record = <Item>(create: (tab: ReportTab<Name>) => Item): Readonly<Record<Name, Item>> =>
        Object.fromEntries(definitions.map((tab) => [tab.name, create(tab)])) as Record<Name, Item>;

    const panels = record(({ name, className }) =>
        h('div', {
            id: panelId(name),
            class: className ?? 'report-panel report-result',
            role: 'tabpanel',
            'aria-labelledby': tabId(name),
            // Ein rollender Bereich muss auch mit der Tastatur erreichbar sein.
            ...(className === undefined && { tabindex: 0 }),
        }),
    );
    const tabs = record(({ name, label: text }) =>
        button(
            text,
            () => {
                select(name);
            },
            { id: tabId(name), role: 'tab', 'aria-controls': panelId(name) },
        ),
    );
    const order = definitions.map(({ name }) => tabs[name]);
    enableTabKeys(order);

    let [{ name: selected }] = definitions;
    const show = (name: Name): void => {
        selected = name;
        markSelectedTab(order, tabs[name]);
        for (const { name: other } of definitions) panels[other].hidden = other !== name;
    };
    const select = (name: Name): void => {
        show(name);
        onSelect(name);
    };
    show(selected);

    return {
        tablist: h('div', { class: 'report-tabs', role: 'tablist', 'aria-label': label }, ...order),
        tabs,
        panels,
        selected: () => selected,
        select,
    };
}

export type MessageTone = 'error' | 'info' | 'warning';

/** Unfertiges ist nur beim Tippen kein Fehler; mit `=` ist die Eingabe abgeschlossen. */
export const toneOf = (error: unknown, isTyping = true): MessageTone =>
    isTyping && error instanceof CalculatorError && error.code === 'incomplete' ? 'info' : 'error';

export interface ReportMessage {
    readonly element: HTMLElement;
    /** Ein leerer Text nimmt die Meldung zurück. */
    readonly show: (text: string, tone?: MessageTone) => void;
}

/**
 * Meldungszeile; Fehler werden sofort vorgelesen, bloße Hinweise mit `status` danach. Ein Bereich mit
 * `status` bleibt auch leer im Dokument, denn vorgelesen wird nur, was sich in einem schon bekannten
 * ändert. Lange Meldungen rollen in sich und sind dann mit der Tabulatortaste erreichbar.
 */
export function createReportMessage(
    role: 'alert' | 'status' = 'alert',
    attributes: Readonly<Record<string, boolean | string>> = {},
): ReportMessage {
    const isAlert = role === 'alert';
    const element = h('p', { class: 'report-message', role, hidden: isAlert, ...attributes });
    const syncScrolling = (): void => {
        const isScrolling = element.scrollHeight > element.clientHeight + 1;
        if (isScrolling) element.tabIndex = 0;
        // Wer die Meldung gerade liest, verlöre sonst den Fokus.
        else if (document.activeElement !== element) element.removeAttribute('tabindex');
    };
    window.addEventListener('resize', syncScrolling);
    return {
        element,
        show: (text, tone = 'error') => {
            element.textContent = text;
            element.className = `report-message is-${tone}`;
            element.hidden = isAlert && text === '';
            element.scrollTop = 0;
            syncScrolling();
        },
    };
}

/** Platzhalter in einem Bereich, zu dem es noch nichts gibt */
export const renderEmpty = (text: string): HTMLElement => h('p', { class: 'report-empty' }, text);

type Content = Node | string;

/** Tasten mit zwei Texten: links, worum es geht, rechts eine Anmerkung oder das Ergebnis */
function createEntry(title: string, rest: HTMLElement, onChoose: () => void): HTMLButtonElement {
    const entry = button('', onChoose);
    entry.append(h('span', {}, title), rest);
    return entry;
}

export interface Example {
    readonly source: string;
    readonly note: string;
    readonly onChoose: () => void;
}

/** Einstieg für den leeren Zustand: Beispiele zum Antippen */
export const renderExamples = (intro: string, examples: readonly Example[]): HTMLElement =>
    h(
        'div',
        { class: 'report-examples' },
        renderEmpty(intro),
        ...examples.map(({ source, note, onChoose }) =>
            createEntry(source, h('small', {}, note), onChoose),
        ),
    );

/** Kennwerte untereinander, je mit ihrer Bezeichnung */
export const renderFacts = (
    facts: readonly (readonly [label: string, content: Content])[],
    className = 'report-facts',
): HTMLElement =>
    h(
        'dl',
        { class: className },
        ...facts.flatMap(([label, content]) => [h('dt', {}, label), h('dd', {}, content)]),
    );

/** Rechenweg: je Schritt die Regel und darunter, was sie ergibt */
export const renderSteps = (
    steps: readonly (readonly [rule: string, ...content: readonly Content[]])[],
): HTMLElement =>
    h(
        'ol',
        { class: 'report-steps' },
        ...steps.map(([rule, ...content]) => h('li', {}, h('p', {}, rule), ...content)),
    );

const MAX_HISTORY = 30;

/** Stellt eine Rechnung an den Anfang des Verlaufs; die ältesten entfallen. */
export const remember = <Entry>(history: readonly Entry[], entry: Entry): readonly Entry[] =>
    [entry, ...history].slice(0, MAX_HISTORY);

export interface HistoryItem {
    readonly title: string;
    readonly result: string;
    readonly onChoose: () => void;
}

/** Verlauf, der im offenen Modus schon zu sehen ist; die verborgenen Modi haben je ihren eigenen. */
const shownHistory = (): HTMLDetailsElement | null =>
    document.querySelector('.view-content:not([hidden]) .report-history');

/**
 * Aufklappbarer Verlauf; ohne Einträge gibt es keinen. Er ersetzt den bisherigen des Modus und ist
 * auf- oder zugeklappt wie dieser. Aufzurufen ist er deshalb, solange der bisherige noch dasteht.
 */
export const renderHistory = (items: readonly HistoryItem[]): HTMLDetailsElement[] =>
    items.length === 0
        ? []
        : [
              h(
                  'details',
                  { class: 'report-details report-history', open: shownHistory()?.open ?? false },
                  h('summary', {}, `Verlauf (${items.length})`),
                  h(
                      'ul',
                      {},
                      ...items.map(({ title, result, onChoose }) =>
                          h('li', {}, createEntry(title, h('strong', {}, result), onChoose)),
                      ),
                  ),
              ),
          ];

/** Textfeld für Ausdrücke: ohne Vorschläge und Korrekturen, die Formeln verfälschen. */
export function createExpressionField(
    label: string,
    attributes: Readonly<Record<string, boolean | string>> = {},
): HTMLInputElement {
    return h('input', {
        type: 'text',
        autocomplete: 'off',
        autocapitalize: 'none',
        autocorrect: 'off',
        spellcheck: 'false',
        'aria-label': label,
        ...attributes,
    });
}
