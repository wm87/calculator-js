import { FENCES, row, toText, type Notation } from '../core/calculus/notation.ts';
import { h } from './dom.ts';

const NAMESPACE = 'http://www.w3.org/1998/Math/MathML';
/** Unsichtbares Zeichen zwischen Funktionsname und Argument; Vorleseprogramme sagen „von“. */
const APPLY_FUNCTION = '\u2061';
const INVISIBLE_TIMES = '\u2062';
/** Vor diesen Zeichen darf eine lange Formel umbrechen, nach einem Komma ebenso. */
const BREAKING_OPERATORS: ReadonlySet<string> = new Set([
    ' = ',
    ' ≈ ',
    ' + ',
    ' − ',
    ' ≤ ',
    '  mit  ',
]);
const COMMA = ', ';
/** Kennzeichnet eine gerundete Zahl und gehört deshalb in dieselbe Zeile. */
const ROUNDED = '≈ ';
const NO_BREAK_SPACE = '\u00a0';
const PRIMED_NAME = /^(\p{L})([′″‴])$/u;

type Attributes = Readonly<Record<string, string>>;

function element(
    name: string,
    attributes: Attributes,
    ...children: readonly (Node | string)[]
): Element {
    const node = document.createElementNS(NAMESPACE, name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    node.append(...children);
    return node;
}

function identifier(name: string): Element {
    const primed = PRIMED_NAME.exec(name);
    if (primed !== null) {
        const [, letter = '', prime = ''] = primed;
        return element('mrow', {}, element('mi', {}, letter), element('mo', {}, prime));
    }
    // Die Eulersche Zahl steht wie jede feste Größe aufrecht, Variablen kursiv.
    return element('mi', name === 'e' ? { mathvariant: 'normal' } : {}, name);
}

function operator(symbol: string): Element {
    if (symbol === ' d') {
        return element(
            'mrow',
            {},
            element('mspace', { width: '0.2em' }),
            element('mi', { mathvariant: 'normal' }, 'd'),
        );
    }
    const isBinary = symbol.startsWith(' ');
    const name = symbol.trim();
    if (name === 'mit') return element('mtext', {}, '\u2003mit\u2003');
    if (name === '·') return element('mo', { lspace: '0.12em', rspace: '0.12em' }, '⋅');
    if (name === '~') return element('mo', {}, '∼');
    if (name === '(' || name === ')') return element('mo', { stretchy: 'false' }, name);
    if (name === '−' || name === '+' || name === '±') {
        return element('mo', { form: isBinary ? 'infix' : 'prefix' }, name);
    }
    return element('mo', {}, name);
}

/** Ob die Formel höher ist als eine Zeile mit Hochstellung */
function isTall(notation: Notation): boolean {
    switch (notation.type) {
        case 'fraction':
        case 'integral':
            return true;
        case 'row':
            return notation.items.some(isTall);
        case 'fenced':
            return isTall(notation.body);
        case 'root':
            return isTall(notation.radicand);
        case 'script':
            return isTall(notation.base);
        default:
            return false;
    }
}

function render(notation: Notation): Element {
    switch (notation.type) {
        case 'number':
            return element('mn', {}, notation.text);
        case 'symbol':
            return identifier(notation.name);
        case 'function':
            return element('mi', {}, notation.name);
        case 'text':
            return element('mtext', {}, notation.text);
        case 'operator':
            return operator(notation.symbol);
        case 'times': {
            const times = element('mo', {}, INVISIBLE_TIMES);
            if (notation.isTight) return times;
            return element('mrow', {}, times, element('mspace', { width: '0.2em' }));
        }
        case 'row':
            return renderRow(notation.items);
        case 'fenced': {
            const [open, close] = FENCES[notation.kind];
            // Gedehnte Klammern haben breite Ränder, deshalb nur um Brüche und Integrale.
            const stretchy = String(isTall(notation.body));
            const fence = (symbol: string, form: string): Element =>
                element('mo', { form, fence: 'true', stretchy, lspace: '0', rspace: '0' }, symbol);
            return element(
                'mrow',
                {},
                fence(open, 'prefix'),
                render(notation.body),
                fence(close, 'postfix'),
            );
        }
        case 'fraction':
            return element('mfrac', {}, render(notation.numerator), render(notation.denominator));
        case 'root': {
            const radicand = render(notation.radicand);
            return notation.index === 2
                ? element('msqrt', {}, radicand)
                : element('mroot', {}, radicand, element('mn', {}, String(notation.index)));
        }
        case 'script':
            return renderScript(render(notation.base), notation.subscript, notation.superscript);
        case 'integral':
            return renderScript(
                // Mit Grenzen wächst das Zeichen nicht von selbst mit; das übernimmt die Klasse.
                element(
                    'mo',
                    {
                        largeop: 'true',
                        stretchy: 'true',
                        ...(notation.from !== undefined && { class: 'is-bounded' }),
                    },
                    '∫',
                ),
                notation.from,
                notation.to,
            );
    }
}

function renderScript(base: Element, lower?: Notation, upper?: Notation): Element {
    if (lower !== undefined && upper !== undefined) {
        return element('msubsup', {}, base, render(lower), render(upper));
    }
    if (lower !== undefined) return element('msub', {}, base, render(lower));
    if (upper !== undefined) return element('msup', {}, base, render(upper));
    return base;
}

function isFunctionName(notation: Notation | undefined): boolean {
    return (
        notation?.type === 'function' ||
        (notation?.type === 'script' && notation.base.type === 'function')
    );
}

function renderRow(items: readonly Notation[]): Element {
    const children = items.flatMap((item, index) => {
        const node = render(item);
        const isApplied = isFunctionName(item) && items[index + 1]?.type === 'fenced';
        return isApplied ? [node, element('mo', {}, APPLY_FUNCTION)] : [node];
    });
    return element('mrow', {}, ...children);
}

/** Löst verschachtelte Zeilen auf, damit auch innerhalb langer Summen umbrochen werden kann. */
function flatten(notation: Notation): readonly Notation[] {
    if (notation.type !== 'row') return [notation];
    const [first] = notation.items;
    return isFunctionName(first)
        ? [notation]
        : notation.items.flatMap((item) => openParentheses(item) ?? flatten(item));
}

/** Eine lange Summe in Klammern darf auch innerhalb der Klammern umbrechen. */
function openParentheses(notation: Notation): readonly Notation[] | null {
    if (notation.type !== 'fenced' || notation.kind !== 'round' || isTall(notation.body)) {
        return null;
    }
    const [open, close] = FENCES.round;
    return [
        { type: 'operator', symbol: open },
        ...flatten(notation.body),
        { type: 'operator', symbol: close },
    ];
}

/** Inhalt jedes gesetzten Abschnitts; aus dem MathML ließe er sich nicht zurücklesen. */
const contents = new WeakMap<Element, Notation>();

/** Schreibt einen Abschnitt aus `renderFormula` so aus, wie ihn die Eingabe liest. */
export function textOfFormula(math: Element): string {
    const content = contents.get(math);
    return content === undefined ? math.textContent : toText(content);
}

/**
 * Setzt eine Formel mit MathML. Browser brechen MathML nicht um; deshalb entsteht vor jedem
 * Rechenzeichen der obersten Ebene ein eigener Abschnitt, und Text bleibt gewöhnlicher Text.
 */
export function renderFormula(notation: Notation, className = 'formula'): HTMLElement {
    const container = h('span', { class: className });
    let chunk: Notation[] = [];
    const flush = (): void => {
        if (chunk.length === 0) return;
        const math = element('math', { display: 'inline', displaystyle: 'true' });
        math.append(...renderRow(chunk).childNodes);
        contents.set(math, row(...chunk));
        // Kein Umbruchzeichen: Neben Abschnitten, die breiter sind als die Zeile, stünde es allein
        // in einer eigenen, leeren Zeile.
        if (container.childNodes.length > 0) container.append(h('wbr', {}));
        container.append(math);
        chunk = [];
    };
    for (const item of flatten(notation)) {
        if (item.type === 'text') {
            // Zwischen Formel und Text darf die Zeile umbrechen; ein ≈ allein stünde dann für sich.
            const [first] = chunk;
            const isMark =
                chunk.length === 1 && first?.type === 'operator' && first.symbol === ROUNDED;
            if (isMark) chunk = [];
            flush();
            container.append(isMark ? `≈${NO_BREAK_SPACE}${item.text}` : item.text);
            continue;
        }
        const symbol = item.type === 'operator' ? item.symbol : '';
        if (BREAKING_OPERATORS.has(symbol)) flush();
        chunk.push(item);
        // Ein Komma steht am Ende der Zeile, nie am Anfang der nächsten.
        if (symbol === COMMA) flush();
    }
    flush();
    return container;
}
