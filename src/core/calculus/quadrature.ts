import type { RealFunction } from './numeric.ts';

/**
 * Doppelt exponentielle Quadratur für uneigentliche Integrale. Die Substitution lässt den
 * Integranden an den Rändern so schnell abfallen, dass integrierbare Singularitäten nicht stören.
 * Der Fehler ist aus der Verfeinerung geschätzt, nicht bewiesen.
 */
export interface Estimate {
    readonly value: number;
    readonly error: number;
    /** Näherung für ∫ |f|, der Maßstab für Auslöschung und für den Fehler */
    readonly size: number;
}

const MAX_LEVEL = 8;
/** So weit reicht die Summe; t ist dort auf 10^(−68) der Länge gefallen oder auf 10^34 gewachsen. */
const LIMIT = 4.6;
const TOLERANCE = 1e-14;

/** Beitrag |f|·w der Stelle `at`; `NaN` an einer Definitionslücke, ∞, wo der Wert fehlt */
interface Sample {
    readonly at: number;
    readonly size: number;
}

/** Zu jeder Stelle der größere Beitrag der beiden letzten mit Wert; `null`, solange es keine gibt */
function lastKnown(samples: readonly Sample[]): readonly (number | null)[] {
    let last: number | null = null;
    let older = 0;
    return samples.map(({ size }) => {
        if (Number.isFinite(size)) [older, last] = [last ?? 0, size];
        return last === null ? null : Math.max(last, older);
    });
}

/**
 * Was die Stellen ohne Wert höchstens beitragen, je Einheit der Schrittweite: Zu den Rändern hin
 * fällt der Integrand ab, dort sind es höchstens die Beiträge der nächsten Stellen mit Wert. Fehlt
 * ein Wert dagegen mitten im Bereich, ist über ihn nichts bekannt.
 */
function missingSize(samples: readonly Sample[]): number {
    const ordered = samples.toSorted((a, b) => a.at - b.at);
    const before = lastKnown(ordered);
    const after = lastKnown(ordered.toReversed()).toReversed();
    let total = 0;
    for (const [index, { size }] of ordered.entries()) {
        if (Number.isFinite(size)) continue;
        const [left, right] = [before[index] ?? null, after[index] ?? null];
        const isInside = left !== null && right !== null;
        const isOpen = isInside ? !Number.isNaN(size) : left === right;
        total += isOpen ? Infinity : Math.max(left ?? 0, right ?? 0);
    }
    return total;
}

/** Summe aller weiteren Beträge, wenn sie geometrisch fallen */
export function restAfter(previous: number, last: number): number {
    if (last === 0) return 0;
    return last < previous ? last * (last / (previous - last)) : Infinity;
}

/** Beiträge jenseits von LIMIT auf einer Seite */
interface Tail {
    readonly valueAt: (distance: number) => number;
    /** Relative Unsicherheit eines Beitrags */
    readonly doubtAt: (distance: number) => number;
    /** Bis hierher sind sie nicht zu vernachlässigen. */
    readonly reach: number;
}

const NO_TAIL: Tail = { valueAt: () => 0, doubtAt: () => 0, reach: LIMIT };
/** Abstand der Stellen vor LIMIT, an denen das Gesetz des Abfalls abgelesen wird */
const LAW_STEP = 0.3;
/** Reicht der Rest noch weiter, konvergiert das Integral kaum oder gar nicht. */
const MAX_REACH = 40;

/**
 * Setzt die Beiträge jenseits von LIMIT fort. An einer Singularität wie t^(−0,9) oder bei einem Abfall
 * wie t^(−1,1) fehlt dort noch etwas; weiter außen ginge t aber bald über jede Gleitkommazahl hinaus.
 * So nah am Rand sind beide eine Potenz von t, vielleicht mal einer Potenz von ln t. Mit s = sinh |u|
 * ist der Beitrag dann cosh u · e^(a + b·s) · s^c. Drei Stellen legen a, b und c fest, eine vierte prüft
 * sie. Das Ergebnis ist `null`, wenn die Beiträge nicht abnehmen, wie bei einer Schwingung.
 */
