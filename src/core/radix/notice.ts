import type { Answer } from './answer.ts';
import { describeOverflow, type RadixResult } from './evaluate.ts';
import { writeRounded } from './inspect.ts';
import { abbreviateExpression, equate, writeDecimal } from './positional.ts';
import type { WordFormat } from './word.ts';

/** Satz neben dem Ergebnis; ohne Text gibt es nichts zu sagen. */
export interface Notice {
    readonly text: string;
    readonly tone: 'info' | 'warning';
    /** Schränkt das Ergebnis ein und bleibt deshalb auch nach `=` daneben stehen. */
    readonly isLasting: boolean;
}

/**
 * Schreibt die Rechnung so hin, wie sie verstanden wurde, und nennt Überlauf, Rundung und
 * Besonderheiten. `earlier` ist das ANS einer Zeile aus dem Verlauf, wenn mit ihm gerechnet wurde.
 */
export function describeResult(
    result: RadixResult,
    format: WordFormat,
    earlier: Answer | null = null,
): Notice {
    const { value, error, text, overflow, notes } = result;
    const remark = notes.length === 0 ? '' : ` (${notes.join('; ')})`;
    if (overflow !== null) {
        const sentence = `${describeOverflow(overflow, format)}.${remark}`;
        return { text: sentence, tone: 'warning', isLasting: true };
    }
    const expression = abbreviateExpression(text);
    if (error !== null) {
        const reason =
            earlier === null
                ? 'denn ANS ist hier gerundet'
                : `gerechnet mit dem damaligen ANS ≈ ${writeRounded(earlier)}`;
        const sum = `${expression} ≈ ${writeRounded(result)}`;
        return { text: `${sum}, ${reason}.${remark}`, tone: 'info', isLasting: true };
    }
    // Nur wiederholen, was sich von der bloßen Zahl unterscheidet.
    const isPlain = !/[\s(⁰¹²³⁴-⁹]|\*\*/.test(text);
    return {
        text: isPlain ? notes.join('; ') : `${expression} ${equate(writeDecimal(value))}${remark}`,
        tone: 'info',
        isLasting: notes.length > 0,
    };
}
