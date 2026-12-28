import type { AngleUnit } from '../core/expression/evaluator.ts';
import type { Report, Value } from '../core/matrix/evaluate.ts';
import { relationOf, typesetMinus, writeEntry, type Written } from '../core/matrix/format.ts';
import type { MatrixName } from '../core/matrix/syntax.ts';
import { isSameEntries, writeTexts, type Texts } from './content.ts';

/** ANS einer Rechnung samt seiner Schreibweise; sie jedes Mal neu zu bilden, bremste den Verlauf. */
export interface UsedAns {
    readonly value: Value;
    /** `Ans = 1/2` oder `Ans ≈ [1.4142136 2; 3 4]` */
    readonly text: string;
}

/** Rechnung mit Ergebnis und allem, wovon es abhängt */
export interface HistoryEntry {
    readonly source: string;
    readonly report: Report;
    /** Winkelmaß; fehlt, wenn das Ergebnis nicht davon abhängt. */
    readonly unit: AngleUnit | null;
    /** ANS zum Zeitpunkt der Rechnung; fehlt, wenn es nicht vorkommt. */
    readonly ans: UsedAns | null;
    /** Einträge der benutzten Matrizen zum Zeitpunkt der Rechnung */
    readonly matrices: ReadonlyMap<MatrixName, Texts>;
}

/** Stand der Eingaben, mit dem sich eine frühere Rechnung vergleicht */
export interface Inputs {
    readonly unit: AngleUnit;
    readonly textsOf: (name: MatrixName) => Texts;
}

/** `Ans` steht in der gesetzten Schreibweise genau dann, wenn es in die Rechnung eingeht. */
export const usesAns = ({ label }: Report): boolean => label.includes('Ans');

export function describeAns(value: Value): UsedAns {
    const rows = value.type === 'matrix' ? value.rows : [[value.value]];
    const written = rows.map((row) => row.map((entry): Written => writeEntry(entry, 'fraction')));
    const relation = relationOf({ isExact: written.flat().every(({ isExact }) => isExact) });
    const texts = written.map((row) => row.map(({ text }) => text));
    const text = value.type === 'matrix' ? writeTexts(texts) : texts.join();
    return { value, text: `Ans ${relation} ${typesetMinus(text)}` };
}

/** Benutzte Matrizen, deren Einträge inzwischen andere sind */
export const changedMatrices = (
    { matrices }: HistoryEntry,
    { textsOf }: Inputs,
): ReadonlyMap<MatrixName, Texts> =>
    new Map([...matrices].filter(([name, texts]) => !isSameEntries(texts, textsOf(name))));

/** `det(A) (DEG)`; das Winkelmaß gehört zu jeder Nennung des Ergebnisses. */
export const headingOf = ({ report, unit }: HistoryEntry): string =>
    unit === null ? report.label : `${report.label} (${unit})`;

/**
 * Titel im Verlauf, der für sich allein stimmt: `det(A) (DEG, A = [1 2; 3 4])`. Ohne Zusatz meint
 * ein Name die Matrix, wie sie jetzt auf ihrem Blatt steht.
 */
export function titleOf(entry: HistoryEntry, inputs: Inputs): string {
    const { report, unit, ans } = entry;
    const notes = [
        ...(unit === null ? [] : [unit]),
        ...(ans === null ? [] : [ans.text]),
        ...writeChanged(entry, inputs),
    ];
    return notes.length === 0 ? report.label : `${report.label} (${notes.join(', ')})`;
}

/** Frühere Einträge der geänderten Matrizen, je `A = [1 2; 3 4]` */
export const writeChanged = (entry: HistoryEntry, inputs: Inputs): string[] =>
    Array.from(
        changedMatrices(entry, inputs),
        ([name, texts]) => `${name} = ${typesetMinus(writeTexts(texts))}`,
    );

/** Sagt, warum dieselbe Rechnung heute etwas anderes ergäbe; leer, wenn alles noch gilt. */
export function describeChanges(entry: HistoryEntry, inputs: Inputs): string {
    const names = [...changedMatrices(entry, inputs).keys()];
    const last = names.at(-1);
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} und ${last ?? ''}` : last;
    const verb = names.length > 1 ? 'wurden' : 'wurde';
    const isOtherUnit = entry.unit !== null && entry.unit !== inputs.unit;
    return [
        ...(list === undefined ? [] : [`${list} ${verb} seitdem geändert.`]),
        ...(isOtherUnit ? [`Das Winkelmaß ist jetzt ${inputs.unit}.`] : []),
    ].join(' ');
}
