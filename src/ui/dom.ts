type Child = Node | string;
type Attributes = Readonly<Record<string, string | number | boolean>>;

/**
 * Baut Elemente ohne HTML-Strings. Texte landen immer als Textknoten im DOM, Benutzereingaben
 * können deshalb kein Markup einschleusen. `true` setzt ein leeres Attribut, `false` lässt es weg.
 */
export function h<K extends keyof HTMLElementTagNameMap>(
    tag: K,
    attributes: Attributes = {},
    ...children: readonly Child[]
): HTMLElementTagNameMap[K] {
    const element = document.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
        if (value !== false) element.setAttribute(name, value === true ? '' : String(value));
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

export function downloadCsv(content: string, filename: string): void {
    downloadFile(new Blob([content], { type: 'text/csv;charset=utf-8' }), filename);
}

export function downloadFile(content: Blob, filename: string): void {
    const url = URL.createObjectURL(content);
    h('a', { href: url, download: filename }).click();
    URL.revokeObjectURL(url);
}