function tailOf(weighted: RealFunction, side: number, negligible: number): Tail | null {
    const last = weighted(side * LIMIT);
    // Wo Werte fehlen, zählt sie schon `missingSize`.
    if (!Number.isFinite(last) || Math.abs(last) <= negligible) return NO_TAIL;
    const [end, second, third, check] = [0, 1, 2, 3].map((index) => {
        const u = LIMIT - index * LAW_STEP;
        return {
            s: Math.sinh(u),
            height: Math.log((weighted(side * u) / last) * (Math.cosh(LIMIT) / Math.cosh(u))),
        };
    });
    if (!end || !second || !third || !check) return null;
    const [s1, s2] = [end.s - second.s, second.s - third.s];
    const [l1, l2] = [Math.log(end.s / second.s), Math.log(second.s / third.s)];
    const [h1, h2] = [end.height - second.height, second.height - third.height];
    const b = (h1 * l2 - h2 * l1) / (s1 * l2 - s2 * l1);
    const c = (s1 * h2 - s2 * h1) / (s1 * l2 - s2 * l1);
    const heightAt = (s: number): number => b * (s - end.s) + c * Math.log(s / end.s);
    const valueAt = (u: number): number =>
        last * (Math.cosh(u) / Math.cosh(LIMIT)) * Math.exp(heightAt(Math.sinh(u)));
    let reach = LIMIT;
    while (Math.abs(valueAt(reach)) > negligible && reach < MAX_REACH) reach += LAW_STEP;
    // Wechselt das Vorzeichen, sind die Höhen `NaN`.
    if (!(Math.abs(valueAt(reach)) <= negligible)) return null;
    const deviation = Math.abs(heightAt(check.s) - check.height);
    if (!Number.isFinite(deviation)) return null;
    // Was drei Stellen offenlassen, wächst mit der dritten Potenz des Abstands.
    const doubtAt = (u: number): number =>
        deviation * ((Math.sinh(u) - check.s) / (end.s - check.s)) ** 3;
    return { valueAt, doubtAt, reach };
}

/** So unwahrscheinlich ist es, dass zwei zufällige Werte bis auf diesen Anteil übereinstimmen. */
const COINCIDENCE = 1e-6;

/**
 * Fehler einer Summe, die bis zur letzten Stufe nicht genau wurde. Bei einer Schwingung treffen die
 * Stützstellen erst zufällige Phasen; dann streut der Wert, und auch die letzte Änderung ist Zufall.
 * Liegen sie dicht genug, fällt die Änderung auf einmal so tief, wie es der Zufall nicht könnte; was
 * danach noch schwankt, sind die Rundungsfehler des Integranden. Oder der Wert nähert sich stetig; dann
 * genügt die letzte Änderung.
 */
function scatterOf(changes: readonly number[]): number {
    const dense = changes.findIndex(
        (change, level) => change < COINCIDENCE * Math.max(...changes.slice(0, level)),
    );
    const isDense = dense >= 0;
    if (isDense && dense < changes.length - 1) return 3 * Math.max(...changes.slice(dense + 1));
    const recent = changes.slice(-4);
    const isConverging = recent.every(
        (change, index) => index === 0 || change < 0.1 * (recent[index - 1] ?? 0),
    );
    return isDense || isConverging ? (recent.at(-1) ?? 0) : 3 * Math.max(...recent);
}

