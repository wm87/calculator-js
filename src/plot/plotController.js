import Chart from 'chart.js/auto';
import { applyPlotTheme, refreshPlotView } from '../plotTheme.js';
import {
    analyzePlotSeries,
    createPlotEvaluator,
    parsePlotExpressions,
} from '../core/plotAnalysis.js';

const PLOT_SERIES_COLORS = ['#2563eb', '#e11d48', '#0d9488', '#d97706', '#7c3aed'];

function formatNum(n, sigDigits = 6) {
    if (!Number.isFinite(n)) return 'NaN';
    const clean = Math.abs(n) < 1e-12 ? 0 : n;
    return Number(clean.toPrecision(sigDigits)).toString();
}

export function getChartConstructor() {
    return Chart ?? window.Chart ?? null;
}

export function getPlotChartInstance() {
    return window.plotChart ?? window.chartInstance ?? window.plot?.chart ?? null;
}

export function syncPlotTheme(retries = 6) {
    const chart = getPlotChartInstance();
    if (chart) {
        refreshPlotView(chart);
        return;
    }

    if (retries > 0) {
        requestAnimationFrame(() => syncPlotTheme(retries - 1));
    }
}

export function removePlotZoomHint() {
    const view3 = document.getElementById('view3');
    if (!view3) return;

    view3.querySelectorAll('div, p, span, small').forEach((el) => {
        if (el.querySelector('canvas')) return;
        const text = (el.textContent || '').trim();
        if (text.includes('Mausrad / Pinch zum Zoomen')) {
            el.remove();
        }
    });
}

export function findPlotCanvas() {
    return (
        document.getElementById('plot-canvas') ?? document.querySelector('#view3 canvas') ?? null
    );
}

function ensurePlotStyles() {
    if (document.getElementById('plot-pro-styles')) return;
    const style = document.createElement('style');
    style.id = 'plot-pro-styles';
    style.textContent = `
        #view3.plot-stage {
            position: relative;
            display: flex;
            flex-direction: column;
            height: 100%;
            min-height: 320px;
            overflow: hidden;
            gap: 6px;
        }
        .plot-top-bar {
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            min-height: 28px;
            flex: 0 0 auto;
        }
        .plot-inspect-inline {
            display: flex;
            align-items: center;
            gap: 6px;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 11px;
            min-width: 0;
            overflow: hidden;
            text-overflow: ellipsis;
            white-space: nowrap;
        }
        .plot-inspect-inline input {
            width: 64px;
            padding: 2px 5px;
            border-radius: 5px;
            border: 1px solid rgba(148, 163, 184, 0.45);
            background: rgba(255, 255, 255, 0.94);
            color: #0f172a;
            font-family: inherit;
            font-size: 11px;
        }
        .plot-top-right {
            display: inline-flex;
            align-items: center;
            gap: 4px;
            flex: 0 0 auto;
        }
        .plot-switch {
            display: inline-flex;
            padding: 2px;
            border-radius: 7px;
            background: rgba(15, 23, 42, 0.12);
            border: 1px solid rgba(148, 163, 184, 0.35);
        }
        .plot-switch button {
            border: 0;
            background: transparent;
            color: inherit;
            padding: 3px 9px;
            border-radius: 5px;
            font-size: 11px;
            font-weight: 700;
            cursor: pointer;
            line-height: 1.2;
        }
        .plot-switch button[aria-pressed="true"] {
            background: #2563eb;
            color: #fff;
        }
        .plot-csv-btn {
            border: 1px solid rgba(148, 163, 184, 0.4);
            background: rgba(255, 255, 255, 0.9);
            color: #0f172a;
            padding: 3px 7px;
            border-radius: 6px;
            font-size: 10.5px;
            font-weight: 700;
            cursor: pointer;
        }
        .plot-body {
            position: relative;
            flex: 1 1 auto;
            min-height: 0;
            overflow: hidden;
        }
        .plot-body[hidden] {
            display: none;
        }
        .plot-extrema-view {
            height: 100%;
            overflow: auto;
            border-radius: 8px;
            border: 1px solid rgba(148, 163, 184, 0.3);
            background: rgba(255, 255, 255, 0.96);
            color: #0f172a;
            padding: 6px;
            display: flex;
            flex-direction: column;
            gap: 8px;
        }
        .plot-extrema-view[hidden] {
            display: none;
        }
        .plot-sec-title {
            font-size: 10.5px;
            font-weight: 800;
            letter-spacing: 0.04em;
            text-transform: uppercase;
            color: #334155;
            margin: 2px 0;
        }
        .plot-extrema-table {
            width: 100%;
            border-collapse: collapse;
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 10.5px;
        }
        .plot-extrema-table th,
        .plot-extrema-table td {
            padding: 4px 7px;
            border-bottom: 1px solid rgba(148, 163, 184, 0.22);
            text-align: left;
            white-space: nowrap;
        }
        .plot-extrema-table th {
            position: sticky;
            top: 0;
            background: #0f172a;
            color: #f8fafc;
            z-index: 1;
        }
        .plot-extrema-table tr.is-clickable {
            cursor: pointer;
        }
        .plot-extrema-table tr.is-clickable:hover td {
            background: rgba(37, 99, 235, 0.12);
        }
        .badge-hp { color: #dc2626; font-weight: 700; }
        .badge-tp { color: #2563eb; font-weight: 700; }
        .badge-sp { color: #ea580c; font-weight: 700; }
        .badge-n  { color: #16a34a; font-weight: 700; }
        .badge-pol { color: #7c3aed; font-weight: 700; }
        .badge-spr { color: #b45309; font-weight: 700; }
    `;
    document.head.appendChild(style);
}

