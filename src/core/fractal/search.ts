import { toFixed } from './fixed.ts';
import { Gauge, MAX_HEIGHT } from './gauge.ts';
import { degreeOf, FRACTALS, isHolomorphic, type Complex, type FractalName } from './kinds.ts';
import { componentAt, magnitude, type Component } from './nucleus.ts';
import { frameSpan } from './point.ts';
import {
    bitsFor,
    computeOrbit,
    watchSeparation,
    type FixedPoint,
    type Orbit,
} from './reference.ts';
import { MIN_SPAN, pixelSize, type Region, type Size } from './region.ts';

/** So viele Felder hat das Bild entlang seiner kürzeren Seite. In jedem wird eine Bahn verfolgt. */
const FIELDS = 24;
/** Ab dieser Streckung überdeckt das Bild eines Feldes alles; dann sagt die Bahn nichts mehr aus. */
const MAX_STRETCH = 8;
/** So oft wird ein Feld geviertelt, in dem seine Bahn ein Zentrum nur möglich erscheinen lässt. */
const MAX_DIVISIONS = 3;
/** Verdoppelt sich die Streckung in so viel mal so vielen Schritten nicht, endet die Bahn. */
const PATIENCE = 16;
/** Um so viel muss die Fahrt zum Fund mindestens vergrößern. */
const LEAST_ZOOM = 1.5;
/** Aus der Ferne geschätzte Größen stimmen auf diesen Faktor. */
const SIZE_TOLERANCE = 8;
/**
 * Komponenten der Periode n sind höchstens so groß, geteilt durch n². Am nächsten kommen dem die
 * Knospen des Hauptkörpers mit gemessen 2.3. Neben fast neutralen Bahnen ist die Schätzung oft um
 * viele Größenordnungen zu hoch; ungebremst verdrängte sie dort die echten Kandidaten.
 */
const LARGEST_SIZE = 2.5;
/**
 * Näher beieinander, gemessen an der kleineren von beiden, sind zwei Funde derselbe. Verschiedene
 * Komponenten überschneiden sich nicht, eine kleine liegt aber oft dicht neben einer großen.
 */
const SAME_CENTER = 0.1;
/**
 * Bahnschritte, die das Verfolgen aller Felder zusammen kosten darf. An Siegel-Scheiben und
 * parabolischen Punkten entscheidet sich nichts, dort liefe sonst jede Bahn bis zur Grenze.
 */
const MAX_TRACED = 40_000_000;
/** Bahnschritte, die das Nachrechnen der Schätzungen insgesamt kosten darf */
const MAX_REFINED = 20_000_000;
/** Ebenso für das Bestätigen mit voller Tiefe; jeder Schritt kostet dort ein Vielfaches. */
const MAX_CONFIRMED = 100_000;
const MAX_NEWTON_STEPS = 12;
/**
 * Rundungsfehler des Newton-Verfahrens in Einheiten von `reach`: Ein Zentrum liegt bis zu 30 davon
 * neben der Bildmitte, und jeder Bahnschritt verliert noch einmal höchstens so viel wie die letzte
 * Stelle dieses Abstands. Genauer wird die Lage erst mit voller Tiefe.
 */
const STEP_ERROR = 2 ** -50;
const SPARE_STEPS = 256;

const ORIGIN: FixedPoint = { re: 0n, im: 0n };

/** Vermutetes Zentrum, als Abweichung von der Bildmitte */
interface Guess {
    readonly period: number;
    readonly x: number;
    readonly y: number;
    readonly size: number;
    readonly isPrimitive: boolean;
    /** Abstand von der Stelle, von der aus es geschätzt wurde */
    readonly distance: number;
}

/** Suchgebiet mit allem, was für jede Bahn darin gleich ist */
interface Field {
    readonly degree: number;
    /** Bahn von 0 für die Bildmitte */
    readonly orbit: Orbit;
    readonly limit: number;
    /** Halbe Breite und Höhe des Bildes */
    readonly halfWidth: number;
    readonly halfHeight: number;
    /** Abstand, in dem ein Zentrum noch zu einem Feld gehört */
    readonly reach: number;
    readonly largest: number;
}

/**
 * Sucht numerisch die größte verkleinerte Kopie der Menge im Bild. Nur wenn kein freies Minibrot
 * zu finden ist, zählt auch eine Knospe, die an einer größeren Komponente hängt.
 */
