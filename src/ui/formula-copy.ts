import { h } from './dom.ts';
import { textOfFormula } from './mathml.ts';

const formulaAround = (node: Node): Element | null =>
    (node instanceof Element ? node : node.parentElement)?.closest('math') ?? null;

/** Umgibt eine Kopie mit leeren Kopien aller Elemente, in denen ihr Vorbild steht. */
export function wrapLike(copy: Node, place: Element): Node {
    let wrapped = copy;
    for (
        let element: Element | null = place;
        element !== null && element !== document.body;
        element = element.parentElement
    ) {
        const around = element.cloneNode(false);
        around.appendChild(wrapped);
        wrapped = around;
    }
    return wrapped;
}

/**
 * Text einer Auswahl mit ausgeschriebenen Formeln: `√(3)/2` statt der untereinander stehenden
 * Zeichen 3 und 2. Halb markierte Formeln zählen ganz. `null`, wenn keine dabei ist.
 */
function readFormulas(selected: Range): string | null {
    const range = selected.cloneRange();
    const first = formulaAround(range.startContainer);
    if (first !== null) range.setStartBefore(first);
    const root = range.commonAncestorContainer;
    if (!(root instanceof Element)) return null;
    const formulas = [...root.querySelectorAll('math')].filter((math) =>
        range.intersectsNode(math),
    );
    if (formulas.length === 0) return null;

    const copy = range.cloneContents();
    copy.querySelectorAll('math').forEach((math, index) => {
        const formula = formulas[index];
        math.replaceWith(formula === undefined ? '' : textOfFormula(formula));
    });
    // Namen für Vorleseprogramme wiederholen nur, was daneben zu sehen ist.
    for (const name of copy.querySelectorAll('.sr-only')) name.remove();
    // Nebeneinander trennt am Bildschirm nur ein Abstand; zwischen Zeilen zählt das Leerzeichen nicht.
    for (const element of copy.querySelectorAll('*')) {
        if (element.nextSibling instanceof Element) element.after(' ');
    }
    // Was untereinander steht, weiß der Browser nur an seinem Platz: Raster, Listen und Tabellen
    // hängen von den Elementen außen herum ab.
    const stage = h('div', { class: 'sr-only', 'aria-hidden': true }, wrapLike(copy, root));
    document.body.append(stage);
    const text = stage.innerText;
    stage.remove();
    return text.replaceAll('\u200B', '').trim();
}

/** Browser bilden den Text einer kopierten Formel nur aus ihren Zeichen, ohne Wurzel und Bruchstrich. */
export function enableFormulaCopy(): void {
    document.addEventListener('copy', (event) => {
        const { clipboardData, target } = event;
        const selection = document.getSelection();
        // Ein Textfeld kopiert seine eigene Auswahl.
        const isField = target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
        if (clipboardData === null || isField || selection?.rangeCount !== 1) return;
        const text = readFormulas(selection.getRangeAt(0));
        if (text === null) return;
        clipboardData.setData('text/plain', text);
        event.preventDefault();
    });
}
