import { ANGLE_UNITS, type AngleUnit } from '../core/expression/evaluator.ts';
import { button, h, setFlag } from '../ui/dom.ts';
import { keepFocus } from '../ui/focus.ts';
import { createInsertKeys, type Insertion } from '../ui/insert-keys.ts';

/** Tasten der beiden Ebenen; `2nd` schaltet für eine Taste um. */
const LAYERS: readonly [readonly Insertion[], readonly Insertion[]] = [
    [
        ['sin', 'sin(', 'Sinus einfügen'],
        ['cos', 'cos(', 'Kosinus einfügen'],
        ['tan', 'tan(', 'Tangens einfügen'],
        ['cot', 'cot(', 'Kotangens einfügen'],
        ['=', ' = ', 'Gleichheitszeichen einfügen'],
        ['°', '°', 'Grad einfügen'],
        ['′', '′', 'Minuten einfügen'],
        ['″', '″', 'Sekunden einfügen'],
    ],
    [
        ['sin⁻¹', 'sin⁻¹(', 'Arkussinus einfügen'],
        ['cos⁻¹', 'cos⁻¹(', 'Arkuskosinus einfügen'],
        ['tan⁻¹', 'tan⁻¹(', 'Arkustangens einfügen'],
        ['sec', 'sec(', 'Sekans einfügen'],
        ['csc', 'csc(', 'Kosekans einfügen'],
        ['sinh', 'sinh(', 'Sinus hyperbolicus einfügen'],
        ['cosh', 'cosh(', 'Kosinus hyperbolicus einfügen'],
        ['tanh', 'tanh(', 'Tangens hyperbolicus einfügen'],
    ],
];
/** So viele Tasten einer Ebene stehen in der ersten Reihe, der Rest neben dem Winkelmaß. */
const FIRST_ROW = 5;

const UNIT_TITLES: Readonly<Record<AngleUnit, string>> = {
    DEG: 'Grad: voller Winkel 360°',
    RAD: 'Bogenmaß: voller Winkel 2π',
    GON: 'Gon oder Neugrad: voller Winkel 400 gon',
};

export interface UnitKeys {
    readonly keys: readonly HTMLButtonElement[];
    readonly show: (unit: AngleUnit) => void;
}

export function createUnitKeys(onChoose: (unit: AngleUnit) => void): UnitKeys {
    const keys = ANGLE_UNITS.map((unit) =>
        button(
            unit,
            () => {
                onChoose(unit);
            },
            { 'data-trig-unit': unit, title: UNIT_TITLES[unit] },
        ),
    );
    return {
        keys,
        show: (unit) => {
            for (const key of keys) {
                setFlag(key, 'aria-pressed', key.dataset['trigUnit'] === unit);
            }
        },
    };
}

export interface FunctionKeys {
    readonly element: HTMLElement;
    /** Zurück auf die erste Ebene */
    readonly reset: () => void;
}

export function createFunctionKeys(
    unitKeys: readonly HTMLButtonElement[],
    onInsert: (value: string) => void,
): FunctionKeys {
    let layer: 0 | 1 = 0;
    const shiftKey = button(
        '2nd',
        () => {
            showLayer(layer === 0 ? 1 : 0);
        },
        {
            title: 'Zweite Belegung für die nächste Taste',
            'aria-label': 'Zweite Belegung: 2nd',
            'data-trig-shift': true,
        },
    );
    const layers = LAYERS.map((insertions) =>
        createInsertKeys('trig', insertions, (value) => {
            onInsert(value);
            showLayer(0);
        }),
    );
    const functionRow = h('div', { role: 'group', 'aria-label': 'Funktionen' });
    const unitRow = h('div', { role: 'group', 'aria-label': 'Winkelmaß und Zeichen' });
    const showLayer = (next: 0 | 1): void => {
        layer = next;
        const keys = layers[next] ?? [];
        keepFocus(
            () => {
                functionRow.replaceChildren(shiftKey, ...keys.slice(0, FIRST_ROW));
                unitRow.replaceChildren(...unitKeys, ...keys.slice(FIRST_ROW));
            },
            () => shiftKey,
        );
        setFlag(shiftKey, 'aria-pressed', next === 1);
    };
    showLayer(0);
    return {
        element: h('div', { class: 'submenu-keys' }, functionRow, unitRow),
        reset: () => {
            showLayer(0);
        },
    };
}
