import { kernel } from './elimination.ts';
import {
    besideOne,
    boundOf,
    MEASURED,
    OUTWARD,
    powerOfTwoNear,
    rescale,
    ROUNDED,
    toRationals,
    type Matrix,
    type Rounded,
} from './field.ts';
import { characteristicPolynomial } from './integer.ts';
import { add, columnsOf, entryAt, identity, scale } from './matrix.ts';
import {
    boundEigenvalues,
    boundInverse,
    boundSpectralRadius,
    encloseSolution,
    findClearance,
    findWeakest,
    shiftBy,
    type Clearance,
} from './regular.ts';
import type { Eigenvalue } from './spectral.ts';
import { findRoots } from '../exact/polynomial.ts';
import { toNumber, ZERO } from '../exact/rational.ts';

type Point = readonly [re: number, im: number];

/** Eigenwerte der gespeicherten Zahlen, die in einem gemeinsamen Kreis liegen */
interface Cluster {
    readonly center: Point;
    readonly members: readonly Point[];
}

/**
 * Kreis, in dem für jede Matrix innerhalb der Fehlerschranken genau so viele Eigenwerte liegen, wie
 * die Gruppe hat. Nur ein einzelner reeller ist damit bewiesen reell und einfach.
 */
interface Disc extends Cluster {
    readonly radius: number;
}

const distance = ([a, b]: Point, [c, d]: Point): number => Math.hypot(a - c, b - d);

function toCluster(members: readonly Point[]): Cluster {
    const mean = (part: 0 | 1): number =>
        members.reduce((sum, member) => sum + member[part] / members.length, 0);
    // Mit allen Konjugierten liegt die Mitte genau auf der reellen Achse; die Summe rundet nur.
    const isSymmetric = members.every(([re, im]) =>
        members.some(([x, y]) => x === re && y === -im),
    );
    return { center: [mean(0), isSymmetric ? 0 : mean(1)], members };
}

// --- Kreise ohne Eigenwert -----------------------------------------------------------------------

/** Vom Mittelpunkt aus nach rechts, links, oben und unten */
const DIRECTIONS = [0, Math.PI, Math.PI / 2, -Math.PI / 2] as const;

/** Bei reeller Mitte sieht der untere Halbkreis aus wie der obere. */
const isMirrored = ([, im]: Point): boolean => im === 0;

const pointAt = (radius: number, angle: number): Point => [
    radius * Math.cos(angle),
    radius * Math.sin(angle),
];

/** Beweis für eine Stelle auf dem Kreis und möglichst auch für ihre Umgebung */
const clearanceAt = (
    matrix: Matrix<Rounded>,
    center: Point,
    radius: number,
    angle: number,
    wanted: number,
): Clearance =>
    findClearance(
        shiftBy(matrix, center, pointAt(radius, angle), 8 * Number.EPSILON * radius),
        wanted,
    );

/**
 * Beweis für den ganzen Kreis auf einmal: |(A − z)⁻¹|·Δ hat für die gespeicherte Matrix A und die
 * Fehler Δ überall einen Spektralradius unter 1. Einzelne Stellen genügen dafür, denn zwischen ihnen
 * ist die Inverse bekannt: Mal χ(z), dem Produkt der Abstände zu den Eigenwerten, sind ihre Einträge
 * Polynome in z vom Grad unter n. Deren Betrag ist auf dem ganzen Kreis höchstens 1/cos((n − 1)π/2N)
 * mal so groß wie der größte an N gleichmäßig verteilten Stellen (Ehlich und Zeller 1964).
 */