/** Trapezsumme über u mit halbierter Schrittweite je Stufe */
function refine(weighted: RealFunction): Estimate {
    const samples: Sample[] = [];
    let size = 0;
    const sample = (u: number): number => {
        const value = weighted(u);
        samples.push({ at: u, size: Math.abs(value) });
        if (!Number.isFinite(value)) return 0;
        size += Math.abs(value);
        return value;
    };
    let [right, left, doubt] = [NO_TAIL, NO_TAIL, 0];
    const extend = (u: number): number => {
        const [{ valueAt, doubtAt, reach }, distance] = [u > 0 ? right : left, Math.abs(u)];
        if (distance > reach) return 0;
        const value = valueAt(distance);
        size += Math.abs(value);
        doubt += Math.abs(value) * doubtAt(distance);
        return value;
    };
    let step = 1;
    let sum = sample(0);
    const add = (first: number, last: number): void => {
        for (let u = first; u <= last; u += step) {
            const at = u <= LIMIT ? sample : extend;
            sum += at(u) + at(-u);
        }
    };
    add(step, LIMIT);
    const tails = [1, -1].map((side) => tailOf(weighted, side, TOLERANCE * size));
    [right, left] = [tails[0] ?? NO_TAIL, tails[1] ?? NO_TAIL];
    const reach = Math.max(right.reach, left.reach);
    add(Math.ceil(LIMIT), reach);
    let value = sum * step;
    const changes: number[] = [];
    let isAccurate = false;
    while (!isAccurate && changes.length < MAX_LEVEL) {
        add(step / 2, reach);
        step /= 2;
        const next = sum * step;
        const change = Math.abs(next - value);
        changes.push(change);
        value = next;
        // Lauter Nullen sagen nichts: Vielleicht liegen nur alle Stützstellen neben einer Spitze.
        isAccurate = changes.length > 3 && size > 0 && change <= TOLERANCE * Math.abs(value);
    }
    const error = isAccurate ? (changes.at(-1) ?? 0) : scatterOf(changes);
    size *= step;
    const isComplete = samples.every((known) => Number.isFinite(known.size));
    const missing = isComplete ? 0 : missingSize(samples) * step;
    const cut = tails.includes(null) ? Infinity : doubt * step;
    // Heben sich große Beiträge auf, bestimmen ihre Rundungsfehler den Rest.
    return { value, error: Math.max(error, 4 * Number.EPSILON * size) + missing + cut, size };
}

/** Größte Abweichung im Anstieg, die ein Logarithmus erklären kann */
const MAX_RATIO = 3;

/**
 * Fehler durch Auslöschung nahe der Singularität. Folgt g dort dem Potenzgesetz, das weiter außen
 * gilt, wurde bis zuletzt genau gerechnet. Andernfalls fehlt der Beitrag der letzten Stellen.
 */
function cancellationError(g: RealFunction, scale: number): number {
    const steepness = (t: number): number => Math.abs(g(t * 1e-3) / g(t));
    const [near, far] = [steepness(1e-20 * scale), steepness(1e-4 * scale)];
    const isAccurate = near < MAX_RATIO * far && far < MAX_RATIO * near;
    if (isAccurate) return 0;
    const first = 1e-15 * scale;
    let edge = first;
    // Bei (1 − cos t)/t² hebt sich nahe null alles auf; dann fehlt, was vor dem ersten Wert läge.
    while (g(edge) === 0 && edge < 1e-4 * scale) edge *= 2;
    const value = g(edge);
    return Number.isNaN(value) ? 0 : (edge > first ? 2 : 8) * Math.abs(value) * edge;
}

/** Stützstellen, an denen die Steigung geschätzt wird */
const SLOPE_POINTS = 32;

/**
 * Fehler durch gerundete Stützstellen: Weit weg von null, etwa bei x = 7000, ist jede um bis zu
 * 5·10⁻¹³ verschoben, und das wirkt wie die Steigung des Integranden.
 */
function shiftError(g: RealFunction, length: number, position: number): number {
    if (Math.abs(position) <= length) return 0;
    const step = 1e-6 * length;
    let change = 0;
    for (let index = 0; index < SLOPE_POINTS; index += 1) {
        const t = ((index + 0.5) * length) / SLOPE_POINTS;
        const difference = Math.abs(g(t + step) - g(t));
        if (Number.isFinite(difference)) change += difference;
    }
    const slope = change / SLOPE_POINTS / step;
    return Number.EPSILON * Math.abs(position) * slope * length;
}