export function findComponent(
    fractal: FractalName,
    region: Region,
    size: Size,
    limit: number,
): Component | null {
    const { family } = FRACTALS[fractal];
    if (!isHolomorphic(family)) return null;
    const scale = pixelSize(region, size);
    const reach = (0.75 * region.span) / FIELDS;
    const bits = bitsFor(reach * 2 ** -40);
    const watch = watchSeparation(family, 'parameter', reach * 2 ** -10);
    const field: Field = {
        degree: degreeOf(family),
        orbit: computeOrbit(family, ORIGIN, region, limit, bits, watch),
        limit,
        halfWidth: (size.width / 2) * scale,
        halfHeight: (size.height / 2) * scale,
        reach,
        largest: region.span / (LEAST_ZOOM * frameSpan(fractal, 1)),
    };
    let bud: Component | null = null;
    let work = 0;
    for (const guess of findCenters(field)) {
        if (work > MAX_CONFIRMED) break;
        work += guess.period;
        const point = { re: region.re + toFixed(guess.x), im: region.im + toFixed(guess.y) };
        const component = componentAt(family, point, guess.period, reach, bits);
        if (component === null || frameSpan(fractal, magnitude(component)) < MIN_SPAN) continue;
        if (component.isPrimitive) return component;
        bud ??= component;
    }
    return bud;
}

/** Quadratischer Teil des Bildes; für alle Punkte darin steht die Bahn seiner Mitte. */
interface Patch {
    readonly x: number;
    readonly y: number;
    readonly pitch: number;
    /** Abstand von der Mitte, in dem ein Zentrum noch dazugehört */
    readonly reach: number;
    /** Längere Perioden sind hier nicht mehr gefragt. */
    readonly longest: number;
}

/** Bis zu dieser Periode kann im Feld ein Zentrum liegen, das seine Bahn nicht belegt. */
interface Doubt {
    readonly period: number;
    /** Grob geschätzte Größe der Komponente */
    readonly size: number;
}

interface DoubtfulPatch {
    readonly patch: Patch;
    readonly doubts: readonly Doubt[];
}

/** Nachgerechnete Zentren und was dafür schon getan ist */
interface Findings {
    readonly centers: Guess[];
    /** Größe des größten freien Minibrots, 0 ohne eines */
    best: number;
    steps: number;
}

function createPatches({ halfWidth, halfHeight, reach, limit }: Field): Patch[] {
    const pitch = (2 * Math.min(halfWidth, halfHeight)) / FIELDS;
    const columns = Math.round((2 * halfWidth) / pitch);
    const rows = Math.round((2 * halfHeight) / pitch);
    return Array.from({ length: columns * rows }, (_, index) => ({
        x: ((index % columns) + 0.5) * pitch - halfWidth,
        y: (Math.floor(index / columns) + 0.5) * pitch - halfHeight,
        pitch,
        reach,
        longest: limit,
    }));
}

function quarter({ x, y, pitch, reach }: Patch, longest: number): Patch[] {
    const shift = pitch / 4;
    const part = { pitch: pitch / 2, reach: reach / 2, longest };
    return [-shift, shift].flatMap((down) =>
        [-shift, shift].map((right) => ({ x: x + right, y: y + down, ...part })),
    );
}

/**
 * Findet Zentren im Bild. Wo Zweifel bleiben, wird genauer hingesehen, aber nur, solange dort noch
 * etwas Größeres liegen kann als der beste Fund.
 */
function findCenters(field: Field): Guess[] {
    const findings: Findings = { centers: [], best: 0, steps: 0 };
    let budget = MAX_TRACED;
    let patches = createPatches(field);
    for (let divisions = 0; patches.length > 0; divisions += 1) {
        const { guesses, doubtful, steps } = survey(field, patches, budget);
        budget -= steps;
        refineAll(field, guesses, findings);
        // Weitere Schätzungen rechnete danach niemand mehr nach.
        if (divisions === MAX_DIVISIONS || findings.steps > MAX_REFINED) break;
        const { best } = findings;
        patches = doubtful.flatMap(({ patch, doubts }) => {
            const last = doubts.findLast(({ size }) => SIZE_TOLERANCE * size > best);
            if (last === undefined) return [];
            // Solange noch nichts gefunden ist, zählt jede Periode.
            return quarter(patch, best === 0 ? field.limit : last.period);
        });
    }
    return findings.centers.sort(
        (a, b) => Number(b.isPrimitive) - Number(a.isPrimitive) || b.size - a.size,
    );
}

