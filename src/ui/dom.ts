import { toCsv } from '../core/csv.ts';

type Child = Node | string;
type Attributes = Readonly<Record<string, string | number | boolean>>;
type AriaName = `aria-${string}`;

/** Bei Schaltern heißt ein fehlendes Attribut nicht „nein“, sondern „kein Schalter“. */
const TWO_SIDED: ReadonlySet<string> = new Set([
    'aria-checked',
    'aria-expanded',
    'aria-pressed',
    'aria-selected',
]);

const isAria = (name: string): name is AriaName => name.startsWith('aria-');

/**
 * Setzt einen ARIA-Zustand als `"true"`. Ist er aus, steht bei Schaltern `"false"`, sonst entfällt
 * das Attribut. Ein leeres Attribut wie von `toggleAttribute` hieße für Vorleseprogramme „nein“.
 */
export function setFlag(element: Element, name: AriaName, isOn: boolean): void {
    if (isOn || TWO_SIDED.has(name)) element.setAttribute(name, String(isOn));
    else element.removeAttribute(name);
}

/** Mit diesen Tasten gehört ein Tastendruck dem Browser, etwa Alt+← für „Zurück“. */
export const isBrowserShortcut = ({ altKey, ctrlKey, metaKey }: KeyboardEvent): boolean =>
    altKey || ctrlKey || metaKey;

/**
 * Baut Elemente ohne HTML-Strings. Texte landen immer als Textknoten im DOM, Benutzereingaben
 * können deshalb kein Markup einschleusen. `true` setzt ein leeres Attribut, `false` lässt es weg;
 * für ARIA-Zustände gilt `setFlag`.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attributes: Attributes = {},
    ...children: readonly Child[]
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (typeof value === 'boolean' && isAria(name)) setFlag(element, name, value);
        else if (value !== false) element.setAttribute(name, value === true ? '' : String(value));
    }
    element.append(...children);
    return element;
}

export function button(
    label: string,
    onClick: () => void,
    attributes: Attributes = {},
): HTMLButtonElement {
    const element = h('button', { type: 'button', ...attributes }, label);
    element.addEventListener('click', onClick);
    return element;
}

/** Findet ein Element der App-Shell. Fehlt es, ist index.html defekt und der Start bricht ab. */
export function requireElement<T extends Element>(
    selector: string,
    type: abstract new (...args: never[]) => T,
): T {
    const element = document.querySelector(selector);
    if (!(element instanceof type)) throw new Error(`Element fehlt in index.html: ${selector}`);
    return element;
}

/** Dezimalzeichen der eingestellten Sprache, wie es auch Tabellenkalkulationen erwarten */
export function decimalSeparator(): ',' | '.' {
    const parts = new Intl.NumberFormat(navigator.language).formatToParts(1.5);
    return parts.some(({ type, value }) => type === 'decimal' && value === ',') ? ',' : '.';
}

export function downloadCsv(rows: readonly (readonly string[])[], filename: string): void {
    // Ohne die Kennung am Anfang liest Excel die Datei nicht als UTF-8: aus m² würde mÂ².
    const content = `\uFEFF${toCsv(rows, decimalSeparator())}`;
    downloadFile(new Blob([content], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadFile(content: Blob, filename: string): void {
    const url = URL.createObjectURL(content);
    h('a', { href: url, download: filename }).click();
    URL.revokeObjectURL(url);
}
