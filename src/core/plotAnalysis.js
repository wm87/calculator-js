import { compile } from 'mathjs';

const DEFAULT_SAMPLES = 400;

export function normalizePlotExpression(rawExpr) {
    return String(rawExpr || '')
        .trim()
        .replace(/×/g, '*')
        .replace(/÷/g, '/')
        .replace(/−/g, '-')
        .replace(/π/g, 'pi')
        .replace(/√\(/g, 'sqrt(')
        .replace(/(\d)(x|\()/gi, '$1*$2')
        .replace(/\)(x|\()/gi, ')*$1');
}

export function createPlotEvaluator(rawExpr) {
    const normalized = normalizePlotExpression(rawExpr);
    if (!normalized) return () => null;

    const code = compile(normalized);
    return (x) => {
        if (!Number.isFinite(x)) return null;
        try {
            const val = code.evaluate({ x });
            if (typeof val === 'number' && Number.isFinite(val)) return val;
            return null;
        } catch {
            return null;
        }
    };
}

export function parsePlotExpressions(rawExpr) {
    return String(rawExpr || '')
        .split(/[;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 5);
}

function derivativeCentral(evalFn, x, h) {
    const yPlus = evalFn(x + h);
    const yMinus = evalFn(x - h);
    if (yPlus === null || yMinus === null) return null;
    if (Math.abs(yPlus - yMinus) > 1e6 * Math.max(1, h)) return null;
    return (yPlus - yMinus) / (2 * h);
}

function secondDerivativeCentral(evalFn, x, h) {
    const y0 = evalFn(x);
    const yPlus = evalFn(x + h);
    const yMinus = evalFn(x - h);
    if (y0 === null || yPlus === null || yMinus === null) return null;
    const d2 = (yPlus - 2 * y0 + yMinus) / (h * h);
    return Number.isFinite(d2) ? d2 : null;
}

function bisectRoot(evalFn, a, b, iterations = 60) {
    let lo = a;
    let hi = b;
    const fLo = evalFn(lo);
    const fHi = evalFn(hi);
    if (fLo === null || fHi === null) return null;
    if (fLo === 0) return lo;
    if (fHi === 0) return hi;
    if (fLo * fHi > 0) return null;

    let currentLo = fLo;
    for (let i = 0; i < iterations; i += 1) {
        const mid = 0.5 * (lo + hi);
        const fMid = evalFn(mid);
        if (fMid === null) return null;
        if (Math.abs(fMid) < 1e-12 || Math.abs(hi - lo) < 1e-12) return mid;
        if (currentLo * fMid <= 0) {
            hi = mid;
        } else {
            lo = mid;
            currentLo = fMid;
        }
    }
    return 0.5 * (lo + hi);
}

function bisectDerivativeZero(evalFn, a, b, h, iterations = 50) {
    let lo = a;
    let hi = b;
    const dLo = derivativeCentral(evalFn, lo, h);
    const dHi = derivativeCentral(evalFn, hi, h);
    if (dLo === null || dHi === null || dLo * dHi > 0) return null;

    let currentDLo = dLo;
    for (let i = 0; i < iterations; i += 1) {
        const mid = 0.5 * (lo + hi);
        const dMid = derivativeCentral(evalFn, mid, h);
        if (dMid === null) return null;
        if (Math.abs(dMid) < 1e-9 || Math.abs(hi - lo) < 1e-10) return mid;
        if (currentDLo * dMid <= 0) {
            hi = mid;
        } else {
            lo = mid;
            currentDLo = dMid;
        }
    }
    return 0.5 * (lo + hi);
}

function dedupePoints(points, eps) {
    const out = [];
    for (const pt of points) {
        if (!out.some((existing) => Math.abs(existing.x - pt.x) <= eps)) {
            out.push(pt);
        }
    }
    return out;
}

function isDiscontinuityJump(prev, curr, span) {
    if (prev.y === null || curr.y === null) return true;
    const dx = Math.max(curr.x - prev.x, 1e-9);
    const slope = Math.abs(curr.y - prev.y) / dx;
    const scale = Math.max(1, Math.abs(prev.y), Math.abs(curr.y));
    return slope > Math.max(250, (scale / Math.max(span, 1)) * 120);
}

export function analyzePlotSeries(rawExpr, start, end, options = {}) {
    const samples = options.samples ?? DEFAULT_SAMPLES;
    const evalFn = createPlotEvaluator(rawExpr);
    const span = Math.abs(end - start);
    const step = span / samples;
    const h = Math.max(1e-5, Math.min(step * 0.1, 1e-3));
    const dedupeEps = Math.max(1e-3, step * 1.5);

    const points = [];
    const fnData = [];
    const dfnData = [];
    const d2fnData = [];

    for (let i = 0; i <= samples; i += 1) {
        const x = start + i * step;
        const y = evalFn(x);
        points.push({ x, y });
        fnData.push(y);
        dfnData.push(y === null ? null : derivativeCentral(evalFn, x, h));
        d2fnData.push(y === null ? null : secondDerivativeCentral(evalFn, x, h));
    }

    const discontinuities = [];
    const roots = [];
    const extrema = [];
    const saddlePoints = [];

    for (let i = 0; i < points.length; i += 1) {
        const point = points[i];
        const prev = points[i - 1];
        const next = points[i + 1];

        if (point.y === 0) {
            let kind = 'exact';
            if (
                prev &&
                prev.y !== null &&
                next &&
                next.y !== null &&
                !isDiscontinuityJump(prev, point, span) &&
                !isDiscontinuityJump(point, next, span)
            ) {
                const sideProduct = prev.y * next.y;
                if (sideProduct < 0) kind = 'sign-change';
                else if (sideProduct > 0) kind = 'touch';
            }
            roots.push({ x: point.x, y: 0, kind });
        } else if (
            i > 0 &&
            point.y !== null &&
            prev &&
            prev.y !== null &&
            prev.y * point.y < 0 &&
            !isDiscontinuityJump(prev, point, span)
        ) {
            const rootX = bisectRoot(evalFn, prev.x, point.x) ?? 0.5 * (prev.x + point.x);
            roots.push({ x: rootX, y: evalFn(rootX) ?? 0, kind: 'sign-change' });
        }
    }

    for (let i = 1; i < points.length; i += 1) {
        const prev = points[i - 1];
        const curr = points[i];
        if (prev.y === null || curr.y === null) {
            if (prev.y !== curr.y) {
                discontinuities.push({ x: 0.5 * (prev.x + curr.x), type: 'domain' });
            }
        } else if (isDiscontinuityJump(prev, curr, span)) {
            discontinuities.push({ x: 0.5 * (prev.x + curr.x), type: 'jump' });
        }
    }

    // Berühr-Nullstellen (gerade Vielfachheit, z. B. x^2)
    for (let i = 1; i < points.length - 1; i += 1) {
        const prev = points[i - 1];
        const curr = points[i];
        const next = points[i + 1];
        if (prev.y === null || curr.y === null || next.y === null) continue;
        if (isDiscontinuityJump(prev, curr, span) || isDiscontinuityJump(curr, next, span))
            continue;

        const absPrev = Math.abs(prev.y);
        const absCurr = Math.abs(curr.y);
        const absNext = Math.abs(next.y);
        if (absCurr <= absPrev && absCurr <= absNext && absCurr < 1e-3 * Math.max(1, span)) {
            roots.push({ x: curr.x, y: curr.y, kind: 'touch' });
        }
    }

    // Lokale Extrema (HP/TP) & Sattelpunkte (SP)
    for (let i = 1; i < points.length - 1; i += 1) {
        const prev = points[i - 1];
        const curr = points[i];
        const next = points[i + 1];
        const dPrev = dfnData[i - 1];
        const dCurr = dfnData[i];
        const dNext = dfnData[i + 1];

        if (
            prev.y === null ||
            curr.y === null ||
            next.y === null ||
            dPrev === null ||
            dCurr === null ||
            dNext === null
        ) {
            continue;
        }
        if (isDiscontinuityJump(prev, curr, span) || isDiscontinuityJump(curr, next, span))
            continue;

        if (dPrev * dNext < 0 || (dCurr === 0 && dPrev * dNext <= 0)) {
            const xCrit = bisectDerivativeZero(evalFn, prev.x, next.x, h) ?? curr.x;
            const yCrit = evalFn(xCrit);
            const d2 = secondDerivativeCentral(evalFn, xCrit, h);
            if (yCrit === null) continue;

            if (d2 !== null && Math.abs(d2) > 1e-5) {
                extrema.push({
                    x: xCrit,
                    y: yCrit,
                    kind: d2 < 0 ? 'maximum' : 'minimum',
                });
            } else {
                const d2Prev = d2fnData[i - 1];
                const d2Next = d2fnData[i + 1];
                if (d2Prev !== null && d2Next !== null && d2Prev * d2Next < 0) {
                    saddlePoints.push({ x: xCrit, y: yCrit });
                }
            }
        } else {
            const d2Prev = d2fnData[i - 1];
            const d2Next = d2fnData[i + 1];
            if (
                Math.abs(dCurr) < 1e-3 &&
                d2Prev !== null &&
                d2Next !== null &&
                d2Prev * d2Next < 0
            ) {
                saddlePoints.push({ x: curr.x, y: curr.y });
            }
        }
    }

    const validPoints = points.filter((p) => p.y !== null);
    let minBound = null;
    let maxBound = null;
    for (const pt of validPoints) {
        if (!minBound || pt.y < minBound.y) minBound = pt;
        if (!maxBound || pt.y > maxBound.y) maxBound = pt;
    }

    return {
        expr: rawExpr,
        points,
        fnData,
        dfnData,
        d2fnData,
        roots: dedupePoints(roots, dedupeEps),
        extrema: dedupePoints(extrema, dedupeEps),
        saddlePoints: dedupePoints(saddlePoints, dedupeEps),
        discontinuities: dedupePoints(discontinuities, dedupeEps),
        bounds: { min: minBound, max: maxBound },
    };
}
