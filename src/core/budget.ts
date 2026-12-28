/**
 * Begrenzt aufwendige Rechnungen durch gezählte Schritte statt durch die Uhr. So bricht dieselbe
 * Rechnung auf jedem Gerät an derselben Stelle ab und liefert überall dasselbe Ergebnis. Ein
 * Schritt entspricht grob einer Mikrosekunde.
 */

/** Das Budget des laufenden `withBudget` ist aufgebraucht. */
export class BudgetExceeded extends Error {}

/** Ohne Budget ist der Vorrat unendlich. */
let remaining = Infinity;

/** Alle Schritte, auch die ohne Budget */
let total = 0;
/** Größere Posten sprengen jedes Budget; so bleibt die Summe eine genaue ganze Zahl. */
const MAX_COUNTED = 2 ** 32;
/** Eine Zahl von Schritten oder der Abruf eines anderen Werts, den ein Budget nur einmal zählt */
type Entry = number | (() => void);
/** Posten der Rechnung, die ein `SharedMemo` gerade aufzeichnet */
let recorded: Entry[] | null = null;

/** Gültigkeitsbereich der Zwischenspeicher; jedes äußerste Budget beginnt einen neuen. */
const UNLIMITED = {};
let scope: object = UNLIMITED;

/** Zählt Rechenschritte des laufenden Budgets; wirft `BudgetExceeded`. Ohne Budget wirkungslos. */
export function spend(steps = 1): void {
    recorded?.push(steps);
    total += Math.min(steps, MAX_COUNTED);
    remaining -= steps;
    if (remaining < 0) throw new BudgetExceeded('Rechnung zu umfangreich');
}

/** Bisher gezählte Schritte; der Unterschied zweier Abfragen ist der Aufwand dazwischen. */
export const spentSteps = (): number => total;

/** Höchstens `steps`, aber nicht mehr als ein Anteil dessen, was das laufende Budget noch hergibt */
export const affordable = (steps: number, share: number): number =>
    Math.min(steps, Math.max(0, remaining * share));

/** Führt `compute` mit höchstens `steps` Schritten aus; danach gilt `fallback`. Verschachtelbar. */
export function withBudget<T>(steps: number, compute: () => T, fallback: () => T): T {
    const [outer, outerScope] = [remaining, scope];
    const granted = Math.min(steps, outer);
    remaining = granted;
    if (outer === Infinity) scope = {};
    try {
        return compute();
    } catch (error) {
        // Reichte schon der Rest des äußeren Budgets nicht, muss die äußere Rechnung abbrechen.
        if (!(error instanceof BudgetExceeded) || granted < steps) throw error;
    } finally {
        // Ohne äußeres Budget bleibt der Vorrat unendlich; ∞ − ∞ ergäbe keine Zahl mehr.
        remaining = outer === Infinity ? outer : outer - (granted - Math.max(0, remaining));
        scope = outerScope;
    }
    return fallback();
}

/**
 * Zwischenspeicher, der in jedem Budget leer beginnt. Sonst hinge es von früheren Rechnungen ab,
 * ob das Budget reicht.
 */
export class Memo<T> {
    readonly #limit: number;
    readonly #scopes = new WeakMap<object, Map<string, T>>();

    constructor(limit: number) {
        this.#limit = limit;
    }

    get(key: string): T | undefined {
        return this.#scopes.get(scope)?.get(key);
    }

    set(key: string, value: T): void {
        let entries = this.#scopes.get(scope);
        if (entries === undefined) {
            entries = new Map();
            this.#scopes.set(scope, entries);
        }
        if (entries.size >= this.#limit) entries.clear();
        entries.set(key, value);
    }
}

interface Recording<T> {
    readonly value: T;
    readonly entries: readonly Entry[];
}

function record<T>(compute: () => T): Recording<T> {
    const outer = recorded;
    const entries: Entry[] = [];
    recorded = entries;
    try {
        return { value: compute(), entries };
    } catch (error) {
        // Fängt die äußere Rechnung den Abbruch ab, hat sie trotzdem so weit gezählt.
        for (const entry of entries) outer?.push(entry);
        throw error;
    } finally {
        recorded = outer;
    }
}

function replay(entries: readonly Entry[]): void {
    for (const entry of entries) {
        if (typeof entry === 'number') spend(entry);
        else entry();
    }
}

/**
 * Zwischenspeicher, der über alle Budgets hinweg Zeit spart. Beim ersten Abruf zählt trotzdem jedes
 * Budget die Schritte der Rechnung, als liefe sie von vorn; so endet es immer an derselben Stelle.
 * Was die Rechnung dabei selbst abruft, zählt eigens: Ob das Budget es schon kennt, kann beim
 * nächsten Mal anders sein.
 */
export class SharedMemo<T> {
    readonly #limit: number;
    readonly #recordings = new Map<string, Recording<T>>();
    readonly #counted: Memo<Recording<T>>;

    constructor(limit: number) {
        this.#limit = limit;
        this.#counted = new Memo(limit);
    }

    recall(key: string, compute: () => T): T {
        const known = this.#recordings.get(key);
        const recording =
            this.#counted.get(key) ??
            (known === undefined ? this.#compute(key, compute) : this.#repeat(key, known));
        this.#note(key, recording);
        return recording.value;
    }

    #compute(key: string, compute: () => T): Recording<T> {
        const recording = record(compute);
        if (this.#recordings.size >= this.#limit) this.#recordings.clear();
        this.#recordings.set(key, recording);
        this.#counted.set(key, recording);
        return recording;
    }

    /** Zählt im laufenden Budget, was die Rechnung beim ersten Mal gekostet hat. */
    #repeat(key: string, recording: Recording<T>): Recording<T> {
        // Aufgezeichnet wird auch das, für den Fall, dass das Budget unterwegs zu Ende geht.
        record(() => {
            replay(recording.entries);
        });
        this.#counted.set(key, recording);
        return recording;
    }

    /** Hält den Abruf in der Rechnung fest, zu der er gehört. */
    #note(key: string, recording: Recording<T>): void {
        recorded?.push(() => {
            if (this.#counted.get(key) === undefined) this.#repeat(key, recording);
            this.#note(key, recording);
        });
    }
}
