import { withBudget } from '../budget.ts';
import { toText, type Notation } from '../calculus/notation.ts';
import type { Value } from '../calculus/value.ts';
import { CalculatorError } from '../errors.ts';
import { describeWithAns, mentionsAns } from '../expression/ans.ts';
import type { AngleUnit } from '../expression/evaluator.ts';
import type { Environment } from '../standard/exact.ts';
import { writeExactly } from '../standard/result.ts';
import { analyse, type Analysis } from './analysis.ts';
import { writeSetting } from './line.ts';

/**
 * Zeile im Verlauf. Sie nennt alles, wovon ihr Ergebnis abhängt, und stimmt deshalb auch noch, wenn
 * Winkelmaß und ANS sich geändert haben.
 */
export interface Entry {
    /** Eingabe, die mit `unit` und `ans` wieder dasselbe ergibt */
    readonly source: string;
    readonly unit: AngleUnit;
    /** Wert für „Ans“, falls es in der Eingabe stehen bleibt */
    readonly ans: Value | null;
    readonly result: Notation;
}

/** Schritte, um eine Rechnung mit ausgeschriebenem ANS zu prüfen, höchstens rund 0,3 Sekunden */
const SPELLING_BUDGET = 300_000;

/** Dieselbe Eingabe mit ausgeschriebenem ANS; `null`, wenn sie so nicht dasselbe ergäbe */
function spellOut({ source, result }: Analysis, environment: Environment): string | null {
    const written = environment.ans === null ? null : writeExactly(environment.ans);
    if (written === null) return null;
    const spelledOut = describeWithAns(source, written);
    try {
        const analysis = withBudget(
            SPELLING_BUDGET,
            () => analyse(spelledOut, { ...environment, ans: null }),
            () => null,
        );
        // Eingesetzt kann ein Text etwas anderes heißen: sin^(-1) ist die Umkehrfunktion.
        const isSame = analysis !== null && toText(analysis.result) === toText(result);
        return isSame ? spelledOut : null;
    } catch (error) {
        // Ausgeschrieben kann die Eingabe zu lang sein.
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

/**
 * Hält eine Rechnung für den Verlauf fest. „Ans“ hieße später etwas anderes; es steht deshalb als
 * Zahl da, solange das nichts am Ergebnis ändert, und sonst mit seinem Wert daneben.
 */
export function createEntry(analysis: Analysis, environment: Environment): Entry {
    const { source, unit, result } = analysis;
    if (!mentionsAns(source)) return { source, unit, ans: null, result };
    const spelledOut = spellOut(analysis, environment);
    return spelledOut === null
        ? { source, unit, ans: environment.ans, result }
        : { source: spelledOut, unit, ans: null, result };
}

/** Eingabe mit allem, wovon ihr Ergebnis abhängt: `sin(Ans)  (DEG, Ans ≈ 33.3333333333)` */
export const writeTitle = ({ source, unit, ans }: Entry): string =>
    `${source} ${toText(writeSetting(unit, ans))}`;
