import { h } from './dom.ts';
import type { TextField } from './text-field.ts';

/** Eigenschaften, von denen abhängt, wo ein Zeichen im Feld steht */
const TEXT_PROPERTIES = [
    'direction',
    'font-family',
    'font-feature-settings',
    'font-size',
    'font-stretch',
    'font-style',
    'font-variant-numeric',
    'font-weight',
    'letter-spacing',
    'line-height',
    'padding-bottom',
    'padding-left',
    'padding-right',
    'padding-top',
    'text-align',
    'text-indent',
    'word-spacing',
] as const;

/** Lage im Feld ohne dessen Rahmen, gemessen am ungescrollten Text */
export interface TextBox {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
}

const pixels = (style: CSSStyleDeclaration, name: string): number =>
    Number.parseFloat(style.getPropertyValue(name)) || 0;

/** Breite innerhalb des Rahmens; `clientWidth` lässt bei `input` in Chromium die Abstände weg. */
function innerWidthOf(field: TextField, style: CSSStyleDeclaration): number {
    if (field instanceof HTMLTextAreaElement) return field.clientWidth;
    const borders = pixels(style, 'border-left-width') + pixels(style, 'border-right-width');
    return field.offsetWidth - borders;
}

/**
 * Lage der Schreibmarke oder der Auswahl. Kein Browser verrät sie für Eingabefelder; ein
 * unsichtbarer Doppelgänger mit demselben Text und Umbruch lässt sich dagegen ausmessen.
 */
export function measureSelection(field: TextField): TextBox {
    const style = getComputedStyle(field);
    const isMultiline = field instanceof HTMLTextAreaElement;
    const innerWidth = innerWidthOf(field, style);
    const end = field.selectionEnd ?? field.value.length;
    const start = Math.min(field.selectionStart ?? end, end);

    const mirror = h('div', { class: 'text-mirror', 'aria-hidden': 'true' });
    for (const name of TEXT_PROPERTIES)
        mirror.style.setProperty(name, style.getPropertyValue(name));
    mirror.style.width = `${innerWidth}px`;
    mirror.style.whiteSpace = isMultiline ? 'pre-wrap' : 'pre';
    const [before, after] = [h('span'), h('span')];
    // Gibt auch einer leeren letzten Zeile ihre Höhe.
    const filler = h('span', {}, '\u200B');
    const { value } = field;
    mirror.append(
        value.slice(0, start),
        before,
        value.slice(start, end),
        after,
        // Der Rest gehört dazu: Ein langes Wort bricht als Ganzes um.
        value.slice(end),
        filler,
    );
    document.body.append(mirror);
    const top = before.offsetTop;
    const lineHeight = filler.offsetHeight;
    const isOneLine = after.offsetTop === top;
    const left = isOneLine ? before.offsetLeft : pixels(style, 'padding-left');
    const right = isOneLine ? after.offsetLeft : innerWidth - pixels(style, 'padding-right');
    const height = after.offsetTop + lineHeight - top;
    mirror.remove();

    return {
        left,
        // In einzeiligen Feldern steht der Text in der Mitte.
        top: isMultiline ? top : (field.clientHeight - lineHeight) / 2,
        width: right - left,
        height,
    };
}

/** Kleinste Verschiebung, mit der `from` bis `to` im sichtbaren Bereich der Länge `size` liegt */
function scrollTo(current: number, size: number, from: number, to: number): number {
    return Math.max(0, Math.min(Math.max(current, to - size), from));
}

/** Rollt ein Feld ohne Fokus so, dass die zuletzt getippte Stelle zu sehen ist. */
export function revealCaret(field: TextField, { left, top, width, height }: TextBox): void {
    const style = getComputedStyle(field);
    const end = left + width;
    // Links der Marke steht, was gerade getippt wurde; rund drei Zeichen davon bleiben sichtbar.
    const typed = 1.5 * height;
    field.scrollLeft = scrollTo(
        field.scrollLeft,
        innerWidthOf(field, style),
        end - typed - pixels(style, 'padding-left'),
        end + pixels(style, 'padding-right'),
    );
    if (!(field instanceof HTMLTextAreaElement)) return;
    field.scrollTop = scrollTo(
        field.scrollTop,
        field.clientHeight,
        top - pixels(style, 'padding-top'),
        top + height + pixels(style, 'padding-bottom'),
    );
}