function isFreeAsWhole(
    matrix: Matrix<Rounded>,
    roots: readonly Point[],
    center: Point,
    radius: number,
): boolean {
    const size = matrix.length;
    const stored = matrix.map((row) => row.map(({ value }) => ({ value, error: 0 })));
    const count = Math.max(16, 2 * size);
    const half = Math.PI / count;
    const chord = 2 * radius * Math.sin(half / 2);
    const largest = new Float64Array(size * size);
    // Kleinster Betrag von χ auf dem Kreis; jeder Abstand wird an seinem größten gemessen.
    let least = Infinity;
    for (let index = 0; index < (isMirrored(center) ? count / 2 + 1 : count); index += 1) {
        const [x, y] = pointAt(radius, 2 * half * index);
        const inverse = boundInverse(shiftBy(stored, center, [x, y], 4 * Number.EPSILON * radius));
        if (inverse === null) return false;
        let here = 1;
        let nearby = 1;
        for (const root of roots) {
            const offset = distance(root, center);
            const away = Math.hypot(center[0] - root[0] + x, center[1] - root[1] + y);
            const rounding = 4 * Number.EPSILON * (Math.hypot(...center) + offset);
            const closest = Math.max(away - chord, Math.abs(offset - radius)) - rounding;
            here *= (away + rounding) / (offset + radius);
            nearby *= Math.max(0, closest) / (offset + radius);
        }
        least = Math.min(least, nearby);
        for (let k = 0; k < largest.length; k += 1) {
            largest[k] = Math.max(largest[k] ?? 0, (inverse[k] ?? Infinity) * here);
        }
    }
    const factor = MEASURED / Math.cos(((size - 1) * half) / 2) / least;
    const product = Float64Array.from(largest, (_, index) => {
        const [row, column] = [Math.floor(index / size), index % size];
        return matrix.reduce(
            (sum, entries, k) =>
                sum + (largest[row * size + k] ?? 0) * (entries[column]?.error ?? 0) * factor,
            0,
        );
    });
    return boundSpectralRadius(product, size).bound < 1;
}

/** Mehr Bögen braucht nur ein Kreis, der zu knapp an einem möglichen Eigenwert vorbeiführt. */
const MAX_ARCS = 64;

/**
 * Beweis Bogen für Bogen: Jede geprüfte Stelle deckt ein Stück um sich herum ab, und was vom Bogen
 * übrig bleibt, wird für sich geprüft. Klar getrennte Eigenwerte trennt das schärfer. Wo sich mehrere
 * drängen, reichen die Stücke dagegen nicht weit.
 */
function isFreeInArcs(matrix: Matrix<Rounded>, center: Point, radius: number): boolean {
    const quarter = Math.PI / 2;
    const starts = isMirrored(center) ? [0, quarter] : [0, quarter, -quarter, -2 * quarter];
    const open = starts.map((from) => ({ from, to: from + quarter }));
    for (let count = 0; count < MAX_ARCS; count += 1) {
        const arc = open.pop();
        if (arc === undefined) return true;
        const { from, to } = arc;
        const angle = (from + to) / 2;
        const wanted = 2 * radius * Math.sin((to - from) / 4) * MEASURED;
        const { measure, reach } = clearanceAt(matrix, center, radius, angle, wanted);
        if (measure >= 1) return false;
        if (reach >= wanted) continue;
        const half = (2 * Math.asin(reach / (2 * radius))) / MEASURED;
        open.push({ from, to: angle - half }, { from: angle + half, to });
    }
    return false;
}

/** Anteil der Matrix, unter dem ein Abstand nur noch Rundung ist */
const SMALLEST = 1e-30;
/** Kein Kreis lässt sich näher an den nächsten Eigenwert legen. */
const REACH = 0.95;
/** Um so viel wächst ein Kreis, der noch nicht genügt, mindestens. */
const STEP = 1.1;
/** Wo nicht einmal eine genäherte Inverse gelingt, ist das Maß ohne Aussage. */
const MAX_MEASURE = 1e6;
/** Um höchstens diesen Faktor ist ein Kreis größer als einer, der sicher nicht genügt. */
const PRECISION = 1.5;