function setPlotModeView(state, viewMode) {
    state.plotViewTab = viewMode === 'extrema' ? 'extrema' : 'graph';
    const view3 = document.getElementById('view3');
    if (!view3) return;

    const graphBody = view3.querySelector('[data-plot-graph-body]');
    const extremaView = view3.querySelector('[data-plot-extrema-view]');

    const showExtrema = state.plotViewTab === 'extrema';
    if (graphBody) graphBody.hidden = showExtrema;
    if (extremaView) extremaView.hidden = !showExtrema;

    view3.querySelectorAll('[data-plot-switch]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.plotSwitch === state.plotViewTab));
    });

    if (showExtrema) {
        renderExtremaTable(state);
    } else {
        const chart = getPlotChartInstance();
        if (chart) {
            chart.resize();
            chart.update('none');
        }
        syncPlotTheme(2);
    }
}

function ensurePlotShell(state) {
    ensurePlotStyles();
    const view3 = document.getElementById('view3');
    if (!view3) return null;

    view3.classList.add('plot-stage');
    state.plotViewTab ??= 'graph';

    let topBar = view3.querySelector('.plot-top-bar');
    if (!topBar) {
        const canvas = findPlotCanvas();
        const canvasWrap = canvas?.parentElement;

        topBar = document.createElement('div');
        topBar.className = 'plot-top-bar';
        topBar.innerHTML = `
            <div class="plot-inspect-inline">
                <label>x=<input type="number" step="any" data-plot-inspect-x value="${state.plotInspectX ?? 0}"></label>
                <span data-plot-inspect-out>–</span>
            </div>
            <div class="plot-top-right">
                <div class="plot-switch" role="group" aria-label="Plot-Ansicht">
                    <button type="button" data-plot-switch="graph" aria-pressed="true">Graph</button>
                    <button type="button" data-plot-switch="extrema" aria-pressed="false">Extremwerte</button>
                </div>
                <button type="button" class="plot-csv-btn" data-plot-export-csv>CSV</button>
            </div>
        `;
        view3.prepend(topBar);

        let graphBody = view3.querySelector('[data-plot-graph-body]');
        if (!graphBody) {
            graphBody = document.createElement('div');
            graphBody.className = 'plot-body';
            graphBody.dataset.plotGraphBody = 'true';
            if (canvasWrap && canvasWrap !== view3) {
                canvasWrap.replaceWith(graphBody);
                graphBody.appendChild(canvasWrap);
            } else if (canvas) {
                canvas.replaceWith(graphBody);
                graphBody.appendChild(canvas);
            }
            topBar.after(graphBody);
        }

        let extremaView = view3.querySelector('[data-plot-extrema-view]');
        if (!extremaView) {
            extremaView = document.createElement('div');
            extremaView.className = 'plot-extrema-view';
            extremaView.dataset.plotExtremaView = 'true';
            extremaView.hidden = true;
            view3.appendChild(extremaView);
        }

        topBar.querySelectorAll('[data-plot-switch]').forEach((btn) => {
            btn.addEventListener('click', () => setPlotModeView(state, btn.dataset.plotSwitch));
        });

        topBar.querySelector('[data-plot-export-csv]')?.addEventListener('click', () => {
            exportPlotCsv(state);
        });

        topBar.querySelector('[data-plot-inspect-x]')?.addEventListener('input', (e) => {
            const val = Number(e.target.value);
            if (Number.isFinite(val)) {
                state.plotInspectX = val;
                updatePlotInspector(state);
            }
        });
    }

    return view3;
}

