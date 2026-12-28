/**
 * So viele Abschnitte weit wird nachgesehen, ob die Schwingung noch abreißt. Danach kennt eine
 * Gleitkommazahl die Phase nicht mehr auf sechs Stellen.
 */
export const HORIZON = 2 ** 30;

/** Stützstellen je Verdopplung */
export const GRID = 8;
/** Bei einem glatten Abfall wächst die Rauheit von einer Verdopplung zur nächsten höchstens so stark. */
export const SUDDEN = 8;

/**
 * Fehlt nach einem Abriss die Vorgeschichte, gilt diese Rauheit als plötzlich. Um den Faktor e weicht
 * ein glatter Abfall auf so kurzer Strecke erst ab, wenn er längst abgeklungen ist.
 */
export const STEEP = 1;

/** Bereich der Vorschau */
export interface Range {
    /** Seit hier fällt die Schwingung glatt. */
    readonly origin: number;
    /** Bis hier ist über sie alles bekannt. */
    readonly start: number;
    /** Ob sie dort schon zu Ende ist */
    readonly isOver: boolean;
    /** So kleine Abschnitte verfälschen den Wert nicht. */
    readonly negligible: number;
}

/** Höhe des Abfalls an einer Stelle */
export interface Level {
    readonly t: number;
    /** Koordinate, über der die Höhen verglichen werden */
    readonly at: number;
    /** Logarithmus von ∫ |g| über den Abschnitt */
    readonly height: number;
    /** Werte von g, an jeder Stelle bei denselben Phasen */
    readonly values: readonly number[];
}

/**
 * Ob sich die Schwingung vor einer Stelle umgekehrt hat. An cos(t)·tanh(t − 1000) sieht man das nur im
 * Vergleich; ihre Höhe ist davor und danach gleich.
 */
function isTurned(levels: readonly Level[], index: number): boolean {
    const [before, own] = [levels[index - 1]?.values ?? [], levels[index]?.values ?? []];
    return own.reduce((sum, value, phase) => sum + value * (before[phase] ?? 0), 0) < 0;
}

/** Wie weit die mittlere von fünf Höhen neben dem kubischen Polynom durch die übrigen liegt */
export function roughnessAt(levels: readonly Level[], index: number): number {
    const near = levels.slice(Math.max(0, index - 2), index + 3);
    const middle = levels[index];
    if (near.length < 5 || middle === undefined) return 0;
    const others = near.filter((level) => level !== middle);
    let expected = 0;
    for (const own of others) {
        let share = 1;
        for (const other of others) {
            if (other !== own) share *= (middle.at - other.at) / (own.at - other.at);
        }
        expected += share * own.height;
    }
    return Math.abs(middle.height - expected);
}

/** Größere der beiden Höhen neben einer Stelle, nicht mehr logarithmisch */
function heightAround(levels: readonly Level[], index: number): number {
    const sides = [levels[index - 1], levels[index + 1]];
    return Math.exp(Math.max(...sides.map((level) => level?.height ?? -Infinity)));
}

/** Teil der Vorschau, in dem sich der Abfall plötzlich ändert */
export interface Suspect {
    /** Auffällige Stellen, die zusammenhängen, und je eine davor und dahinter */
    readonly grid: readonly number[];
    /** Größere Rauheit fällt auf. */
    readonly limit: number;
}

/**
 * Bereiche, in denen die Rauheit über ihrer Grenze liegt. Ein Abriss färbt auf die Stellen neben ihm ab;
 * hängen auffällige Stellen zusammen, können es deshalb einer sein oder mehrere.
 */
export function roughParts(
    levels: readonly Level[],
    limits: readonly number[],
    negligible: number,
): readonly Suspect[] {
    const parts: Suspect[] = [];
    let isOpen = false;
    for (const [index, limit] of limits.entries()) {
        const roughness = isTurned(levels, index) ? Infinity : roughnessAt(levels, index);
        // Mal der Höhe: Wo fast nichts mehr ist, fielen auch gerundete Werte auf.
        const effect = Math.min(1, roughness) * heightAround(levels, index);
        const isRough = index > 0 && roughness > limit && effect > negligible;
        if (isRough) {
            const last = isOpen ? parts.pop() : undefined;
            const near = levels.slice(index - 1, index + 2).map(({ t }) => t);
            parts.push({
                grid: [...(last?.grid.slice(0, -2) ?? []), ...near],
                limit: Math.min(limit, last?.limit ?? limit),
            });
        }
        isOpen = isRough;
    }
    return parts;
}

/** Die Stelle, an der eine Änderung des Abfalls am meisten ausmacht, und wie viel */
export function roughestOf(levels: readonly Level[]): {
    readonly t: number;
    readonly effect: number;
} {
    const effects = levels.map(
        (_, index) => roughnessAt(levels, index) * heightAround(levels, index),
    );
    const effect = Math.max(...effects);
    return { t: levels[effects.indexOf(effect)]?.t ?? NaN, effect };
}
