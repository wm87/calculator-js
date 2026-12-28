/** So viele Perioden nach der höchsten Stelle entscheiden, ob die Transformation gelingt. */
export const MIN_WAVES = 60;
/** Eine Schwingung ist glatt oder hat wenige Knicke. */
export const EVALUATIONS_PER_SECTION = 6000;
/** Dieser Fehler, relativ zu ∫ |g|, lässt sich durch weitere Perioden kaum verkleinern. */
export const PRECISE = 1e-13;
/** Bis zu diesem Fehler, relativ zu ∫ |g|, lohnt es nicht, noch weiter zu summieren. */
export const SUFFICIENT = 1e-10;

/** Ränder von `count` Abschnitten ab `start` */
export const boundaries = (start: number, length: number, count: number): number[] =>
    Array.from({ length: count + 1 }, (_, index) => start + index * length);

export const ascending = (values: Iterable<number>): number[] => [...values].sort((a, b) => a - b);

/** An diesem krummen Anteil ihres Abschnitts liegt eine bekannte Stelle. */
const SHARE = 0.63;
/** Nach außen werden die Abschnitte neben ihr je um diesen Faktor länger. */
const GROWTH = 5;

/**
 * Ränder von `count` Abschnitten ab `start`. Eine steile Stufe zwischen der letzten Stützstelle eines
 * Abschnitts und seinem Rand bliebe unbemerkt. Deshalb bekommt jede bekannte Stelle einen eigenen
 * Abschnitt, in dem sie auch nach mehrmaligem Halbieren nicht am Rand liegt, und die Länge der
 * nächsten wächst mit dem Abstand von ihr. Die gewöhnlichen Ränder bleiben; dort knickt |sin t|.
 */
export function boundariesAround(
    places: readonly number[],
    start: number,
    length: number,
    count: number,
): readonly number[] {
    const regular = boundaries(start, length, count);
    const end = regular.at(-1) ?? start;
    // Auch gleich hinter dem Ende verlangt eine Stelle davor kurze Abschnitte.
    const near = [...new Set(places)].filter(
        (place) => place > start - length && place < end + length,
    );
    if (near.length === 0) return regular;
    const stops = new Set([start - length, ...regular, end + length]);
    for (const [index, place] of near.entries()) {
        const distances = [...stops].map((stop) => stop - place);
        const before = -Math.max(...distances.filter((distance) => distance < 0));
        const after = Math.min(...distances.filter((distance) => distance > 0));
        const gap = (near[index + 1] ?? Infinity) - place;
        const width = Math.min(0.5 * length, before / SHARE, after / (1 - SHARE), gap);
        for (const [first, room] of [
            [-SHARE * width, place - (near[index - 1] ?? -Infinity)],
            [(1 - SHARE) * width, 0.5 * gap],
        ] as const) {
            const limit = Math.min(room, length);
            for (let distance = first; Math.abs(distance) < limit; distance *= GROWTH) {
                stops.add(place + distance);
            }
        }
    }
    return ascending(stops).filter((stop) => stop >= start && stop <= end);
}

/** Funktionsaufrufe für einen glatten Abschnitt und seine beiden Hälften, die ihn bestätigen */
export const SMOOTH_SECTION = 45;