export function ensurePlotInspectorBox(state) {
    return ensurePlotShell(state);
}

export function updatePlotInspector(state) {
    const view3 = ensurePlotShell(state);
    if (!view3) return;

    const outEl = view3.querySelector('[data-plot-inspect-out]');
    const exprs = parsePlotExpressions(state.plotExpr);
    if (!outEl) return;

    if (!exprs.length) {
        outEl.textContent = '–';
        return;
    }

    const x = state.plotInspectX ?? 0;
    const parts = exprs.map((expr, idx) => {
        const evalFn = createPlotEvaluator(expr);
        const y = evalFn(x);
        return `f${idx + 1}(${formatNum(x)})=${y === null ? 'undef' : formatNum(y)}`;
    });
    outEl.textContent = parts.join(' · ');
}

function nearestIndex(points, xTarget) {
    if (!points?.length) return -1;
    let bestIdx = 0;
    let bestDist = Math.abs(points[0].x - xTarget);
    for (let i = 1; i < points.length; i += 1) {
        const d = Math.abs(points[i].x - xTarget);
        if (d < bestDist) {
            bestDist = d;
            bestIdx = i;
        }
    }
    return bestIdx;
}

function classifyExtremaScope(pt, allExtrema, bounds) {
    const isMax = pt.kind === 'maximum';
    const sameKind = allExtrema.filter((e) => e.kind === pt.kind);
    const isGlobal = isMax
        ? bounds?.max && Math.abs(pt.y - bounds.max.y) <= 1e-6
        : bounds?.min && Math.abs(pt.y - bounds.min.y) <= 1e-6;
    const isUniqueGlobal = isGlobal && sameKind.every((e) => Math.abs(e.y - pt.y) <= 1e-6);
    if (isMax) {
        return isUniqueGlobal ? 'Globales Maximum (HP)' : 'Lokales Maximum (HP)';
    }
    return isUniqueGlobal ? 'Globales Minimum (TP)' : 'Lokales Minimum (TP)';
}

