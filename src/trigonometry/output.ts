import { h, setFlag } from '../ui/dom.ts';
import { createReportMessage, type MessageTone } from '../ui/report.ts';

/** Anlass einer Rechnung: Tippen, die Taste `=` oder etwas anderes wie ein neues Winkelmaß */
export type Occasion = 'change' | 'execute' | 'typing';

export interface Notice {
    readonly content: string;
    readonly tone: MessageTone;
    /** Feld, auf das sich ein Fehler bezieht */
    readonly field?: HTMLInputElement;
}

/** Ergebniszeile und Meldung; Winkel und Dreieck teilen sie sich. */
export interface Output {
    readonly message: HTMLElement;
    readonly headline: HTMLElement;
    /** Zeigt ein Ergebnis; ohne Teile verschwindet die Zeile. */
    readonly show: (...parts: readonly (Node | string)[]) => void;
    /** Meldet etwas zur Eingabe und kennzeichnet ihr Feld; `null` nimmt beides zurück. */
    readonly announce: (notice: Notice | null, occasion: Occasion) => void;
}

/** Wer so lange pausiert, ist fertig mit Tippen; vorher wäre „unvollständig“ verfrüht. */
const TYPING_PAUSE_MS = 700;

export function createOutput(): Output {
    const headline = h('div', { class: 'trig-headline', role: 'status', 'data-trig-result': true });
    const message = createReportMessage('status');
    let pending: number | undefined;
    let invalid: HTMLInputElement | undefined;

    const display = (notice: Notice | null): void => {
        window.clearTimeout(pending);
        message.show(notice?.content ?? '', notice?.tone);
        if (invalid !== undefined) setFlag(invalid, 'aria-invalid', false);
        invalid = notice?.tone === 'error' ? notice.field : undefined;
        if (invalid !== undefined) setFlag(invalid, 'aria-invalid', true);
    };
    /** Nur eine Zeile, die wirklich rollt, braucht einen Halt für die Tabulatortaste. */
    const syncScrolling = (): void => {
        const { scrollHeight, clientHeight, scrollWidth, clientWidth } = headline;
        const isScrolling = scrollHeight > clientHeight + 1 || scrollWidth > clientWidth + 1;
        if (isScrolling) headline.tabIndex = 0;
        else if (document.activeElement !== headline) headline.removeAttribute('tabindex');
    };
    window.addEventListener('resize', syncScrolling);

    return {
        message: message.element,
        headline,
        show: (...parts) => {
            headline.replaceChildren(...parts);
            headline.scrollTop = 0;
            syncScrolling();
        },
        announce: (notice, occasion) => {
            const isEarly = occasion === 'typing' && notice !== null;
            display(isEarly ? null : notice);
            if (!isEarly) return;
            pending = window.setTimeout(() => {
                display(notice);
            }, TYPING_PAUSE_MS);
        },
    };
}
