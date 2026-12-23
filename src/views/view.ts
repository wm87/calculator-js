import type { AngleUnit } from '../core/expression/evaluator.ts';
import type { TextField } from '../ui/text-field.ts';

export type ViewId = 'view0' | 'view1' | 'view2' | 'view3' | 'view4' | 'view5' | 'view6' | 'view7';

/** Ein Arbeitsmodus. Die App ruft diese Methoden nur auf, solange der Modus aktiv ist. */
export interface View {
    /** Feld, in das das Tastenfeld schreibt. */
    readonly field: () => TextField | null;
    /** Abweichende Bedeutung einer Taste, zum Beispiel `**` statt `^` für die Potenz. */
    readonly translateKey?: (value: string) => string;
    readonly activate: () => void;
    /** Taste `=` */
    readonly execute: () => void;
    /** Taste `AC`; das aktive Feld ist dann bereits geleert. */
    readonly clear: () => void;
    /** Angaben aus der Adresse hinter dem Fragezeichen, etwa ein geteilter Bildausschnitt */
    readonly open?: (query: string) => void;
    /** Zurück auf den Einschaltzustand. */
    readonly reset: () => void;
}

/** Gemeinsamer Zustand der Modi; ANS wird mit voller Genauigkeit weitergereicht. */
export interface Session {
    ans: number | null;
    angleUnit: AngleUnit;
}

export interface ViewContext {
    readonly display: HTMLTextAreaElement;
    readonly submenu: HTMLElement;
    readonly session: Session;
}