function renderExtremaTable(state) {
    const view3 = ensurePlotShell(state);
    const container = view3?.querySelector('[data-plot-extrema-view]');
    if (!container) return;

    const meta = state.plotLastAnalysis;
    if (!meta || !meta.length) {
        container.innerHTML =
            '<div style="padding:10px;font-size:12px;opacity:0.75;">Keine Analyse-Werte vorhanden.</div>';
        return;
    }

    const stationaryRows = [];
    const rootRows = [];
    const singularityRows = [];
    const boundaryRows = [];

    meta.forEach((s, idx) => {
        const fnLabel = meta.length > 1 ? `f${idx + 1}` : 'f';

        s.extrema.forEach((pt) => {
            const isMax = pt.kind === 'maximum';
            const kIdx = nearestIndex(s.points, pt.x);
            const d1 = kIdx >= 0 ? s.dfnData?.[kIdx] : null;
            const d2 = kIdx >= 0 ? s.d2fnData?.[kIdx] : null;
            stationaryRows.push({
                fn: fnLabel,
                code: isMax ? 'HP' : 'TP',
                badge: isMax ? 'badge-hp' : 'badge-tp',
                x: pt.x,
                y: pt.y,
                d1,
                d2,
                criterion: `${classifyExtremaScope(pt, s.extrema, s.bounds)} · f'≈0, f''${isMax ? '<0' : '>0'}`,
            });
        });

        s.saddlePoints.forEach((pt) => {
            const kIdx = nearestIndex(s.points, pt.x);
            const d1 = kIdx >= 0 ? s.dfnData?.[kIdx] : null;
            const d2 = kIdx >= 0 ? s.d2fnData?.[kIdx] : null;
            stationaryRows.push({
                fn: fnLabel,
                code: 'SP',
                badge: 'badge-sp',
                x: pt.x,
                y: pt.y,
                d1,
                d2,
                criterion: "Terrassen-/Sattelpunkt · f'≈0, VZW(f'')",
            });
        });

        s.roots.forEach((r) => {
            const kIdx = nearestIndex(s.points, r.x);
            const d1 = kIdx >= 0 ? s.dfnData?.[kIdx] : null;
            stationaryRows;
            rootRows.push({
                fn: fnLabel,
                code: 'N',
                badge: 'badge-n',
                x: r.x,
                y: r.y,
                d1,
                criterion:
                    r.kind === 'touch'
                        ? 'Berühr-Nullstelle (gerade Vielfachheit)'
                        : 'Einfache/ungerade Nullstelle (VZW)',
            });
        });

        s.discontinuities.forEach((d) => {
            const isJump = d.type === 'jump';
            singularityRows.push({
                fn: fnLabel,
                code: isJump ? 'SPR' : 'POL',
                badge: isJump ? 'badge-spr' : 'badge-pol',
                x: d.x,
                criterion: isJump ? 'Sprungstelle (lim⁻ ≠ lim⁺)' : 'Polstelle / Definitionslücke',
            });
        });

        const startPt = s.points?.[0];
        const endPt = s.points?.[s.points.length - 1];
        if (startPt && startPt.y !== null) {
            boundaryRows.push({ fn: fnLabel, bound: 'x_min', x: startPt.x, y: startPt.y });
        }
        if (endPt && endPt.y !== null) {
            boundaryRows.push({ fn: fnLabel, bound: 'x_max', x: endPt.x, y: endPt.y });
        }
        if (s.bounds?.min) {
            boundaryRows.push({
                fn: fnLabel,
                bound: 'inf/min [a,b]',
                x: s.bounds.min.x,
                y: s.bounds.min.y,
            });
        }
        if (s.bounds?.max) {
            boundaryRows.push({
                fn: fnLabel,
                bound: 'sup/max [a,b]',
                x: s.bounds.max.x,
                y: s.bounds.max.y,
            });
        }
    });

    const renderSection = (title, headers, rowsHtml) => `
        <div>
            <div class="plot-sec-title">${title}</div>
            <table class="plot-extrema-table">
                <thead><tr>${headers.map((h) => `<th>${h}</th>`).join('')}</tr></thead>
                <tbody>${rowsHtml || `<tr><td colspan="${headers.length}" style="opacity:0.65;">Keine Einträge im gewählten Intervall.</td></tr>`}</tbody>
            </table>
        </div>
    `;

    const statHtml = stationaryRows
        .map(
            (r) => `
            <tr class="is-clickable" data-jump-x="${r.x}" title="Klicken: x im Inspektor setzen">
                <td>${r.fn}</td>
                <td class="${r.badge}">${r.code}</td>
                <td>${formatNum(r.x)}</td>
                <td>${formatNum(r.y)}</td>
                <td>${r.d1 === null || r.d1 === undefined ? '–' : formatNum(r.d1, 4)}</td>
                <td>${r.d2 === null || r.d2 === undefined ? '–' : formatNum(r.d2, 4)}</td>
                <td>${r.criterion}</td>
            </tr>`,
        )
        .join('');

    const rootHtml = rootRows
        .map(
            (r) => `
            <tr class="is-clickable" data-jump-x="${r.x}" title="Klicken: x im Inspektor setzen">
                <td>${r.fn}</td>
                <td class="${r.badge}">${r.code}</td>
                <td>${formatNum(r.x)}</td>
                <td>${formatNum(r.y)}</td>
                <td>${r.d1 === null || r.d1 === undefined ? '–' : formatNum(r.d1, 4)}</td>
                <td>${r.criterion}</td>
            </tr>`,
        )
        .join('');

    const singHtml = singularityRows
        .map(
            (r) => `
            <tr class="is-clickable" data-jump-x="${r.x}" title="Klicken: x im Inspektor setzen">
                <td>${r.fn}</td>
                <td class="${r.badge}">${r.code}</td>
                <td>${formatNum(r.x)}</td>
                <td>${r.criterion}</td>
            </tr>`,
        )
        .join('');

    const boundHtml = boundaryRows
        .map(
            (r) => `
            <tr class="is-clickable" data-jump-x="${r.x}" title="Klicken: x im Inspektor setzen">
                <td>${r.fn}</td>
                <td>${r.bound}</td>
                <td>${formatNum(r.x)}</td>
                <td>${formatNum(r.y)}</td>
            </tr>`,
        )
        .join('');

    container.innerHTML = [
        renderSection(
            '1. Stationäre Punkte (Extrema & Sattelpunkte)',
            ['f', 'Typ', 'x₀', 'f(x₀)', "f'(x₀)", "f''(x₀)", 'Klassifikation'],
            statHtml,
        ),
        renderSection(
            '2. Nullstellen',
            ['f', 'Typ', 'x₀', 'f(x₀)', "f'(x₀)", 'Vielfachheit / Verhalten'],
            rootHtml,
        ),
        renderSection(
            '3. Singularitäten & Unstetigkeiten',
            ['f', 'Typ', 'x₀', 'Charakterisierung'],
            singHtml,
        ),
        renderSection('4. Rand- & Intervallwerte', ['f', 'Kenngröße', 'x', 'f(x)'], boundHtml),
    ].join('');

    container.querySelectorAll('tr[data-jump-x]').forEach((tr) => {
        tr.addEventListener('click', () => {
            const xVal = Number(tr.dataset.jumpX);
            if (!Number.isFinite(xVal)) return;
            state.plotInspectX = xVal;
            const inp = view3.querySelector('[data-plot-inspect-x]');
            if (inp) inp.value = formatNum(xVal);
            updatePlotInspector(state);
        });
    });
}

