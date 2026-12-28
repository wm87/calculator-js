import { parseDecimal } from '../core/fractal/fixed.ts';
import { h, setFlag } from '../ui/dom.ts';

/** Alles, was sich beheben lässt: falsche Eingaben und gescheiterte Berechnungen, je eine Zeile. */
export interface ProblemList {
    readonly element: HTMLElement;
    /** Ein leerer Text nimmt das Problem dieser Quelle zurück. */
    readonly set: (source: unknown, text: string) => void;
    /** Kennzeichnet ein Feld; ohne Text ist es unfertig statt falsch und wird nicht erklärt. */
    readonly setInput: (input: HTMLInputElement, isInvalid: boolean, text?: string) => void;
}

const ID = 'fractal-problems';

export function createProblemList(): ProblemList {
    // Vorgelesen wird nur, was dazukommt, nicht jedes Mal die ganze Liste.
    const element = h('div', { id: ID, class: ID, role: 'status', 'aria-atomic': 'false' });
    const lines = new Map<unknown, HTMLElement>();
    let lastNumber = 0;

    const createLine = (source: unknown): HTMLElement => {
        lastNumber += 1;
        const line = h('p', { id: `${ID}-${lastNumber}` });
        lines.set(source, line);
        element.append(line);
        return line;
    };
    const set = (source: unknown, text: string): void => {
        if (text === '') {
            lines.get(source)?.remove();
            lines.delete(source);
            return;
        }
        const line = lines.get(source) ?? createLine(source);
        // Unveränderter Text würde sonst noch einmal vorgelesen.
        if (line.textContent !== text) line.textContent = text;
    };

    return {
        element,
        set,
        setInput: (input, isInvalid, text = '') => {
            setFlag(input, 'aria-invalid', isInvalid);
            set(input, text);
            const line = lines.get(input);
            if (line === undefined) input.removeAttribute('aria-describedby');
            else input.setAttribute('aria-describedby', line.id);
        },
    };
}

/** Benennt das Feld wie seine Beschriftung und wiederholt, was dort steht. */
const nameContent = (input: HTMLInputElement): string =>
    `${input.getAttribute('aria-label') ?? ''}: „${input.value.trim()}“`;

/** Erklärt eine Eingabe, die sich nicht verwenden lässt. */
export function describeInvalid(
    input: HTMLInputElement,
    expected: 'gültige Zahl' | 'positive Zahl',
): string {
    if (input.value.trim() === '') {
        return `${input.getAttribute('aria-label') ?? ''}: Hier fehlt eine Zahl.`;
    }
    // Was als Dezimalzahl lesbar ist und trotzdem nicht gilt, ist für eine Bahn zu groß.
    const isTooLarge = expected === 'gültige Zahl' && parseDecimal(input.value) !== null;
    return `${nameContent(input)} ist ${isTooLarge ? 'zu groß' : `keine ${expected}`}.`;
}

/** Erklärt eine Zahl, die der Ausschnitt nicht erreicht. */
export const describeLimit = (
    input: HTMLInputElement,
    isTooLarge: boolean,
    limit: string,
): string =>
    `${nameContent(input)} ist zu ${isTooLarge ? 'groß, höchstens' : 'klein, mindestens'} ${limit}.`;
