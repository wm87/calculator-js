import { createExpressionField } from '../ui/report.ts';
import { replaceText } from '../ui/text-field.ts';

/** Marken gehören direkt an den Winkel, auch innerhalb von sin(31). */
const ANGLE_MARKS: ReadonlySet<string> = new Set(['°', '′', '″']);
/** Diese Zeichen rechnen mit einem vorgegebenen Winkel weiter, statt ihn zu ersetzen. */
const CONTINUING_KEYS: ReadonlySet<string> = new Set([
    ...ANGLE_MARKS,
    ...['+', '−', '×', '÷', '^', '%', '='],
]);

/** Eingabefeld, in dem ein vorgegebener Winkel stehen kann; die nächste Ziffer ersetzt ihn. */
export interface AngleField {
    readonly input: HTMLInputElement;
    /** Ersetzt den Text; die Schreibmarke steht danach am Ende. */
    readonly write: (source: string) => void;
    /** Ersetzt den Text und markiert darin den Winkel für die nächste Ziffer. */
    readonly preset: (source: string, start?: number, end?: number) => void;
    /** Setzt vor einem Rechenzeichen oder einer Marke die Schreibmarke hinter den Winkel. */
    readonly prepareFor: (key: string) => void;
    /** Neu eingehängt verlöre das Feld in manchen Browsern seine Markierung. */
    readonly restoreSelection: () => void;
}

export function createAngleField(): AngleField {
    const input = createExpressionField('Winkel, Ausdruck oder Gleichung', {
        placeholder: 'z. B. sin(30) oder tan(x) = 1',
        'data-trig-input': true,
    });
    let angle: { readonly start: number; readonly end: number } | null = null;
    // Wer selbst schreibt, bestimmt auch die Markierung selbst.
    input.addEventListener('input', () => {
        angle = null;
    });
    return {
        input,
        write: (source) => {
            replaceText(input, source);
            angle = null;
        },
        preset: (source, start = 0, end = source.length) => {
            replaceText(input, source);
            input.setSelectionRange(start, end);
            angle = { start, end };
        },
        prepareFor: (key) => {
            if (angle === null || !CONTINUING_KEYS.has(key.trim())) return;
            const { start, end } = angle;
            if (input.selectionStart !== start || input.selectionEnd !== end) return;
            const position = ANGLE_MARKS.has(key) ? end : input.value.length;
            input.setSelectionRange(position, position);
        },
        restoreSelection: () => {
            if (angle !== null) input.setSelectionRange(angle.start, angle.end);
        },
    };
}