export function exportPlotCsv(state) {
    const table = state.plotLastTable;
    if (!table || !table.labels.length) return;

    const headers = ['x', ...table.series.map((s) => `f_${s.index + 1}`)];
    const lines = [headers.join(',')];
    for (let i = 0; i < table.labels.length; i += 1) {
        const row = [table.labels[i]];
        table.series.forEach((s) => {
            const v = s.data[i];
            row.push(v === null || v === undefined ? '' : formatNum(v));
        });
        lines.push(row.join(','));
    }

    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'plot-data.csv';
    a.click();
    URL.revokeObjectURL(url);
}

function buildAnalysisDatasets(seriesMeta) {
    const rootPoints = [];
    const hpPoints = [];
    const tpPoints = [];
    const spPoints = [];

    seriesMeta.forEach((s, idx) => {
        const prefix = seriesMeta.length > 1 ? `f${idx + 1}: ` : '';

        s.roots.forEach((pt) => {
            rootPoints.push({
                x: pt.x,
                y: pt.y,
                _tag: `${prefix}N(${formatNum(pt.x)} | ${formatNum(pt.y)})`,
            });
        });

        s.extrema.forEach((pt) => {
            const kind = pt.kind === 'maximum' ? 'HP' : 'TP';
            const entry = {
                x: pt.x,
                y: pt.y,
                _tag: `${prefix}${kind}(${formatNum(pt.x)} | ${formatNum(pt.y)})`,
            };
            if (pt.kind === 'maximum') hpPoints.push(entry);
            else tpPoints.push(entry);
        });

        s.saddlePoints.forEach((pt) => {
            spPoints.push({
                x: pt.x,
                y: pt.y,
                _tag: `${prefix}SP(${formatNum(pt.x)} | ${formatNum(pt.y)})`,
            });
        });
    });

    const markerDatasets = [];
    if (rootPoints.length) {
        markerDatasets.push({
            type: 'scatter',
            label: 'N',
            data: rootPoints,
            yAxisID: 'y',
            hidden: false,
            backgroundColor: '#16a34a',
            borderColor: '#ffffff',
            borderWidth: 2,
            pointRadius: 5.5,
            pointHoverRadius: 7.5,
            pointStyle: 'circle',
        });
    }
    if (hpPoints.length) {
        markerDatasets.push({
            type: 'scatter',
            label: 'HP',
            data: hpPoints,
            yAxisID: 'y',
            hidden: false,
            backgroundColor: '#dc2626',
            borderColor: '#ffffff',
            borderWidth: 2,
            pointRadius: 8,
            pointHoverRadius: 10,
            pointStyle: 'triangle',
            rotation: 0,
        });
    }
    if (tpPoints.length) {
        markerDatasets.push({
            type: 'scatter',
            label: 'TP',
            data: tpPoints,
            yAxisID: 'y',
            hidden: false,
            backgroundColor: '#1d4ed8',
            borderColor: '#ffffff',
            borderWidth: 2,
            pointRadius: 8,
            pointHoverRadius: 10,
            pointStyle: 'triangle',
            rotation: 180,
        });
    }
    if (spPoints.length) {
        markerDatasets.push({
            type: 'scatter',
            label: 'SP',
            data: spPoints,
            yAxisID: 'y',
            hidden: false,
            backgroundColor: '#ea580c',
            borderColor: '#ffffff',
            borderWidth: 2,
            pointRadius: 7,
            pointHoverRadius: 9,
            pointStyle: 'rectRot',
        });
    }
    return markerDatasets;
}