/** ∫₀ᴸ g(t) dt; g darf bei 0 eine integrierbare Singularität haben, `position` ist ihre Lage. */
export function integrateFromZero(g: RealFunction, length: number, position: number): Estimate {
    const { value, error, size } = refine((u) => {
        const x = Math.PI * Math.sinh(u);
        // Beide Abstände zu den Rändern bleiben auch dann genau, wenn sie winzig sind.
        const near = 1 / (1 + Math.exp(-x));
        const far = 1 / (1 + Math.exp(x));
        return g(length * near) * length * Math.PI * Math.cosh(u) * near * far;
    });
    const lost =
        cancellationError(g, Math.max(Math.abs(position), length)) +
        shiftError(g, length, position);
    return { value, error: error + lost, size };
}

/** ∫₀^∞ g(t) dt */
export function integrateToInfinity(g: RealFunction): Estimate {
    return refine((u) => {
        const t = Math.exp((Math.PI / 2) * Math.sinh(u));
        return g(t) * t * (Math.PI / 2) * Math.cosh(u);
    });
}

export function total<K extends string>(parts: readonly Record<K, number>[], key: K): number {
    let sum = 0;
    for (const part of parts) sum += part[key];
    return sum;
}

export const addEstimates = (parts: readonly Estimate[]): Estimate => ({
    value: total(parts, 'value'),
    error: total(parts, 'error'),
    size: total(parts, 'size'),
});

// --- Adaptive Quadratur --------------------------------------------------------------------------

/** Positive Knoten der Gauß-Kronrod-Regel mit 7 und 15 Stützstellen */
const NODES = [
    0, 0.2077849550078985, 0.4058451513773972, 0.5860872354676911, 0.7415311855993945,
    0.8648644233597691, 0.9491079123427585, 0.9914553711208126,
] as const;
const KRONROD_WEIGHTS = [
    0.2094821410847278, 0.2044329400752989, 0.1903505780647854, 0.1690047266392679,
    0.1406532597155259, 0.1047900103222502, 0.0630920926299786, 0.022935322010529224,
] as const;
/** Gewichte der gröberen Regel; sie benutzt nur jeden zweiten Knoten. */
const GAUSS_WEIGHTS = [
    0.4179591836734694, 0, 0.3818300505051189, 0, 0.2797053914892767, 0, 0.1294849661688697, 0,
] as const;
const ADAPTIVE_TOLERANCE = 2e-14;
/** Rundungsfehler einer Summe von 15 Funktionswerten, relativ zu ihren Beträgen */
const ROUNDING = 25 * Number.EPSILON;

interface Section extends Estimate {
    readonly from: number;
    readonly to: number;
    /** Rundungsfehler, unter den auch die feinste Einteilung nicht kommt */
    readonly noise: number;
    /** Abweichung vom Wert des größeren Abschnitts, solange die Bestätigung aussteht */
    readonly doubt: number;
    /** Ob auch die Hälften den Wert bestätigt haben */
    readonly isSettled: boolean;
    /** Unterschied der beiden Regeln, unbearbeitet */
    readonly difference: number;
    /** Ob schon das Halbieren des größeren Abschnitts nichts gebracht hat */
    readonly isStuck: boolean;
}

