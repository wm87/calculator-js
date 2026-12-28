import { isSameContent, type Content, type Position } from './content.ts';

/** Was ein Schritt außerhalb des Blatts mitgeändert hat; AC leert zum Beispiel auch den Ausdruck. */
export interface SideEffect {
    readonly undo: () => void;
    readonly redo: () => void;
}

/** Markierter Bereich in einer Zelle; ohne Länge ist es die Schreibmarke. */
export type Selection = readonly [start: number, end: number];

/** Stand eines Blatts, zu dem ein Schritt führt */
export interface Stand {
    readonly content: Content;
    /** Auswahl in der geänderten Zelle; `null` markiert sie ganz, wie nach „Null“ und Einfügen. */
    readonly selection: Selection | null;
}

export interface Step extends Stand {
    /** Zelle, in der die Änderung geschah; dort geht es in beiden Richtungen weiter. */
    readonly cell: Position;
    readonly side: SideEffect | null;
}

export type Direction = 'redo' | 'undo';

const MAX_STEPS = 100;

/**
 * Verlauf eines Blatts für Strg+Z. Der Browser merkt sich nur Änderungen in einzelnen Feldern und
 * vergisst sie, wenn die Tabelle neu entsteht; eine überschriebene Matrix wäre damit verloren.
 */
export class UndoHistory {
    readonly #steps: Readonly<Record<Direction, Step[]>> = { undo: [], redo: [] };

    get canUndo(): boolean {
        return this.#steps.undo.length > 0;
    }

    /** Merkt sich den Stand vor einer Änderung. */
    record(step: Step): void {
        const { undo, redo } = this.#steps;
        undo.push(step);
        if (undo.length > MAX_STEPS) undo.shift();
        redo.length = 0;
    }

    /** Vergisst den letzten Schritt, wenn danach alles wieder so ist wie davor, und meldet das. */
    dropIfUndone(current: Content): boolean {
        const { undo } = this.#steps;
        const step = undo.at(-1);
        if (step?.side !== null || !isSameContent(step.content, current)) return false;
        undo.pop();
        return true;
    }

    /** Der nächste Schritt in dieser Richtung */
    next(direction: Direction): Step | undefined {
        return this.#steps[direction].at(-1);
    }

    /** Geht den nächsten Schritt; die Gegenrichtung führt danach zu `current` zurück. */
    take(direction: Direction, current: Stand): void {
        const step = this.#steps[direction].pop();
        if (step === undefined) return;
        this.#steps[direction === 'undo' ? 'redo' : 'undo'].push({ ...step, ...current });
    }

    clear(): void {
        this.#steps.undo.length = 0;
        this.#steps.redo.length = 0;
    }
}

/** Richtung, in die ein Tastendruck oder das Menü „Bearbeiten“ im Verlauf gehen will */
export function requestedStep(event: InputEvent | KeyboardEvent): Direction | null {
    if (event instanceof InputEvent) return historyDirection(event);
    const { altKey, ctrlKey, isComposing, metaKey, shiftKey } = event;
    if (altKey || isComposing || !(ctrlKey || metaKey)) return null;
    const key = event.key.toLowerCase();
    if (key === 'z') return shiftKey ? 'redo' : 'undo';
    return key === 'y' && !shiftKey ? 'redo' : null;
}

/** Richtung, in die der Browser gerade durch seinen eigenen Verlauf geht */
export function historyDirection(event: Event): Direction | null {
    if (!(event instanceof InputEvent)) return null;
    if (event.inputType === 'historyUndo') return 'undo';
    return event.inputType === 'historyRedo' ? 'redo' : null;
}
