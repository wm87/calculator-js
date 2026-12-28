import type { CalculationStep } from '../core/standard/steps.ts';
import type { Occasion } from './output.ts';

/** Eine der beiden Aufgaben von TRIG: Winkel oder Dreieck. Offen ist immer genau eine. */
export interface Section {
    /** Felder und Tasten im Untermenü */
    readonly controls: HTMLElement;
    /** Feld, in das das Tastenfeld schreibt */
    readonly field: () => HTMLInputElement;
    /** Rechnet neu und zeigt Ergebnis, Meldung und Reiter. */
    readonly update: (occasion: Occasion) => void;
    /** Rechenweg zum gezeigten Ergebnis */
    readonly steps: () => readonly CalculationStep[];
    /** Leert die Eingabe, ohne neu zu rechnen. */
    readonly clear: () => void;
}
