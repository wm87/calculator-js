import type { RealFunction } from '../numeric.ts';
import { addEstimates, integrateAdaptively, type Estimate } from '../quadrature.ts';
import { Decay } from './decay.ts';
import { lookAhead } from './outlook.ts';
import {
    ascending,
    boundariesAround,
    EVALUATIONS_PER_SECTION,
    MIN_WAVES,
    PRECISE,
    SMOOTH_SECTION,
    SUFFICIENT,
} from './sections.ts';
import { WaveSum } from './wave-sum.ts';

/** Die Schätzung, die am besten zur Gegenprobe passt; der Unterschied zählt zum Fehler. */
function confirm(claims: readonly Estimate[], check: Estimate): Estimate {
    const rated = claims.map((claim) => ({
        ...claim,
        error: claim.error + Math.abs(claim.value - check.value),
    }));
    return rated.reduce((best, claim) => (claim.error < best.error ? claim : best));
}

/**
 * ∫₀^∞ g(t) dt für eine abklingende Schwingung mit bekannter Periode. Die Transformation kann einen
 * falschen Grenzwert vortäuschen: wenn die Periode nicht passt oder wenn sich der Abfall ändert, nachdem
 * sie ihren Wert schon gefunden hat. Deshalb muss eine zweite Rechnung ihn bestätigen; sonst wird
 * weiter summiert, bis zwei Rechnungen übereinstimmen. `places` sind bekannte Stellen, an denen die
 * Schwingung plötzlich kleiner oder größer wird; auch eng benachbarte zählen damit zum Fehler.
 *
 * Die Summe kostet höchstens etwa `maxEvaluations` Werte, ihre Bestätigung noch einmal so viele. Die
 * Vorschau kommt mit wenigen Tausend hinzu, denn ohne sie bliebe jeder teure Wert unbestätigt. Hat g
 * wie sin²(t)/(1 + t²) einen Mittelwert, verfolgt sie auch den; dann kann es das Dreifache werden.
 */
export function integrateWaves(
    g: RealFunction,
    period: number,
    maxEvaluations: number,
    places: readonly number[] = [],
): Estimate {
    const known = ascending(new Set(places.filter((place) => place > 0 && place < Infinity)));
    const start = startOf(g, period);
    if (start === 0) return integrateSections(g, period, maxEvaluations, known);
    const moved = known.map((place) => place - start).filter((place) => place > 0);
    return addEstimates([
        integrateAdaptively(g, boundariesAround(known, 0, start, 1), EVALUATIONS_PER_SECTION),
        integrateSections((t) => g(start + t), period, maxEvaluations, moved),
    ]);
}

/**
 * Beginn der Abschnitte. Bei cos t lägen die Nullstellen in ihrer Mitte und damit auf Stützstellen. Weit
 * draußen besteht der Wert dort nur aus Rundungsfehlern und müsste jedes Mal teuer nachgerechnet werden;
 * ein wenig daneben nicht. An Knicken wie in |cos t| bleiben die Abschnitte dagegen ausgerichtet; dort
 * wechselt das Vorzeichen nicht.
 */
function startOf(g: RealFunction, period: number): number {
    const zeros = [0, 0.25, 0.5, 0.75].flatMap((share) => {
        const [before = 0, own = 0, after = 0] = [-0.1, 0, 0.1].map((offset) =>
            g((2 + share + offset) * period),
        );
        const isZero = Math.abs(own) < 1e-9 * Math.max(Math.abs(before), Math.abs(after));
        return isZero ? [{ share, isCrossing: before * after < 0 }] : [];
    });
    const isMovable = zeros.every(({ isCrossing }) => isCrossing);
    const isInside = zeros.some(({ share }) => share > 0);
    return isMovable && isInside ? 0.01 * period : 0;
}

/** Dasselbe wie `integrateWaves` für Abschnitte, die bei null beginnen, und aufsteigende Stellen */
function integrateSections(
    g: RealFunction,
    period: number,
    maxEvaluations: number,
    places: readonly number[],
): Estimate {
    const early = places.filter((place) => place < MIN_WAVES * period);
    // Jede bekommt einen eigenen Abschnitt; für Tausende reicht der Aufwand nicht.
    if (2 * SMOOTH_SECTION * early.length > maxEvaluations) {
        return { value: 0, error: Infinity, size: 0 };
    }
    const waves = new WaveSum(g, period, maxEvaluations, places);
    if (early.length > 0) waves.pass({ from: 0, to: early.at(-1) ?? 0 });
    /** Ob sich der Abfall schon einmal plötzlich geändert hat */
    let isBroken = early.length > 0;
    /** Gegenprobe des vorigen Durchgangs */
    let earlier: readonly Estimate[] = [];
    const decay = new Decay(waves);
    for (;;) {
        const limit = waves.settle();
        const { size, reached, isOver } = waves;
        if (limit.error === Infinity) return limit;
        let { value, error } = limit;
        // Nach ihrem Ende bleibt kein Mittelwert, den die Transformation fortsetzen müsste.
        let isBalanced = isOver;
        if (!isOver) {
            const check = waves.faded();
            const confirmed = confirm([limit, ...earlier], check);
            const isPrecise = confirmed.error <= SUFFICIENT * size;
            // Einem Mittelwert widerspräche die Gegenprobe, denn sie setzt ihn nicht fort.
            isBalanced = isPrecise || decay.isBalancedAround(reached);
            if (isBalanced) {
                ({ value, error } = confirmed);
                isBroken ||= !isPrecise && error > 10 * limit.error;
                // Zwei Gegenproben bestätigen einander auch, wo die Transformation ungenau bleibt.
                const canImprove = isBroken || earlier.length === 0;
                earlier = [check];
                if (!isPrecise && canImprove && waves.canPass(reached)) continue;
            } else if (waves.affordable < MIN_WAVES) return { value, error: Infinity, size };
            else error = Math.max(error, 10 * Math.abs(value - waves.control()));
        }
        const start = isBalanced ? reached : Math.max(waves.origin + period, waves.middle);
        const range = { origin: waves.origin, start, isOver, negligible: PRECISE * size };
        const outlook = lookAhead({ decay, size, period }, range, places, isBalanced);
        const obstacle = outlook.obstacles.find(({ to }) => waves.canPass(to));
        if (obstacle === undefined) {
            error += outlook.error;
            // Wo Werte fehlen, ist nichts bekannt.
            return { value, error: Number.isNaN(error) ? Infinity : error, size };
        }
        waves.pass(obstacle);
        isBroken = true;
        earlier = [];
    }
}
