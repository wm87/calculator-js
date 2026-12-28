import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { row, text as word, toText, writeTerm } from '../../src/core/calculus/notation.ts';
import { parseFunction } from '../../src/core/calculus/parse.ts';
import { renderFormula, textOfFormula } from '../../src/ui/mathml.ts';
import { click, mountApp, query, type, unmountApp } from './harness.ts';

/** Kopiert, was zwischen den beiden Stellen markiert ist; `null`, wenn der Browser es selbst tut. */
function copy(start: readonly [Node, number], end: readonly [Node, number]): string | null {
    const selection = document.getSelection();
    selection?.setBaseAndExtent(...start, ...end);
    let content = '';
    const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
        clipboardData: {
            setData: (_: string, value: string) => {
                content = value;
            },
        },
    });
    (start[0].parentElement ?? document.body).dispatchEvent(event);
    return event.defaultPrevented ? content : null;
}
const all = (element: Node): string | null =>
    copy([element, 0], [element, element.childNodes.length]);

/** Erstes und letztes Zeichen einer Formel, wie beim Ziehen mit der Maus */
function lettersOf(element: Element): readonly [first: Node, last: Node] {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const letters: Node[] = [];
    while (walker.nextNode() !== null) {
        if (walker.currentNode.textContent !== '') letters.push(walker.currentNode);
    }
    const [first, last] = [letters[0], letters.at(-1)];
    if (first === undefined || last === undefined) throw new Error('Kein Text');
    return [first, last];
}

describe('textOfFormula', () => {
    it.each(['√3/3', 'x²+x+1', 'sin²(x)/2 − ln(x)', '(x+1)·(x−2)', 'x^(1/3)', 'log(x; 7)·e^(−x)'])(
        'setzt %s aus seinen Abschnitten wieder zusammen',
        (source) => {
            const notation = writeTerm(parseFunction(source).term);
            const sections = [...renderFormula(notation).querySelectorAll('math')];
            expect(sections.map(textOfFormula).join('')).toBe(toText(notation));
        },
    );

    it('nimmt fremdes MathML, wie es ist', () => {
        const math = document.createElementNS('http://www.w3.org/1998/Math/MathML', 'math');
        math.append('x');
        expect(textOfFormula(math)).toBe('x');
    });
});

describe('Kopieren markierter Formeln', () => {
    beforeEach(() => {
        mountApp('#std');
        // jsdom ordnet nichts an und kennt deshalb auch den Text mit Zeilenumbrüchen nicht.
        Object.defineProperty(HTMLElement.prototype, 'innerText', {
            configurable: true,
            get(this: HTMLElement) {
                return this.textContent;
            },
        });
    });
    afterEach(() => {
        Reflect.deleteProperty(HTMLElement.prototype, 'innerText');
        document.getSelection()?.removeAllRanges();
        unmountApp();
    });

    const show = (source: string, note = ''): HTMLElement => {
        const formula = renderFormula(row(writeTerm(parseFunction(source).term), word(note)));
        document.body.append(formula);
        return formula;
    };

    it('schreibt Wurzeln und Brüche aus', () => {
        const formula = show('√3/3 + x', ' für x > 0');
        expect(all(formula)).toBe('x + √(3)/3 für x > 0');
        const [first, last] = lettersOf(formula);
        expect(copy([first, 0], [last, 6])).toBe('x + √(3)/3 für x');
    });

    it('nimmt halb markierte Formeln ganz, auch rückwärts', () => {
        const formula = show('7/12');
        const [first, last] = lettersOf(formula);
        expect(copy([first, 0], [last, 1])).toBe('7/12');
        expect(copy([last, 1], [first, 1])).toBe('7/12');
        expect(copy([last, 0], [last, 1])).toBe('7/12');
    });

    it('lässt Namen für Vorleseprogramme weg und räumt hinter sich auf', () => {
        type('7/12');
        click('#execute');
        const count = document.body.childElementCount;
        expect(all(query('.std-entry .std-expression'))).toBe('7/12');
        expect(document.body.childElementCount).toBe(count);
    });

    it('überlässt Text ohne Formeln und Textfelder dem Browser', () => {
        show('1/2');
        expect(all(query('.brand'))).toBeNull();
        type('1/2');
        query<HTMLTextAreaElement>('#display').select();
        const event = Object.assign(new Event('copy', { bubbles: true, cancelable: true }), {
            clipboardData: { setData: vi.fn() },
        });
        query('#display').dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
    });
});
