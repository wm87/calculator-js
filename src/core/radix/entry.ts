import { rational } from '../exact/rational.ts';
import { describeInRadix, mentionsAns } from '../expression/ans.ts';
import type { Answer } from './answer.ts';
import type { InputBase } from './bases.ts';
import { displayInBase, writeRounded, writeSource } from './inspect.ts';
import { abbreviate } from './positional.ts';
import { nameOf, wrap, type WordFormat } from './word.ts';

/** Eingabe samt allem, was ihre Bedeutung bestimmt */
export interface Request {
    readonly source: string;
    readonly base: InputBase;
    readonly format: WordFormat;
}

/** Zeile im Verlauf; sie bleibt wahr, wenn sich Basis, Wortbreite oder ANS später ändern. */
export interface Entry extends Request {
    /** Gerundeter Wert für „ANS“; es bleibt in der Eingabe stehen, denn genau hinschreiben lässt er sich nicht. */
    readonly ans: Answer | null;
    readonly result: string;
}

/** Hält eine Rechnung fest. „ANS“ hieße später etwas anderes; ein genauer Wert steht deshalb da. */
export function createEntry(request: Request, ans: Answer | null, result: Answer): Entry {
    const { source, base, format } = request;
    const entry = {
        ...request,
        ans: null,
        result:
            result.error === null
                ? writeSource(result, base, format)
                : displayInBase(result, base, format),
    };
    if (ans === null || !mentionsAns(source)) return entry;
    if (ans.error !== null) return { ...entry, ans };
    const { n, d } = ans.value;
    const value = d === 1n ? rational(wrap(n, format)) : ans.value;
    const written = writeSource({ ...ans, value }, base, format);
    return { ...entry, source: describeInRadix(source, written) };
}

/** Eingabe mit allem, wovon ihr Ergebnis abhängt: `ANS*2  (HEX, unbegrenzt, Ans ≈ 1.41421356237)` */
export function titleOf({ source, base, format, ans }: Entry): string {
    const notes = [
        ...(base === 'DEC' ? [] : [base]),
        nameOf(format),
        ...(ans === null ? [] : [`Ans ≈ ${writeRounded(ans)}`]),
    ];
    return `${abbreviate(source)}  (${notes.join(', ')})`;
}
