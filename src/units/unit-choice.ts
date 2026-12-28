import { CalculatorError } from '../core/errors.ts';
import {
    findCategory,
    getCategory,
    TEMPERATURE_DIFFERENCE,
    UNIT_CATEGORIES,
    type UnitCategory,
} from '../core/units/categories.ts';
import { canConvert } from '../core/units/convert.ts';
import { parseCounterpart, parseUnit, type Unit } from '../core/units/parse.ts';
import { h } from '../ui/dom.ts';
import { createExpressionField } from '../ui/report.ts';
import { replaceText } from '../ui/text-field.ts';

/** Größe und Zieleinheit, die der Benutzer selbst gewählt hat; leer, wenn die Wahl nicht mehr gilt */
interface Chosen {
    readonly category: string;
    readonly to: string;
}

/** Was in den Auswahllisten oder freien Feldern steht */
interface Shown {
    readonly category: string;
    readonly from: string;
    readonly to: string;
}

/** Eine Angabe im Eingabefeld und die Auswahl, die dazu auf dem Bildschirm stand */
interface Draft extends Shown {
    readonly text: string;
}

/** Stand für den Verlauf */
export interface SavedChoice extends Shown {
    readonly chosen: Chosen;
}

/** „Von“ oder „Nach“: eine Liste und, für zusammengesetzte Einheiten, ein Textfeld */
export interface Side {
    readonly label: string;
    readonly select: HTMLSelectElement;
    readonly custom: HTMLInputElement;
}

export interface UnitChoice {
    readonly category: HTMLSelectElement;
    readonly from: Side;
    readonly to: Side;
    /** Sind die Einheiten frei geschrieben statt ausgewählt? */
    readonly isCustom: () => boolean;
    readonly selected: () => UnitCategory | undefined;
    /** Unter „Temperaturdifferenz“ sind 10 °C ein Unterschied. */
    readonly readsDifferences: () => boolean;
    readonly read: (side: Side) => string;
    /** Wahl des Benutzers; unbekannte Größen wechseln zu den freien Einheiten. */
    readonly choose: (category: string, source: string, target: string, text: string) => void;
    /** Zieleinheit, die in einem freien Feld entsteht */
    readonly chooseCustom: (text: string) => void;
    /** Übernimmt Einheiten, die im Eingabefeld stehen. */
    readonly adopt: (source: Unit, target: Unit | null) => void;
    /** Stellt sich auf einen geänderten Text im Eingabefeld ein, bevor er gelesen wird. */
    readonly follow: (text: string) => void;
    /** Merkt sich den Stand zu einem lesbaren Text, sofern er die laufende Angabe fortsetzt. */
    readonly keep: (text: string) => void;
    readonly save: () => SavedChoice;
    readonly restore: (saved: SavedChoice, text: string) => void;
}

/** Frei geschriebene Einheiten wie kg·m/s² statt einer Auswahl */
export const CUSTOM = 'custom';

/** Liest etwas, das unvollständig sein darf; Programmfehler bleiben sichtbar. */
export function tryOrNull<T>(read: () => T): T | null {
    try {
        return read();
    } catch (error) {
        if (error instanceof CalculatorError) return null;
        throw error;
    }
}

const createSide = (name: string, label: string, placeholder: string): Side => ({
    label,
    select: h('select', { [`data-conv-${name}`]: true, 'aria-label': label }),
    custom: createExpressionField(`${label}, frei geschrieben`, {
        placeholder,
        [`data-conv-custom-${name}`]: true,
    }),
});

