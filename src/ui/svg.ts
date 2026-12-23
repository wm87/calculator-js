const NAMESPACE = 'http://www.w3.org/2000/svg';

type Attributes = Readonly<Record<string, string | number>>;

/** Baut SVG-Elemente wie `h` HTML-Elemente: ohne Markup aus Zeichenketten. */
export function svg<K extends keyof SVGElementTagNameMap>(
    tag: K,
    attributes: Attributes = {},
    ...children: readonly (Node | string)[]
): SVGElementTagNameMap[K] {
    const element = document.createElementNS(NAMESPACE, tag);
    setAttributes(element, attributes);
    element.append(...children);
    return element;
}

export function setAttributes(element: Element, attributes: Attributes): void {
    for (const [name, value] of Object.entries(attributes)) {
        // Mehr als zwei Nachkommastellen sieht niemand.
        const text = typeof value === 'number' ? String(Number(value.toFixed(2))) : value;
        element.setAttribute(name, text);
    }
}
