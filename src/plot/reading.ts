import { parseConstant } from '../core/calculus/parse.ts';
import type { Term } from '../core/calculus/term.ts';
import { fromTerm, type Value } from '../core/calculus/value.ts';
import {
    createPlotFunction,
    splitExpressions,
    type PlotFunction,
} from '../core/curve/plot-function.ts';
import { CalculatorError } from '../core/errors.ts';
import { curvesOf, surveyOf } from './curves.ts';
import { findTrouble, type Range } from './range.ts';
import { isDrawable } from './viewport.ts';

/** Gezeichnete Funktionen mit ihrem Intervall und dem ANS, das für alle Felder galt */
export interface Drawing {
    readonly functions: readonly PlotFunction[];
    readonly range: Range;
    readonly ans: Value | null;
}

/** Texte der Felder, aus denen eine Zeichnung entsteht */
export interface PlotTexts {
    readonly expression: string;
    readonly from: string;
    readonly to: string;
}
export type FieldName = keyof PlotTexts;

export type Reading =
    /** Zu lesen; `hint` sagt, warum trotzdem wenig zu sehen ist. */
    | { readonly drawing: Drawing; readonly hint: string }
    /** Nichts zu zeichnen; schuld sind die genannten Felder. */
    | { readonly drawing: null; readonly error: unknown; readonly fields: readonly FieldName[] };

interface ExactValue extends Value {
    readonly exact: Term;
}

/** Liest Grenzen und Stellen; auch `2π` und `√2` sind erlaubt. */
export function readConstant(text: string, name: string, ans: Value | null): ExactValue {
    if (text.trim() === '') throw new CalculatorError('input', `${name} fehlt`);
    const exact = parseConstant(text, name, ans);
    const { value } = fromTerm(exact);
    if (Math.abs(value) === Infinity) throw new CalculatorError('input', `${name} ist zu groß`);
    if (Number.isNaN(value)) throw new CalculatorError('input', `${name} ist keine Zahl`);
    return { value, exact };
}

/** Grenze des Intervalls; die Meldung nennt immer, welche der beiden gemeint ist. */
function readBound(text: string, name: string, ans: Value | null): ExactValue {
    try {
        return readConstant(text, name, ans);
    } catch (error) {
        const isNamed = !(error instanceof CalculatorError) || error.message.includes(name);
        throw isNamed ? error : new CalculatorError(error.code, `${name}: ${error.message}`);
    }
}

function rangeBetween(from: ExactValue, to: ExactValue): Range {
    if (from.value >= to.value) {
        throw new CalculatorError('input', 'Intervall ungültig: „von“ muss kleiner als „bis“ sein');
    }
    if (!isDrawable(from.value, to.value)) {
        throw new CalculatorError('input', 'Das Intervall ist zu schmal für eine Zeichnung');
    }
    return { min: from.value, max: to.value, from: from.exact, to: to.exact };
}

/** Erster Grund, warum im Intervall wenig zu sehen ist; wirft, wenn es gar nichts zu sehen gibt. */
function hintFor(functions: readonly PlotFunction[], { min, max }: Range): string {
    const troubles = functions.flatMap(
        (plot) => findTrouble(plot.source, surveyOf(curvesOf(plot).value, min, max)) ?? [],
    );
    const empty = troubles.find(({ isEmpty }) => isEmpty);
    if (empty !== undefined) throw new CalculatorError('domain', empty.message);
    return troubles[0]?.message ?? '';
}

/** Liest alle Felder; bei einem Fehler steht dabei, welche ihn verursachen. */
export function readDrawing(texts: PlotTexts, ans: Value | null): Reading {
    let fields: readonly FieldName[] = ['expression'];
    try {
        const sources = splitExpressions(texts.expression);
        if (sources.length === 0) {
            throw new CalculatorError('input', 'Bitte eine Funktion eingeben, z. B. sin(x).');
        }
        fields = ['from'];
        const from = readBound(texts.from, '„von“', ans);
        fields = ['to'];
        const to = readBound(texts.to, '„bis“', ans);
        fields = ['from', 'to'];
        const range = rangeBetween(from, to);
        fields = ['expression'];
        const functions = sources.map((source) => createPlotFunction(source, ans));
        return { drawing: { functions, range, ans }, hint: hintFor(functions, range) };
    } catch (error) {
        return { drawing: null, error, fields };
    }
}