/** Auswahl von Größe und Einheiten, die auch den Einheiten im Eingabefeld folgt */
export function createUnitChoice(): UnitChoice {
    /**
     * Beim Tippen von „90 min“ stehen zwischendurch Meter und Meilen da. Das ändert die Auswahl
     * auf dem Bildschirm, darf aber die Wahl des Benutzers nicht überschreiben.
     */
    let chosen: Chosen = { category: '', to: '' };
    /** Längster lesbarer Stand der laufenden Angabe, denn beim Löschen entstehen wieder halbe Einheiten. */
    let draft: Draft = { text: '', category: '', from: '', to: '' };

    const category = h(
        'select',
        { 'data-conv-cat': true, 'aria-label': 'Größe', title: 'Größe' },
        ...UNIT_CATEGORIES.map(({ id, label }) => h('option', { value: id }, label)),
        h('option', { value: CUSTOM }, 'Freie Einheiten'),
    );
    const from = createSide('from', 'Von', 'z. B. kg·m/s²');
    const to = createSide('to', 'Nach', 'z. B. N');

    const isCustom = (): boolean => category.value === CUSTOM;
    const read = ({ select, custom }: Side): string => (isCustom() ? custom.value : select.value);
    const shown = (): Shown => ({ category: category.value, from: read(from), to: read(to) });

    const setUnits = (id: string, source: string, target: string): void => {
        const next = getCategory(id);
        category.value = next === undefined ? CUSTOM : id;
        for (const [side, unit] of [
            [from, source],
            [to, target],
        ] as const) {
            side.select.replaceChildren(
                ...(next?.units ?? []).map(({ unit: value, name }) =>
                    // Das Zeichen zuerst: Reicht der Platz im geschlossenen Feld nicht, fehlt der Name.
                    h('option', { value }, `${value} – ${name}`),
                ),
            );
            side.select.value = unit;
            replaceText(side.custom, unit);
            side.select.hidden = next === undefined;
            side.custom.hidden = next !== undefined;
        }
    };

    /** Beim Tippen bleibt die Auswahl meist gleich und wird dann nicht neu aufgebaut. */
    const showUnits = (id: string, source: string, target: string): void => {
        const current = shown();
        const isShown = current.category === id && current.from === source;
        if (!isShown || current.to !== target) setUnits(id, source, target);
    };

    const store = (text: string): void => {
        draft = { ...shown(), text };
    };

    /**
     * Ein Text, der nur wächst oder schrumpft, ist dieselbe Angabe. Mit einer neuen verfällt die
     * gewählte Größe, wenn inzwischen eine andere auf dem Bildschirm steht: Sonst läse
     * „Temperaturdifferenz“ °C unsichtbar weiter als Unterschied.
     */
    const follow = (text: string): void => {
        if (text.startsWith(draft.text)) return;
        showUnits(draft.category, draft.from, draft.to);
        if (text !== '' && draft.text.startsWith(text)) return;
        draft = { ...draft, text: '' };
        const size = getCategory(chosen.category);
        if (size === undefined) return;
        const source = tryOrNull(() => parseUnit(draft.from));
        const isSameSize = source !== null && canConvert(source, parseUnit(size.initial[0]));
        if (!isSameSize) chosen = { ...chosen, category: '' };
    };

    /** Maßgeblich sind nur der vollständige Text und die Wahl des Benutzers, nicht der Weg dahin. */
    const adopt = (source: Unit, target: Unit | null): void => {
        if (target !== null && canConvert(source, target)) chosen = { ...chosen, to: target.text };
        const listed = findCategory(source, getCategory(chosen.category));
        const offers = (unit: Unit): boolean =>
            listed?.units.some((choice) => choice.unit === unit.text) === true;
        const wanted = target ?? tryOrNull(() => parseCounterpart(chosen.to, source));
        const fallback = listed?.initial.find((unit) => unit !== source.text) ?? source.text;
        const keepsTarget = wanted !== null && (target !== null || canConvert(source, wanted));
        const goal = keepsTarget ? wanted.text : fallback;
        const isListed = listed !== undefined && (!keepsTarget || offers(wanted));
        showUnits(isListed ? listed.id : CUSTOM, source.text, goal);
    };

    return {
        category,
        from,
        to,
        isCustom,
        selected: () => getCategory(category.value),
        readsDifferences: () => chosen.category === TEMPERATURE_DIFFERENCE,
        read,
        choose: (id, source, target, text) => {
            chosen = { category: id, to: target };
            setUnits(id, source, target);
            store(text);
        },
        chooseCustom: (text) => {
            chosen = { category: CUSTOM, to: to.custom.value };
            store(text);
        },
        adopt,
        follow,
        keep: (text) => {
            if (text.startsWith(draft.text)) store(text);
        },
        save: () => ({ ...shown(), chosen }),
        restore: (saved, text) => {
            setUnits(saved.category, saved.from, saved.to);
            ({ chosen } = saved);
            store(text);
        },
    };
}