function createDiscontinuityLinesPlugin(seriesMeta = []) {
    return {
        id: 'plotDiscontinuityLines',
        afterDatasetsDraw(chart) {
            const { ctx, chartArea, scales } = chart;
            if (!scales?.x || !chartArea) return;

            ctx.save();
            seriesMeta.forEach((s) => {
                (s.discontinuities || []).forEach((disc) => {
                    const xPx = scales.x.getPixelForValue(disc.x);
                    if (!Number.isFinite(xPx) || xPx < chartArea.left || xPx > chartArea.right) {
                        return;
                    }
                    const isJump = disc.type === 'jump';
                    ctx.beginPath();
                    ctx.setLineDash([5, 4]);
                    ctx.lineWidth = 1.35;
                    ctx.strokeStyle = isJump ? '#b45309' : '#7c3aed';
                    ctx.moveTo(xPx, chartArea.top);
                    ctx.lineTo(xPx, chartArea.bottom);
                    ctx.stroke();
                    ctx.setLineDash([]);
                });
            });
            ctx.restore();
        },
    };
}

export function clearPlot(state) {
    const existing = getPlotChartInstance();
    if (existing && typeof existing.destroy === 'function') {
        existing.destroy();
    }
    window.plotChart = null;
    window.chartInstance = null;
    state.plotLastAnalysis = null;
    state.plotLastTable = null;
    state.plotLastMode = 'show';
    state.plotExpr = '';
    state.plotMin = -10;
    state.plotMax = 10;

    const canvas = findPlotCanvas();
    if (canvas) {
        const ctx = canvas.getContext('2d');
        ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }

    const submenu = document.getElementById('submenu');
    const exprInput = submenu?.querySelector('[data-plot-expr]');
    const minInput = submenu?.querySelector('[data-plot-min]');
    const maxInput = submenu?.querySelector('[data-plot-max]');

    if (exprInput) {
        exprInput.value = '';
        exprInput.removeAttribute('aria-invalid');
        exprInput.focus();
    }
    if (minInput) minInput.value = '-10';
    if (maxInput) maxInput.value = '10';

    updatePlotInspector(state);
    renderExtremaTable(state);
}

