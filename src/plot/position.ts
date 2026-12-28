import type { Value } from '../core/calculus/value.ts';
import { formatNumber } from '../core/number-format.ts';
import { setFlag } from '../ui/dom.ts';
import { createExpressionField, toneOf } from '../ui/report.ts';
import { replaceText } from '../ui/text-field.ts';
import { positionAt } from './evaluate.ts';
import { readConstant } from './reading.ts';

/** Ziffern im Feld nach einem Klick: so viele, wie eine Gleitkommazahl sicher hat */
const PICK_DIGITS = 15;
const CHOICE_DIGITS = 12;

/** Name des Felds, auch in Meldungen */
export const POSITION_NAME = 'Stelle x';

/** Untersuchte Stelle mit ihrem Eingabefeld */
export interface PositionField {
    readonly field: HTMLInputElement;
    /** `null`, wenn das Feld keine Zahl enthält */
    readonly value: () => Value | null;
    /** Warum das Feld nicht zu lesen ist; `null`, wenn es leer ist oder eine Zahl enthält */
    readonly problem: () => unknown;
    /**
     * Liest das Feld, etwa mit einem neuen ANS; eine gewählte Stelle bleibt, wie sie ist. Beim Tippen
     * gilt Unfertiges noch nicht als Fehler.
     */
    readonly read: (ans: Value | null, isTyping?: boolean) => void;
    /** Übernimmt eine Stelle der Diskussion. */
    readonly choose: (x: Value) => void;
    /** Übernimmt eine angeklickte Stelle. */
    readonly pick: (x: number) => void;
    /** Nimmt den letzten Klick zurück und meldet, ob es einen gab. */
    readonly undoPick: () => boolean;
    readonly forgetPick: () => void;
}

export function createPositionField(initial: string): PositionField {
    const field = createExpressionField(POSITION_NAME, {
        value: initial,
        'data-plot-inspect-x': true,
    });
    let position: Value | null = null;
    let problem: unknown = null;
    /**
     * Text, der zu einer im Graphen oder in der Diskussion gewählten Stelle gehört. Er ist gerundet;
     * solange er unverändert im Feld steht, gilt weiter die genaue Stelle.
     */
    let chosenText: string | null = null;
    /** Nimmt den letzten Klick zurück; ein getipptes „Ans“ gilt danach wieder als getippt. */
    let undo: (() => void) | null = null;

    const settle = (x: Value | null, error: unknown = null): void => {
        [position, problem] = [x, error];
        setFlag(field, 'aria-invalid', error !== null);
    };
    const choose = (x: Value, digits: number): void => {
        chosenText = formatNumber(x.value, digits);
        replaceText(field, chosenText);
        settle(x);
    };
    return {
        field,
        value: () => position,
        problem: () => problem,
        read: (ans, isTyping = false) => {
            if (field.value === chosenText) return;
            chosenText = null;
            if (field.value.trim() === '') {
                settle(null);
                return;
            }
            try {
                settle(readConstant(field.value, POSITION_NAME, ans));
            } catch (error) {
                settle(null, toneOf(error, isTyping) === 'error' ? error : null);
            }
        },
        choose: (x) => {
            choose(x, CHOICE_DIGITS);
        },
        pick: (x) => {
            const [text, before, error, chosen] = [field.value, position, problem, chosenText];
            undo = () => {
                replaceText(field, text);
                chosenText = chosen;
                settle(before, error);
            };
            choose(positionAt(x), PICK_DIGITS);
        },
        undoPick: () => {
            const isPicked = undo !== null;
            undo?.();
            undo = null;
            return isPicked;
        },
        forgetPick: () => {
            undo = null;
        },
    };
}
