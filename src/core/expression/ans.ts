import { formatNumber } from '../number-format.ts';

// Ein führendes Minus fehlt bewusst: `-3×6` beginnt mit einer negativen Zahl.
const CONTINUATION_PATTERN = /^\s*(?:[+×÷*/^%²³!]|mod\b)/i;
const ANS_PATTERN = /ans/gi;

/** Stellt ANS voran, wenn die Eingabe mit einem Operator an das letzte Ergebnis anknüpft. */
export function continueFromAns(source: string, ans: number | null): string {
    return ans !== null && CONTINUATION_PATTERN.test(source) ? `Ans${source.trimStart()}` : source;
}

/** Ersetzt ANS für den Verlauf durch den Zahlenwert, damit der Eintrag für sich lesbar bleibt. */
export function describeWithAns(source: string, ans: number | null): string {
    return ans === null ? source : source.replace(ANS_PATTERN, `(${formatNumber(ans)})`);
}
