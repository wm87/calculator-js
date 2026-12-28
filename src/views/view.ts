import type { TextField } from '../ui/text-field.ts';
import type { Session } from './session.ts';

export type { Session } from './session.ts';

export type ViewId = 'view0' | 'view1' | 'view2' | 'view3' | 'view4' | 'view5' | 'view6' | 'view7';

/** Ein Arbeitsmodus. Die App ruft diese Methoden nur auf, solange der Modus aktiv ist. */
export interface View {
    /** Feld, in das das Tastenfeld schreibt. */
    readonly field: () => TextField | null;
    /**
     * Ob der Modus das Zeichen einer Taste im aktiven Feld lesen kann; sonst ist sie gesperrt.
     * Die App fragt nach jedem Klick, Tastendruck und Feldwechsel neu.
     */
    readonly accepts?: (value: string) => boolean;
    /**
     * Erledigt eine Taste selbst und meldet das, etwa wenn ANS die ganze Eingabe ersetzt. Sonst
     * setzt die App ihr Zeichen an der Schreibmarke ein.
     */
    readonly handleKey?: (value: string) => boolean;
    /** Abweichende Bedeutung einer Taste, zum Beispiel `**` statt `^` für die Potenz. */
    readonly translateKey?: (value: string) => string;
    readonly activate: () => void;
    /** Taste `=` */
    readonly execute: () => void;
    /**
     * Setzt bei `AC` alle Felder des Modus selbst zurück und meldet das. Sonst leert die App nur das
     * aktive. Geschrieben wird mit `setTexts`, damit Strg+Z auch danach stimmt.
     */
    readonly clearFields?: () => boolean;
    /** Taste `AC`; die Felder sind dann bereits geleert. */
    readonly clear: () => void;
    /** Angaben aus der Adresse hinter dem Fragezeichen, etwa ein geteilter Bildausschnitt */
    readonly open?: (query: string) => void;
    /** Zurück auf den Einschaltzustand; die Sitzung hat die App dann schon zurückgesetzt. */
    readonly reset: () => void;
}

export interface ViewContext {
    /** Eingabezeile von STD und BIN; jeder Modus behält darin seinen eigenen Text. */
    readonly display: HTMLTextAreaElement;
    readonly submenu: HTMLElement;
    readonly session: Session;
    /** Schreibt Angaben des offenen Modus in die Adresse, mit denen `open` ihn wiederherstellt. */
    readonly writeDetails?: (query: string) => void;
}
