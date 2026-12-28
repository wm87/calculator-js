import { isBrowserShortcut } from '../ui/dom.ts';
import { createExpressionField } from '../ui/report.ts';
import { insertText, replaceText, setText } from '../ui/text-field.ts';
import type { HistoryEntry, UsedAns } from './entry.ts';
import { historyDirection, type Direction, type SideEffect } from './undo.ts';

export interface ExpressionInput {
    readonly field: HTMLInputElement;
    /**
     * ANS der Zeile, die aus dem Verlauf im Feld steht. Es gilt statt des heutigen, bis das Feld
     * leer oder überschrieben ist; `null` heißt: das heutige gilt.
     */
    readonly recalledAns: () => UsedAns | null;
    readonly insert: (text: string) => void;
    /** Vor einer Taste, die gleich in das Feld schreibt */
    readonly beforeKey: () => void;
    /** Ersetzt den Ausdruck ohne Schritt für Strg+Z, etwa durch eine Zeile des Verlaufs. */
    readonly show: (source: string, ans?: UsedAns | null) => void;
    /** Leert das Feld und sagt, wie es sich wiederherstellen lässt; `null`, wenn es leer war. */
    readonly clear: () => SideEffect | null;
    /** Nach einer fertigen Rechnung gehört das Feld zu keiner früheren Zeile mehr. */
    readonly release: () => void;
}

interface Handlers {
    readonly history: () => readonly HistoryEntry[];
    readonly onSubmit: (source: string) => void;
    readonly onChange: () => void;
}

/** Was im Feld steht und was man ihm nicht ansieht */
interface State {
    readonly source: string;
    readonly ans: UsedAns | null;
    /** Gezeigte Zeile beim Blättern und die angefangene Eingabe, zu der ↓ zurückführt */
    readonly browsing: { readonly index: number; readonly draft: State } | null;
    /** Eine fertige Rechnung steht schon im Verlauf und ist kein Entwurf mehr. */
    readonly isDraft: boolean;
}

const stateOf = (source: string, ans: UsedAns | null = null, isDraft = false): State => ({
    source,
    ans,
    browsing: null,
    isDraft,
});
const EMPTY = stateOf('');

/**
 * Stände eines Felds in ihrer Reihenfolge. Strg+Z holt nur den Text zurück; hier steht, welches ANS
 * und welche Stelle im Verlauf zu ihm gehören.
 */
class Trail {
    #states: State[] = [EMPTY];
    #position = 0;

    get current(): State {
        return this.#states[this.#position] ?? EMPTY;
    }

    /** Neuer Stand; was sich noch wiederholen ließe, entfällt wie im Browser. */
    push(state: State): void {
        this.#states.length = this.#position + 1;
        this.#position = this.#states.push(state) - 1;
    }

    /** Beschreibt den jetzigen Stand genauer. */
    amend(state: State): void {
        this.#states[this.#position] = state;
    }

    /** Vergisst alle anderen Stände. */
    reset(state: State): void {
        this.#states = [state];
        this.#position = 0;
    }

    /** Folgt dem Browser zum nächsten Stand mit diesem Text; dazwischen fasst er manche zusammen. */
    follow(direction: Direction, source: string): void {
        const isThere = (state: State): boolean => state.source === source;
        const earlier = this.#states.slice(0, this.#position).findLastIndex(isThere);
        const later = this.#states.findIndex(
            (state, index) => index > this.#position && isThere(state),
        );
        const position = direction === 'undo' ? earlier : later;
        if (position >= 0) this.#position = position;
        else this.reset(stateOf(source, null, true));
    }
}

/** Ausdrucksfeld, in dem ↑ und ↓ wie in einer Kommandozeile durch den Verlauf blättern */
export function createExpressionInput({ history, onSubmit, onChange }: Handlers): ExpressionInput {
    const field = createExpressionField('Matrix-Ausdruck', {
        placeholder: 'z. B. 2A·B⁻¹ + E',
        'data-matrix-expression': true,
    });
    const trail = new Trail();
    /** Wer alles überschreibt, beginnt eine neue Rechnung. */
    let isReplacing = false;
    const beforeKey = (): void => {
        isReplacing = field.selectionStart === 0 && field.selectionEnd === field.value.length;
    };

    /** Meldet, ob es dort eine Zeile gibt. Ohne vorheriges ↑ führt ↓ nirgendwohin. */
    const browse = (step: -1 | 1): boolean => {
        const entries = history();
        const { current } = trail;
        const { browsing } = current;
        if (entries.length === 0 || (browsing === null && step < 0)) return false;
        const draft = browsing?.draft ?? (current.isDraft ? current : EMPTY);
        const index = Math.min(entries.length - 1, (browsing?.index ?? -1) + step);
        const entry = entries[index];
        const next =
            entry === undefined
                ? draft
                : { ...stateOf(entry.source, entry.ans), browsing: { index, draft } };
        // Das Ereignis `input` hält den Text schon als getippt fest; hier steht, woher er kommt.
        setText(field, next.source);
        trail.amend(next);
        onChange();
        return true;
    };

    /** Ersetzt den Text samt allem, was zu ihm gehört, ohne Schritt für Strg+Z. */
    const replace = (state: State): void => {
        replaceText(field, state.source);
        trail.reset(state);
    };

    field.addEventListener('beforeinput', beforeKey);
    field.addEventListener('input', (event) => {
        const direction = historyDirection(event);
        const source = field.value;
        const isSameLine = !isReplacing && /ans/i.test(source);
        isReplacing = false;
        if (direction !== null) trail.follow(direction, source);
        else trail.push(stateOf(source, isSameLine ? trail.current.ans : null, true));
        onChange();
    });
    field.addEventListener('keydown', (event) => {
        // Während einer Komposition gehören Eingabe- und Pfeiltasten der Eingabemethode.
        if (event.isComposing) return;
        if (event.key === 'Enter') {
            onSubmit(field.value);
            return;
        }
        const step = ({ ArrowUp: 1, ArrowDown: -1 } as const)[event.key];
        if (step === undefined || event.shiftKey || isBrowserShortcut(event)) return;
        if (browse(step)) event.preventDefault();
    });

    return {
        field,
        recalledAns: () => trail.current.ans,
        insert: (text) => {
            beforeKey();
            insertText(field, text);
        },
        beforeKey,
        show: (source, ans = null) => {
            replace(stateOf(source, ans));
        },
        clear: () => {
            const cleared = trail.current;
            if (field.value === '') return null;
            setText(field, '');
            const swap = (from: string, to: State): void => {
                // Was inzwischen im Feld steht, geht vor.
                if (field.value !== from) return;
                replace(to);
                onChange();
            };
            return {
                undo: () => {
                    swap('', cleared);
                },
                redo: () => {
                    swap(cleared.source, EMPTY);
                },
            };
        },
        release: () => {
            trail.reset(stateOf(field.value));
        },
    };
}