export function renderPlot(state, { expr, min, max, mode }) {
    const ChartCtor = getChartConstructor();
    const canvas = findPlotCanvas();
    if (!ChartCtor || !canvas) return false;

    const exprs = parsePlotExpressions(expr);
    if (!exprs.length) return false;

    const start = Number.isFinite(min) ? min : -10;
    const end = Number.isFinite(max) ? max : 10;
    if (start === end) return false;

    const steps = 360;
    const seriesMeta = exprs.map((cleanExpr, idx) => {
        const analysis = analyzePlotSeries(cleanExpr, start, end, { samples: steps });
        return { index: idx, ...analysis };
    });

    state.plotLastAnalysis = seriesMeta;
    state.plotLastMode = mode;

    const existing = getPlotChartInstance();
    if (existing && typeof existing.destroy === 'function') {
        existing.destroy();
    }

    const showDerivatives = mode === 'analyse';
    const datasets = [];
    seriesMeta.forEach((s, idx) => {
        const color = PLOT_SERIES_COLORS[idx % PLOT_SERIES_COLORS.length];
        datasets.push({
            type: 'line',
            label: exprs.length > 1 ? `f${idx + 1}: ${s.expr}` : `f: ${s.expr}`,
            data: s.points.map((p) => ({ x: p.x, y: p.y })),
            yAxisID: 'y',
            hidden: false,
            borderColor: color,
            backgroundColor: color,
            borderWidth: 2.4,
            pointRadius: 0,
            fill: false,
            parsing: false,
        });

        if (showDerivatives) {
            datasets.push(
                {
                    type: 'line',
                    label: `f${idx + 1}'`,
                    data: s.points.map((p, i) => ({ x: p.x, y: s.dfnData[i] })),
                    yAxisID: 'yDeriv',
                    hidden: false,
                    borderColor: '#0f766e',
                    borderDash: [6, 4],
                    borderWidth: 1.6,
                    pointRadius: 0,
                    fill: false,
                    parsing: false,
                },
                {
                    type: 'line',
                    label: `f${idx + 1}''`,
                    data: s.points.map((p, i) => ({ x: p.x, y: s.d2fnData[i] })),
                    yAxisID: 'yDeriv',
                    hidden: false,
                    borderColor: '#9333ea',
                    borderDash: [2, 3],
                    borderWidth: 1.4,
                    pointRadius: 0,
                    fill: false,
                    parsing: false,
                },
            );
        }
    });

    datasets.push(...buildAnalysisDatasets(seriesMeta));

    const basePoints = seriesMeta[0]?.points ?? [];
    state.plotLastTable = {
        labels: basePoints.map((p) => formatNum(p.x)),
        series: seriesMeta.map((s) => ({ index: s.index, data: s.fnData })),
    };

    const ctx = canvas.getContext('2d');
    if (!ctx) return false;

    const chart = new ChartCtor(ctx, {
        type: 'line',
        data: { datasets },
        plugins: [createDiscontinuityLinesPlugin(seriesMeta)],
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            interaction: { mode: 'nearest', intersect: false },
            plugins: {
                legend: {
                    display: true,
                    position: 'top',
                    labels: {
                        boxWidth: 10,
                        padding: 8,
                        usePointStyle: true,
                        font: { size: 10, weight: '600' },
                    },
                },
                tooltip: {
                    callbacks: {
                        label(context) {
                            const raw = context.raw;
                            if (raw?._tag) return raw._tag;
                            const yVal = typeof raw === 'object' ? raw?.y : context.parsed?.y;
                            return `${context.dataset.label}: ${formatNum(yVal)}`;
                        },
                    },
                },
            },
            scales: {
                x: {
                    type: 'linear',
                    min: start,
                    max: end,
                    display: true,
                    grid: { color: 'rgba(148, 163, 184, 0.18)' },
                    ticks: { font: { size: 10, weight: '600' } },
                },
                y: {
                    type: 'linear',
                    position: 'left',
                    display: true,
                    grid: { color: 'rgba(148, 163, 184, 0.18)' },
                    ticks: { font: { size: 10, weight: '600' } },
                },
                yDeriv: {
                    type: 'linear',
                    position: 'right',
                    display: showDerivatives,
                    grid: { drawOnChartArea: false },
                    ticks: { font: { size: 9.5, weight: '600' }, color: '#0f766e' },
                },
            },
        },
    });

    window.plotChart = chart;
    applyPlotTheme(chart);
    chart.resize();
    chart.update('none');

    ensurePlotShell(state);
    updatePlotInspector(state);
    if (state.plotViewTab === 'extrema') {
        renderExtremaTable(state);
    }
    return true;
}

