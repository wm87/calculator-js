import { measureSelection, revealCaret, type TextBox } from './caret.ts';
import { hasTouchKeyboard, type TextField } from './text-field.ts';

const PROPERTIES = ['left', 'top', 'width', 'height'] as const;

/** Meldet das Feld, in das die nächste Taste schreibt; `null`, wenn es keines gibt. */
export type FollowTarget = (field: TextField | null) => void;

/** Alles, wovon die Lage der Marke im ungescrollten Text abhängt */
const stateOf = (field: TextField): string => {
    const { selectionStart, selectionEnd, offsetWidth, offsetHeight, value } = field;
    return [selectionStart, selectionEnd, offsetWidth, offsetHeight, value].join(' ');
};

/**
 * Kennzeichnet auf Touchgeräten das Feld, in das das Tastenfeld schreibt, und zeichnet darin
 * Schreibmarke oder Auswahl. Der Browser zeigt beides nur im Feld mit Fokus, und den bekommt es dort
 * nicht (siehe `focusField`). Gezeichnet wird als Hintergrund, damit nichts im Dokument dazukommt.
 */
export function createKeyTarget(): FollowTarget {
    let target: TextField | null = null;
    let box: TextBox = { left: 0, top: 0, width: 0, height: 0 };
    /** Stand, zu dem `box` gehört */
    let measured = '';

    const draw = (): void => {
        if (target === null) return;
        const state = stateOf(target);
        // Rollt nur jemand im Feld, bleibt die Stelle dort, wohin er gerollt hat.
        if (state !== measured) {
            measured = state;
            box = measureSelection(target);
            revealCaret(target, box);
        }
        const position = {
            ...box,
            left: box.left - target.scrollLeft,
            top: box.top - target.scrollTop,
        };
        for (const name of PROPERTIES) {
            target.style.setProperty(`--mark-${name}`, `${position[name]}px`);
        }
        target.classList.toggle('has-key-selection', box.width > 0);
    };
    const release = (): void => {
        if (target === null) return;
        target.classList.remove('is-key-target', 'has-key-selection');
        for (const name of PROPERTIES) target.style.removeProperty(`--mark-${name}`);
        target.removeEventListener('scroll', draw);
        target.removeEventListener('input', draw);
        target = null;
        measured = '';
    };
    window.addEventListener('resize', draw);

    return (field) => {
        const isShown = field !== null && field !== document.activeElement && hasTouchKeyboard();
        const next = isShown ? field : null;
        if (next !== target) {
            release();
            target = next;
            target?.classList.add('is-key-target');
            target?.addEventListener('scroll', draw);
            target?.addEventListener('input', draw);
        }
        draw();
    };
}