/** Fehlerformel von QUADPACK: Bei glatten Funktionen ist die feinere Regel viel genauer. */
export function integrateSection(f: RealFunction, from: number, to: number): Section {
    const middle = 0.5 * (from + to);
    const half = 0.5 * (to - from);
    const values: number[] = [];
    let [fine, coarse, size] = [0, 0, 0];
    for (let index = 0; index < NODES.length; index += 1) {
        const distance = half * (NODES[index] ?? 0);
        const right = f(middle + distance);
        const left = index === 0 ? 0 : f(middle - distance);
        const weight = KRONROD_WEIGHTS[index] ?? 0;
        fine += weight * (left + right);
        coarse += (GAUSS_WEIGHTS[index] ?? 0) * (left + right);
        size += weight * (Math.abs(left) + Math.abs(right));
        values.push(left, right);
    }
    if (!Number.isFinite(size)) {
        const nothing = { value: 0, size: 0, noise: 0, doubt: 0, difference: 0, isStuck: false };
        return { from, to, ...nothing, error: Infinity, isSettled: true };
    }
    const mean = 0.5 * fine;
    let spread = 0;
    for (let index = 1; index < values.length; index += 1) {
        const weight = KRONROD_WEIGHTS[index >> 1] ?? 0;
        spread += weight * Math.abs((values[index] ?? 0) - mean);
    }
    const difference = Math.abs(fine - coarse);
    const scaled = spread === 0 ? 0 : spread * Math.min(1, ((200 * difference) / spread) ** 1.5);
    // Weit weg von null sind auch die Stützstellen gerundet; das wirkt wie die Steigung von f.
    const noise = ROUNDING * size * half + Number.EPSILON * Math.abs(middle) * spread;
    return {
        from,
        to,
        value: fine * half,
        size: size * half,
        noise,
        error: Math.max(scaled * half, noise),
        doubt: 0,
        difference: difference * half,
        isSettled: false,
        isStuck: false,
    };
}

/** Stellen eines Abschnitts, an denen das Rauschen gemessen wird, und Abstand der Werte dort */
const NOISE_PLACES = [0.13, 0.37, 0.62, 0.86] as const;
const NOISE_STEP = 2 ** -12;
/** Siebte Differenz: Ein glatter Verlauf hebt sich darin auf, zufällige Fehler nicht. */
const SEVENTH = [1, -7, 21, -35, 35, -21, 7, -1] as const;

/**
 * Ob ein Unterschied der beiden Regeln allein vom Rauschen des Integranden stammen kann. Gemessen
 * wird es an dicht benachbarten Werten; eine steile Stufe stört höchstens an einer der Stellen.
 */
function isNoisy(f: RealFunction, { from, to }: Section, difference: number): boolean {
    const length = to - from;
    const step = Math.max(NOISE_STEP * length, 16 * Number.EPSILON * Math.max(-from, to));
    const [, typical = 0] = NOISE_PLACES.map((share) => {
        const start = from + share * length;
        return Math.abs(
            SEVENTH.reduce((sum, weight, index) => sum + weight * f(start + index * step), 0),
        );
    }).toSorted((a, b) => a - b);
    return (typical / Math.hypot(...SEVENTH)) * length >= 0.1 * difference;
}

/**
 * Halbiert einen Abschnitt. An einem Knick stimmen die beiden Regeln manchmal zufällig überein;
 * deshalb gilt ein genauer Abschnitt erst, wenn auch die Summe seiner Hälften zu ihm passt.
 */
function halve(
    f: RealFunction,
    section: Section,
    { allowed, negligible }: { allowed: number; negligible: number },
): readonly Section[] {
    const { from, to, value, size, noise, error, difference } = section;
    const middle = 0.5 * (from + to);
    const halves = [integrateSection(f, from, middle), integrateSection(f, middle, to)];
    const doubt = 0.5 * Math.abs(total(halves, 'value') - value);
    const isNarrow = to - from <= 1e-13 * Math.abs(middle);
    // Rauschen durch Auslöschung im Integranden wird durch Halbieren nicht kleiner. Wird der Fehler
    // dabei viel größer, war er nur zufällig klein, etwa bei einer Stufe genau in der Mitte. Steckt er
    // fast ganz in einer Hälfte, liegt dort eine Stufe am Rand; Rauschen trifft beide. Bei
    // tanh(2 − 3sin²⁰⁰x) hilft oft erst das zweite Halbieren. Eines genügt nur, wo der Fehler zwölf
    // Ziffern nicht stört oder das Rauschen nachweislich so groß ist.
    const remaining = total(halves, 'error');
    const isSpread = Math.max(...halves.map((half) => half.error)) <= 0.9 * remaining;
    const isStuck = remaining > 0.7 * error && isSpread;
    const isAccurate = error <= Math.max(allowed, negligible, 1.1 * noise);
    const isConfirmed = doubt <= Math.max(2 * error, negligible);
    const isTiny = Math.max(size, total(halves, 'size')) <= negligible;
    const worst = Math.max(error, remaining);
    // Das Messen kostet doppelt so viel wie der Abschnitt selbst und kommt deshalb zuletzt.
    const isNoise = (): boolean =>
        isStuck &&
        (worst <= 1e-12 * size ||
            (worst <= 1e-9 * size &&
                (section.isStuck ||
                    isNoisy(f, section, Math.max(difference, total(halves, 'difference'))))));
    const isSettled = isNarrow || isTiny || (isAccurate && isConfirmed) || isNoise();
    return halves.map((half) => ({
        ...half,
        doubt: isSettled ? 0 : doubt,
        isSettled: isSettled || half.isSettled,
        isStuck,
    }));
}

