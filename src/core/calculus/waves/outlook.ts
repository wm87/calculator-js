import type { Decay } from './decay.ts';
import { driftError } from './drift.ts';
import {
    GRID,
    roughnessAt,
    roughParts,
    STEEP,
    SUDDEN,
    type Level,
    type Range,
    type Suspect,
} from './levels.ts';
import { SUFFICIENT } from './sections.ts';
import { FADE, type Stretch } from './windows.ts';

/** Höhen des Abfalls hinter dem letzten Abriss; `left` ist, was von ihm danach noch fehlen kann. */
interface Survey {
    readonly levels: readonly Level[];
    readonly left: number;
}

/**
 * Die Vorschau endet nicht, wo die Schwingung abgeklungen ist: Sie kann wiederkehren. Solange nichts
 * mehr da ist, genügen dafür wenige Stellen.
 */
function survey(decay: Decay, range: Range): Survey {
    const levels: Level[] = [];
    const heightAt = (index: number): number => {
        const level = levels.at(index);
        return level !== undefined && level.t >= range.start ? level.height : decay.lastHeight;
    };
    /** Größte Höhe vor Stellen, an denen Werte fehlen */
    let missing = 0;
    let isQuiet = false;
    for (const t of decay.gridOver(range)) {
        const level: Level = isQuiet
            ? decay.quietLevelAt(t, range.origin)
            : decay.levelAt(t, range.origin);
        isQuiet = Number.isNaN(level.height) || decay.isOver(level.height);
        if (Number.isNaN(level.height)) {
            // Von einer Schwingung, deren weitere Werte fehlen, bleibt höchstens etwa ein Abschnitt.
            // Ihr Ende kann auch zwischen den beiden letzten Stellen liegen.
            missing = Math.max(missing, Math.exp(Math.max(heightAt(-1), heightAt(-2))));
        } else levels.push(level);
    }
    return { levels, left: Math.max(missing, heightBeyond(decay, levels, range.negligible)) };
}

/**
 * Höhe, mit der die Schwingung erst hinter der Vorschau abreißt: Bis dahin klingt sie nicht messbar ab,
 * oder sie verschwindet danach so schnell, wie es ein glatter Abfall nicht könnte. Dafür muss ihre
 * Phase nicht mehr genau bekannt sein.
 */
function heightBeyond(decay: Decay, levels: readonly Level[], negligible: number): number {
    const [earlier, last] = [levels.at(-1 - GRID), levels.at(-1)];
    if (!earlier || !last || Math.exp(last.height) <= negligible) return 0;
    let [height, loss] = [last.height, earlier.height - last.height];
    if (loss <= decay.phaseNoiseAt(last.t)) return Math.exp(height);
    for (let t = 2 * last.t; decay.phaseNoiseAt(t) < 1; t *= 2) {
        const next = decay.heightAt(decay.align(t));
        const nextLoss = height - next;
        const usual = Math.max(loss, decay.phaseNoiseAt(t));
        if (!(nextLoss <= SUDDEN * usual)) return Math.exp(height);
        [height, loss] = [next, nextLoss];
    }
    return 0;
}

/**
 * Bereiche, in denen sich der Abfall plötzlich ändert. Transformation und Gegenprobe setzen voraus,
 * dass die Beträge so glatt weiterfallen wie bis dorthin; cos(t)/(1 + e^(t − 1000)) reißt aber nach
 * 318 gleichen Abschnitten ab. Logarithmisch aufgetragen ist ein glatter Abfall auf kurzen Strecken
 * fast ein kubisches Polynom, und die Abweichung davon ändert sich nur allmählich.
 */
function findSuspects(
    decay: Decay,
    levels: readonly Level[],
    negligible: number,
): readonly Suspect[] {
    /** Rauheit ohne plötzliche Änderungen; `NaN`, wo sie nicht bekannt ist */
    const usual: number[] = [];
    let latest = -Infinity;
    const limits = levels.map(({ t }, index) => {
        const own = roughnessAt(levels, index);
        const earlier = usual
            .slice(Math.max(2, index - 2 * GRID), Math.max(0, index - GRID + 1))
            .filter((value) => !Number.isNaN(value));
        const before = earlier.length > 0 ? Math.max(...earlier) : NaN;
        const limit = Number.isNaN(before)
            ? STEEP
            : Math.max(decay.phaseNoiseAt(t), SUDDEN * before);
        if (own > limit) latest = index;
        // Ein Abriss färbt auf je zwei Stellen neben ihm ab; er soll den nächsten nicht verdecken.
        usual.push(index - latest > 2 ? own : Math.min(own, before));
        return limit;
    });
    return roughParts(levels, limits, negligible);
}