/** Radius, ab dem ein Kreis um die Gruppe frei von Eigenwerten sein kann, an wenigen Stellen geprüft */
function estimateRadius(
    matrix: Matrix<Rounded>,
    { center, members }: Cluster,
    smallest: number,
    limit: number,
): number {
    const directions = DIRECTIONS.slice(0, isMirrored(center) ? 3 : 4);
    const measureAt = (radius: number): number =>
        Math.max(
            ...directions.map((angle) => clearanceAt(matrix, center, radius, angle, 0).measure),
        );
    let failed = 0;
    let radius = smallest;
    while (radius < limit) {
        const measure = measureAt(radius);
        if (measure < 1) break;
        failed = radius;
        // Nahe einer Gruppe aus m Eigenwerten fällt das Maß höchstens wie 1/rᵐ.
        radius *= Math.max(STEP, Math.min(MAX_MEASURE, measure) ** (1 / members.length));
    }
    // Neben der Rundung der Inversen ist das Maß viel zu groß, der letzte Schritt war es dann auch.
    radius = Math.min(radius, limit);
    while (failed > 0 && radius > PRECISION * failed) {
        const middle = Math.sqrt(failed) * Math.sqrt(radius);
        if (measureAt(middle) < 1) radius = middle;
        else failed = middle;
    }
    return radius;
}

/** Möglichst kleiner Kreis um die Gruppe, der alle anderen Eigenwerte ausschließt; `null` ohne ihn */
function encircle(
    matrix: Matrix<Rounded>,
    cluster: Cluster,
    others: readonly Cluster[],
    size: number,
): Disc | null {
    const { center, members } = cluster;
    const spread = Math.max(...members.map((member) => distance(member, center)));
    const gap = Math.min(
        ...others.flatMap((other) => other.members.map((member) => distance(member, center))),
    );
    const limit = Math.min(REACH * gap, size + Math.hypot(...center));
    const smallest = Math.max(
        2 * spread,
        16 * Number.EPSILON * Math.hypot(...center),
        SMALLEST * Math.min(gap, size),
        Number.MIN_VALUE / Number.EPSILON,
    );
    const roots = [cluster, ...others].flatMap((other) => other.members);
    let radius = estimateRadius(matrix, cluster, smallest, limit);
    while (radius < limit) {
        const isFree =
            isFreeAsWhole(matrix, roots, center, radius) || isFreeInArcs(matrix, center, radius);
        if (isFree) return { ...cluster, radius };
        radius *= STEP;
    }
    // Um alle Eigenwerte zusammen gibt es immer einen Kreis, denn keiner ist größer als `size`.
    return others.length === 0 ? { ...cluster, radius: limit } : null;
}

/**
 * Fasst zusammen, was sich im Rahmen der Fehlerschranken nicht trennen lässt, bis um jede Gruppe ein
 * eigener Kreis liegt. Verändert man die Matrix stetig, wandert über keinen davon ein Eigenwert.
 */
function separate(matrix: Matrix<Rounded>, roots: readonly Cluster[], size: number): Disc[] {
    let clusters = roots;
    const discs = new Map<Cluster, Disc>();
    const merge = (a: Cluster, b: Cluster): void => {
        const rest = clusters.filter((cluster) => cluster !== a && cluster !== b);
        clusters = [...rest, toCluster([...a.members, ...b.members])];
    };
    for (;;) {
        const open = clusters.find((cluster) => !discs.has(cluster));
        if (open !== undefined) {
            const others = clusters
                .filter((cluster) => cluster !== open)
                .sort((a, b) => distance(a.center, open.center) - distance(b.center, open.center));
            const [nearest] = others;
            const disc = encircle(matrix, open, others, size);
            if (disc !== null) discs.set(open, disc);
            else if (nearest !== undefined) merge(open, nearest);
            else throw new TypeError('Unerreichbar');
            continue;
        }
        const found = clusters.flatMap((cluster) => discs.get(cluster) ?? []);
        const [pair] = clusters.flatMap((a, index) =>
            clusters.slice(index + 1).flatMap((b): [Cluster, Cluster][] => {
                const reach = (discs.get(a)?.radius ?? 0) + (discs.get(b)?.radius ?? 0);
                return distance(a.center, b.center) * REACH <= reach ? [[a, b]] : [];
            }),
        );
        if (pair === undefined) return found;
        merge(...pair);
    }
}