const openError = ({ isSettled, error, doubt }: Section): number => (isSettled ? 0 : error + doubt);

/** Ob ein Abschnitt an der Reihe ist: Reicht der Aufwand nicht für alle, zählen die ungenauesten. */
const isUrgent = (section: Section, limit: number): boolean =>
    !section.isSettled && openError(section) >= limit;

/**
 * ∫ f dx zwischen dem ersten und dem letzten Eintrag von `stops`; dazwischen liegen Knicke, soweit
 * sie bekannt sind. Verfeinert wird überall, wo es nötig ist, auch bei Tausenden von Schwingungen;
 * nur unterhalb von `negligible` darf ein Abschnitt ungenau bleiben.
 */
export function integrateAdaptively(
    f: RealFunction,
    stops: readonly number[],
    maxEvaluations: number,
    negligible = 0,
): Estimate {
    let sections: readonly Section[] = stops
        .slice(1)
        .map((stop, index) => integrateSection(f, stops[index] ?? stop, stop));
    let evaluations = 15 * sections.length;
    // Am Anfang ist jeder Abschnitt zu bestätigen, auch einer mit scheinbar kleinem Fehler.
    let limit = 0;
    for (;;) {
        const urgent = sections.filter((section) => isUrgent(section, limit)).length;
        evaluations += 30 * urgent;
        if (urgent === 0 || evaluations > maxEvaluations) {
            const { value, error, size } = addEstimates(sections);
            return {
                value,
                error: error + sections.reduce((sum, { doubt }) => sum + doubt, 0),
                size,
            };
        }
        const allowed = (ADAPTIVE_TOLERANCE * total(sections, 'size')) / sections.length;
        sections = sections.flatMap((section) =>
            isUrgent(section, limit) ? halve(f, section, { allowed, negligible }) : [section],
        );
        limit = 0.01 * sections.reduce((worst, section) => Math.max(worst, openError(section)), 0);
    }
}

/**
 * Ein Teilpunkt je Größenordnung, damit auch schmale Spitzen weit draußen auffallen. An einer runden
 * Zahl wie in 1 − tanh(x − 1000) endet eher eine Stufe, und gleich neben einem Teilpunkt bliebe sie
 * unbemerkt.
 */
const DECADES = [0, ...Array.from({ length: 12 }, (_, index) => 2.7 * 10 ** (index - 3))];

/** ∫₀^∞ g(t) dt für beschränkte Integranden, auch mit einer Spitze fernab von null */
export function integrateToInfinityAdaptively(g: RealFunction, maxEvaluations: number): Estimate {
    const last = DECADES.at(-1) ?? 1;
    // Jenseits davon gilt u = 1/t.
    const rest = integrateAdaptively((u) => g(1 / u) / u ** 2, [0, 1 / last], maxEvaluations);
    return addEstimates([integrateAdaptively(g, DECADES, maxEvaluations), rest]);
}