/**
 * Kommt eine Bahn nach n Schritten so nah an 0, dass der nächste Newton-Schritt im Feld bleibt,
 * liegt dort ein Zentrum der Periode n. Von jedem bleibt die Schätzung aus nächster Nähe.
 */
function survey(
    field: Field,
    patches: readonly Patch[],
    limit: number,
): {
    readonly guesses: readonly Guess[];
    readonly doubtful: readonly DoubtfulPatch[];
    readonly steps: number;
} {
    const { reach, largest } = field;
    const guesses = new Map<string, Guess>();
    const doubtful: DoubtfulPatch[] = [];
    let budget = limit;
    for (const [index, patch] of patches.entries()) {
        // Was ein Feld von seinem Anteil übrig lässt, kommt den folgenden zugute.
        const share = Math.floor(budget / (patches.length - index));
        const { own, doubts, steps } = follow(field, patch, share);
        budget -= steps;
        if (doubts.length > 0) doubtful.push({ patch, doubts });
        for (const guess of own) {
            const { period, x, y, size, distance } = guess;
            const key = `${period}:${Math.round(x / reach)}:${Math.round(y / reach)}`;
            const known = guesses.get(key)?.distance ?? Infinity;
            if (size <= SIZE_TOLERANCE * largest && distance < known) guesses.set(key, guess);
        }
    }
    const sorted = [...guesses.values()].sort((a, b) => b.size - a.size);
    return { guesses: sorted, doubtful, steps: limit - budget };
}

/** Verfolgt die Bahn der Mitte eines Feldes und schätzt daraus Zentren in dem Feld. */
function follow(
    { orbit, degree, largest }: Field,
    patch: Patch,
    share: number,
): { readonly own: readonly Guess[]; readonly doubts: readonly Doubt[]; readonly steps: number } {
    const { reach, longest } = patch;
    const gauge = new Gauge(orbit, degree, reach, patch.x, patch.y);
    const farthest = Math.min(longest, share);
    const returns: Return[] = [];
    const own: Guess[] = [];
    const doubts: Doubt[] = [];
    let lowest = Infinity;
    let mark = 0;
    let end = 0;
    do {
        const { step: period, x, y, slopeX, slopeY } = gauge;
        const stretch = Math.hypot(slopeX, slopeY);
        const height = Math.hypot(x, y);
        // So weit ändert sich z im Feld, bis zur zweiten Ordnung: Eine Nullstelle ist möglich.
        const isPossible = height <= stretch + gauge.curvature / 2;
        // Noch Größeres als `largest` füllt das Bild schon jetzt aus.
        const doubt = (last: number): void => {
            const size = estimateSize(gauge);
            if (size <= SIZE_TOLERANCE * largest) doubts.push({ period: last, size });
        };
        if (stretch > MAX_STRETCH || height > MAX_HEIGHT) {
            // Hier endet die Aussage der Bahn, in kleineren Feldern reicht sie weiter.
            if (isPossible) doubt(longest);
            break;
        }
        // Nach dem Satz von Kantorowitsch läuft das Newton-Verfahren dann sicher dorthin.
        if (height <= stretch && height * gauge.curvature <= stretch ** 2 / 2) {
            const guess = guessFrom(gauge, patch, returns, degree);
            // Vielfache der Periode kehren am selben Zentrum zurück.
            const isKnown = own.some(
                (one) =>
                    period % one.period === 0 &&
                    Math.hypot(one.x - guess.x, one.y - guess.y) < one.distance / 2,
            );
            if (!isKnown) own.push(guess);
        } else if (isPossible && period > 1) doubt(period);
        if (height === 0) break;
        if (height < lowest) {
            lowest = height;
            returns.push({ x, y, height, re: slopeX, im: slopeY });
        }
        if (stretch > 2 * mark) {
            mark = stretch;
            // Im Inneren der Menge bleibt die Streckung beschränkt, dort kommt nichts Neues mehr.
            end = Math.min(farthest, PATIENCE * (period + 16));
        }
    } while (
        gauge.step < end &&
        gauge.advance(end, { below: lowest, above: Math.min(MAX_STRETCH, 2 * mark) })
    );
    return { own, doubts, steps: gauge.step };
}