/**
 * Bereich, in dem eine Schwingung wiederkehrt, die vor `start` schon zu Ende war. Sie kann allmählich
 * anwachsen; deshalb reicht er bis zu ihrer größten Höhe.
 */
function findReturn(decay: Decay, levels: readonly Level[], start: number): readonly Suspect[] {
    const index = levels.findIndex(({ t, height }) => t > start && !decay.isOver(height));
    const before = levels[index - 1];
    if (before === undefined) return [];
    const highest = levels
        .slice(index)
        .reduce((top, level) => (level.height > top.height ? level : top));
    const grid = levels.map(({ t }) => t).filter((t) => t >= before.t && t <= highest.t);
    return [{ grid, limit: STEEP }];
}

/** Wo sich der Abfall hinter `start` plötzlich ändert */
function findBreaks(decay: Decay, range: Range, levels: readonly Level[]): readonly Stretch[] {
    const { start, isOver, negligible } = range;
    return (
        [
            ...findSuspects(decay, levels, negligible),
            ...(isOver ? findReturn(decay, levels, start) : []),
        ]
            .filter(({ grid }) => (grid.at(-1) ?? 0) > start)
            .flatMap((suspect) => decay.locateBreaks(suspect, range))
            .filter(({ to }) => to > start)
            // Was davor liegt, ist schon summiert.
            .map(({ from, ...rest }) => ({ ...rest, from: Math.max(from, start) }))
    );
}

/** ∫ |g| hinter `from`, aus den Höhen der Vorschau nach oben abgeschätzt */
function sizeAfter(levels: readonly Level[], from: number, period: number): number {
    let size = 0;
    for (const [index, { t, height }] of levels.entries()) {
        const next = levels[index + 1];
        if (next === undefined || next.t <= from) continue;
        size += (Math.exp(Math.max(height, next.height)) * (next.t - t)) / period;
    }
    return size;
}

/** Fasst Bereiche zusammen, deren Fenster sich überschneiden. */
function joinStretches(stretches: readonly Stretch[], width: number): readonly Stretch[] {
    const joined: Stretch[] = [];
    for (const next of stretches.toSorted((a, b) => a.from - b.from)) {
        const last = joined.at(-1);
        if (last === undefined || next.from - last.to > width) joined.push(next);
        else {
            joined[joined.length - 1] = { from: last.from, to: Math.max(last.to, next.to) };
        }
    }
    return joined;
}

/** Was die Vorschau hinter der Teilsumme gefunden hat */
interface Outlook {
    readonly error: number;
    /** Bereiche, deren Rest den Wert verfälscht; dahinter ließe sich neu beginnen. */
    readonly obstacles: readonly Stretch[];
}

/** Fehler durch alles, was hinter `start` nicht glatt weitergeht; `known` sind bekannte Stellen. */
export function lookAhead(
    { decay, size, period }: { decay: Decay; size: number; period: number },
    range: Range,
    known: readonly number[],
    isBalanced: boolean,
): Outlook {
    const { levels, left } = survey(decay, range);
    const breaks = [
        ...known
            .filter((place) => place > range.start)
            .map((place) => ({ from: place, to: place })),
        ...findBreaks(decay, range, levels),
    ];
    const obstacles: Stretch[] = [];
    let error = left;
    for (const stretch of joinStretches(breaks, 2 * FADE * period)) {
        const { from, to } = stretch;
        const cancels = isBalanced && decay.isBalancedAround(from, to);
        // Kehrt ein Mittelwert wieder, fehlt er ganz, auch weit hinter der Stelle.
        const later = cancels ? 0 : sizeAfter(levels, from, period);
        const rest = decay.restAround(stretch, cancels) + later;
        error += rest;
        // Ein Mittelwert lässt sich dahinter nur neu bestimmen, wenn nichts mehr folgt: Aus späten
        // Gliedern fände die Transformation ihn nicht.
        const canRestart = cancels || decay.endsAt(to);
        if (canRestart && rest > SUFFICIENT * size) obstacles.push(stretch);
    }
    return { error: isBalanced ? error : error + driftError(decay, range.start), obstacles };
}