// --- Eigenwerte ----------------------------------------------------------------------------------

/** So genau sind Eigenvektoren aus dem Verfahren von Gauß üblicherweise. */
const FINE = 1e-9;
/** Ein Eigenvektor mit gröberen Einträgen wäre geraten. */
const COARSE = 0.5;

const isWithin = (vectors: Matrix<Rounded>, limit: number): boolean =>
    vectors.flat().every(({ value, error }) => error <= limit * Math.max(1, Math.abs(value)));

/**
 * Eigenvektor zum einzigen Eigenwert im Kreis. Sein größter Eintrag wird 1 gesetzt; ohne die Zeile,
 * die am ehesten von den anderen abhängt, bleibt für die übrigen ein eindeutig lösbares System.
 */
function vectorOf(matrix: Matrix<Rounded>, shifted: Matrix<Rounded>, disc: Disc): Matrix | null {
    if (matrix.length === 1) return [[ROUNDED.one]];
    const [largest, dependent] = findWeakest(shiftBy(matrix, disc.center, [disc.radius, 0], 0));
    const rows = shifted.filter((_, row) => row !== dependent);
    const rest = encloseSolution(
        rows.map((row) => row.toSpliced(largest, 1)),
        rows.map((row) => ROUNDED.negate(entryAt([row], 0, largest))),
    );
    if (rest === null) return null;
    const vector = rest.toSpliced(largest, 0, ROUNDED.one).map((entry) => [besideOne(entry)]);
    return isWithin(vector, COARSE) ? vector : null;
}

/** Vektoren, deren Summen und Vielfache alle Eigenvektoren zu Eigenwerten im Kreis enthalten */
function vectorsOf(matrix: Matrix<Rounded>, disc: Disc): Matrix | null {
    const { center, radius, members } = disc;
    const shift = { value: -center[0], error: radius };
    const shifted = add(ROUNDED, matrix, scale(ROUNDED, shift, identity(ROUNDED, matrix.length)));
    const vectors = kernel(ROUNDED, shifted);
    const count = columnsOf(vectors);
    const isPlausible = count > 0 && count <= members.length;
    if (isPlausible && isWithin(vectors, FINE)) return vectors;
    if (members.length === 1) return vectorOf(matrix, shifted, disc);
    return isPlausible && isWithin(vectors, COARSE) ? vectors : null;
}

/**
 * Eigenwerte einer gerundeten Matrix mit bewiesenen Schranken. Ausgangspunkt sind die der
 * gespeicherten Zahlen; mehrfache zerfallen dort durch die Rundung in dicht benachbarte.
 */
export function roundedEigenvalues(matrix: Matrix<Rounded>): Eigenvalue[] {
    // Mit Einträgen um 1 läuft keine Zwischenrechnung über.
    const unit = powerOfTwoNear(Math.max(...matrix.flat().map(boundOf)));
    const small = matrix.map((row) => row.map((entry) => rescale(entry, 1 / unit)));
    const roots = findRoots(characteristicPolynomial(toRationals(small))).map(
        ({ re, im, multiplicity }) => {
            const root: Point = [typeof re === 'number' ? re : toNumber(re), im];
            return toCluster(Array.from({ length: multiplicity }, () => root));
        },
    );
    const size = boundEigenvalues(small);
    return separate(small, roots, size).map((disc): Eigenvalue => {
        const { center, radius, members } = disc;
        const enclose = (value: number): Rounded =>
            rescale({ value, error: radius * OUTWARD, size }, unit);
        const isReal = center[1] === 0;
        return {
            re: enclose(center[0]),
            im: isReal ? ZERO : enclose(center[1]),
            multiplicity: members.length,
            isGroup: members.length > 1,
            vectors: isReal ? vectorsOf(small, disc) : null,
        };
    });
}