/** Bahnpunkt, der 0 näher kam als alle vorigen, mit seiner Ableitung nach c */
interface Return extends Complex {
    readonly x: number;
    readonly y: number;
    readonly height: number;
}

/** Größe der Komponente, zu der die Bahn hier zurückkehrt; `correction` steht bei `correctionAt`. */
const estimateSize = (gauge: Gauge, correction = 1): number =>
    Math.min(magnitude(gauge) * correction, LARGEST_SIZE / gauge.step ** 2);

/** Schätzung mit einem Newton-Schritt von der Mitte des Feldes aus */
function guessFrom(
    gauge: Gauge,
    { x, y, reach }: Patch,
    returns: readonly Return[],
    degree: number,
): Guess {
    const [moveX, moveY] = newtonStep(gauge, reach);
    const correction = correctionAt(returns, moveX / reach, moveY / reach, degree);
    return {
        period: gauge.step,
        x: x - moveX,
        y: y - moveY,
        size: estimateSize(gauge, correction),
        isPrimitive: false,
        distance: Math.hypot(moveX, moveY),
    };
}

/**
 * Die Größe hängt an allen Bahnpunkten des Zentrums, bekannt sind aber die der Stelle daneben. Bei
 * Punkten nahe 0 macht das viel aus; sie werden deshalb zum Zentrum hin verschoben.
 */
function correctionAt(
    returns: readonly Return[],
    moveX: number,
    moveY: number,
    degree: number,
): number {
    let ratio = 1;
    for (const { x, y, height, re, im } of returns) {
        const shifted = Math.hypot(x - re * moveX + im * moveY, y - re * moveY - im * moveX);
        ratio *= height / shifted;
    }
    return ratio ** degree;
}

/** z/z′ dort, wo das Messgerät steht; `unit` ist seine Einheit für z′. */
function newtonStep(
    { x, y, slopeX: dx, slopeY: dy }: Gauge,
    unit: number,
): readonly [number, number] {
    const size = (dx * dx + dy * dy) / unit;
    return [(x * dx + y * dy) / size, (y * dx - x * dy) / size];
}

/** Rechnet Schätzungen nach, die größten zuerst, bis nichts Größeres mehr zu erwarten ist. */
function refineAll(field: Field, guesses: readonly Guess[], findings: Findings): void {
    const { halfWidth, halfHeight, largest } = field;
    const { centers } = findings;
    for (const guess of guesses) {
        if (findings.best > SIZE_TOLERANCE * guess.size || findings.steps > MAX_REFINED) return;
        const { refined, steps } = refine(field, guess);
        findings.steps += steps;
        if (refined === null || refined.size > largest) continue;
        if (Math.abs(refined.x) > halfWidth || Math.abs(refined.y) > halfHeight) continue;
        if (centers.some((known) => isSameCenter(known, refined))) continue;
        centers.push(refined);
        if (refined.isPrimitive) findings.best = Math.max(findings.best, refined.size);
    }
}

const isSameCenter = (a: Guess, b: Guess): boolean =>
    Math.hypot(a.x - b.x, a.y - b.y) < SAME_CENTER * Math.min(a.size, b.size);

/** Newton-Verfahren mit Gleitkommazahlen, gerechnet als Abweichung von der Bildmitte */
function refine(
    { orbit, degree, reach }: Field,
    guess: Guess,
): { readonly refined: Guess | null; readonly steps: number } {
    const { period } = guess;
    const tolerance = (period + SPARE_STEPS) * STEP_ERROR * reach;
    let { x: cx, y: cy } = guess;
    let steps = 0;
    for (let attempt = 0; attempt < MAX_NEWTON_STEPS; attempt += 1) {
        const gauge = new Gauge(orbit, degree, reach, cx, cy);
        const isReached = gauge.goTo(period);
        steps += gauge.step;
        if (!isReached) break;
        const [moveX, moveY] = newtonStep(gauge, reach);
        if (Math.hypot(moveX, moveY) < tolerance) {
            const size = magnitude(gauge);
            const { isPrimitive } = gauge;
            return { refined: { ...guess, x: cx, y: cy, size, isPrimitive }, steps };
        }
        [cx, cy] = [cx - moveX, cy - moveY];
        if (!(Math.hypot(cx - guess.x, cy - guess.y) < 2 * reach)) break;
    }
    return { refined: null, steps };
}
