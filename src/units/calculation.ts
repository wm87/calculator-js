import { answer, type Answer, type Precision } from '../core/units/answer.ts';
import { asDifference } from '../core/units/categories.ts';
import { canConvert } from '../core/units/convert.ts';
import {
    parseCounterpart,
    parseRequest,
    parseUnit,
    type Request,
    type Unit,
} from '../core/units/parse.ts';
import { tryOrNull, type Side, type UnitChoice } from './unit-choice.ts';

export interface Outcome {
    /** `null`, wenn sich die Eingabe nicht lesen oder umrechnen lässt */
    readonly answer: Answer | null;
    readonly error: unknown;
    /** Seite, deren freies Feld den Fehler enthält; `null` steht für das Eingabefeld. */
    readonly side: Side | null;
}

export const NOTHING: Outcome = { answer: null, error: null, side: null };

const readUnit = (units: UnitChoice, side: Side): Unit | null =>
    tryOrNull(() => parseUnit(units.read(side)));

/** Liest die Anfrage; unter „Temperaturdifferenz“ sind 10 °C ein Unterschied. */
function readRequest(units: UnitChoice, text: string): Request {
    const { quantity, target } = parseRequest(text, readUnit(units, units.from));
    if (!units.readsDifferences()) return { quantity, target };
    const { unit } = quantity;
    return {
        quantity: { ...quantity, unit: unit === null ? null : asDifference(unit) },
        target: target === null ? null : asDifference(target),
    };
}

/**
 * Rechnet um, was im Eingabefeld steht. Einheiten im Text haben Vorrang und wandern in die Auswahl;
 * was er nicht nennt, kommt von dort.
 */
export function calculate(units: UnitChoice, text: string, precision: Precision): Outcome {
    let reading: Side | null = null;
    /** `other` ist die Gegenseite; nach ihr richtet sich, was ein Strich bedeutet. */
    const readSide = (side: Side, other: Unit | null): Unit => {
        reading = side;
        const unit = parseCounterpart(units.read(side), other);
        reading = null;
        return unit;
    };
    try {
        const { quantity, target } = readRequest(units, text);
        if (quantity.unit !== null) units.adopt(quantity.unit, target);
        const source = quantity.unit ?? readSide(units.from, target ?? readUnit(units, units.to));
        // „5 → mm“ nennt nur das Ziel; auch das soll beim Tauschen erhalten bleiben.
        const isOnlyTarget = quantity.unit === null && target !== null;
        if (isOnlyTarget && canConvert(source, target)) units.adopt(source, target);
        const goal = target ?? readSide(units.to, source);
        const isFreeGoal = target === null && units.isCustom();
        if (isFreeGoal && !canConvert(source, goal)) reading = units.to;
        return { ...NOTHING, answer: answer(quantity, source, goal, precision) };
    } catch (error) {
        return { answer: null, error, side: reading };
    }
}