export function triggerPlotAction(state, mode = 'show') {
    if (mode === 'reset') {
        clearPlot(state);
        return;
    }

    const submenu = document.getElementById('submenu');
    const exprInput = submenu?.querySelector('[data-plot-expr]');
    const minInput = submenu?.querySelector('[data-plot-min]');
    const maxInput = submenu?.querySelector('[data-plot-max]');

    const expr = exprInput ? exprInput.value.trim() : state.plotExpr;
    const min = minInput ? Number(minInput.value) : state.plotMin;
    const max = maxInput ? Number(maxInput.value) : state.plotMax;

    if (!expr) {
        if (exprInput) {
            exprInput.setAttribute('aria-invalid', 'true');
            exprInput.focus();
        }
        return;
    }

    state.plotExpr = expr;
    state.plotMin = Number.isFinite(min) ? min : -10;
    state.plotMax = Number.isFinite(max) ? max : 10;

    const effectiveMode = mode === 'analyse' ? 'analyse' : 'show';
    state.plotLastMode = effectiveMode;

    ensurePlotShell(state);
    setPlotModeView(state, effectiveMode === 'analyse' ? 'extrema' : 'graph');

    requestAnimationFrame(() => {
        try {
            const ok = renderPlot(state, {
                expr: state.plotExpr,
                min: state.plotMin,
                max: state.plotMax,
                mode: effectiveMode,
            });
            if (exprInput) {
                exprInput.setAttribute('aria-invalid', String(!ok));
            }
        } catch (err) {
            console.error('Plot-Berechnung fehlgeschlagen:', err);
            if (exprInput) {
                exprInput.setAttribute('aria-invalid', 'true');
            }
        }
    });
}

export function ensurePlotSubmenu(state) {
    const submenu = document.getElementById('submenu');
    if (!submenu) return;

    submenu.classList.add('plot-submenu');
    submenu.hidden = false;

    if (!submenu.querySelector('[data-plot-expr]')) {
        submenu.innerHTML = `
            <input type="text" data-plot-expr value="${state.plotExpr}" placeholder="z. B. sin(x); cos(x)" aria-label="Funktionskurve">
            <button type="button" data-plot-show>Show</button>
            <button type="button" data-plot-reset>Res</button>
            <div class="plot-range">
                <label>von <input type="number" data-plot-min value="${state.plotMin}" aria-label="Intervall Start"></label>
                <label>bis <input type="number" data-plot-max value="${state.plotMax}" aria-label="Intervall Ende"></label>
            </div>
            <button type="button" data-plot-analyse>Extremwerte</button>
        `;

        submenu
            .querySelector('[data-plot-show]')
            ?.addEventListener('click', () => triggerPlotAction(state, 'show'));
        submenu
            .querySelector('[data-plot-reset]')
            ?.addEventListener('click', () => triggerPlotAction(state, 'reset'));
        submenu
            .querySelector('[data-plot-analyse]')
            ?.addEventListener('click', () => triggerPlotAction(state, 'analyse'));
        submenu.querySelector('[data-plot-expr]')?.addEventListener('keydown', (event) => {
            if (event.key === 'Enter') {
                event.preventDefault();
                triggerPlotAction(state, 'show');
            }
        });
    }

    removePlotZoomHint();
}
