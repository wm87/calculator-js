import { UNIT_CATEGORIES, type UnitCategory } from './category-table.ts';
import { DIMENSIONLESS, isPureTime, isSameDimension, type Dimension } from './dimension.ts';
import { parseUnit, type Unit } from './parse.ts';

export { UNIT_CATEGORIES, type UnitCategory };

const offers = ({ units }: UnitCategory, { text }: Unit): boolean =>
    units.some(({ unit }) => unit === text);

export function getCategory(id: string): UnitCategory | undefined {
    return UNIT_CATEGORIES.find((candidate) => candidate.id === id);
}

/** Kategorie, die eine Einheit als Auswahl anbietet; `preferred` gewinnt bei Mehrdeutigkeit. */
export function findCategory(unit: Unit, preferred?: UnitCategory): UnitCategory | undefined {
    const candidates = preferred === undefined ? UNIT_CATEGORIES : [preferred, ...UNIT_CATEGORIES];
    return candidates.find((candidate) => offers(candidate, unit));
}

export const TEMPERATURE_DIFFERENCE = 'temperature-difference';

/** Liest °C und °F als Unterschied zweier Temperaturen. */
export function asDifference(unit: Unit): Unit {
    return unit.offset === null ? unit : parseUnit(`Δ${unit.text}`);
}

const labelsOf = (dimension: Dimension): string[] =>
    UNIT_CATEGORIES.filter(({ initial }) =>
        isSameDimension(parseUnit(initial[0]).dimension, dimension),
    ).map(({ label }) => label);

/** Name der Größe, zum Beispiel „Geschwindigkeit“ für m/s; gleiche Dimension kann mehrere haben. */
export const nameOfDimension = (dimension: Dimension): string | null =>
    labelsOf(dimension).join(' oder ') || null;

/** Eigene Größe einer einzelnen Einheit; Gy/h ist keine Energiedosis mehr. */
function quantityOf({ parts }: Unit): string | null {
    const [only] = parts;
    const isSingle = parts.length === 1 && only?.exponent === 1 && only.power === 1;
    return isSingle ? (only.source?.unit.quantity ?? null) : null;
}

/**
 * Name der Größe einer Einheit. Die Dimension allein genügt nicht: Ein Verbrauch in l/(100 km) ist
 * keine Fläche. `other` ist die Gegenseite einer Umrechnung und entscheidet, ob K eine Temperatur
 * oder eine Differenz meint.
 */
export function nameOfUnit(unit: Unit, other = unit): string | null {
    const { dimension, geometry, parts } = unit;
    const shared = UNIT_CATEGORIES.find(
        (candidate) => offers(candidate, unit) && offers(candidate, other),
    );
    const listed = shared ?? findCategory(unit);
    if (listed !== undefined) return listed.label;
    // Prozent ist kein Winkel, rad/s keine Frequenz und W/sr keine Leistung.
    const isAngular = (geometry.angle !== 0 && isPureTime(dimension)) || geometry.solid !== 0;
    if (isAngular || isSameDimension(dimension, DIMENSIONLESS)) return null;
    // Bq ist keine Frequenz und Gy → J/kg eine Dosis, auch ohne Eintrag in der Auswahl.
    const isSameSize = isSameDimension(dimension, other.dimension);
    const quantity = quantityOf(unit) ?? (isSameSize ? quantityOf(other) : null);
    if (quantity !== null) return quantity;
    // Die Gegenseite kann ein Kehrwert sein: Zu kHz nennt „Zeit“ mit s nicht die richtige Größe.
    const target = findCategory(other);
    const isShared = target?.units.some(({ unit: listedUnit }) =>
        isSameDimension(parseUnit(listedUnit).dimension, dimension),
    );
    if (target !== undefined && isShared === true) return target.label;
    // Verbrauch und Drehmoment sind immer zusammengesetzt: dm² ist eine Fläche, MeV eine Energie.
    return parts.length === 1 ? (labelsOf(dimension)[0] ?? null) : nameOfDimension(dimension);
}
