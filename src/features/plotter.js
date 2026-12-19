import { Chart, registerables } from 'chart.js';
import zoomPlugin from 'chartjs-plugin-zoom';
import 'hammerjs';

Chart.register(...registerables, zoomPlugin);

let mathModulePromise = null;

async function getMath() {
    if (!mathModulePromise) {
        mathModulePromise = import('mathjs');
    }
    return mathModulePromise;
}

export class PlotterController {
    constructor(canvas) {
        this.canvas = canvas;
        this.chart = null;
        this.latestAnalysis = '';
        this._plotGeneration = 0;
    }

    preload() {
        return getMath().catch(() => null);
    }

    resetZoom() {
        this.chart?.resetZoom?.();
    }

    resize() {
        this.chart?.resize();
    }

    destroy() {
        this._plotGeneration += 1;
        this.chart?.destroy();
        this.chart = null;
    }

    async plot(rawExpr, minX = -10, maxX = 10, theme = 'dark') {
        if (!this.canvas || !rawExpr?.trim()) {
            return { ok: false, message: 'Keine Funktion angegeben.' };
        }
        if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX >= maxX) {
            return { ok: false, message: 'Ungültige Intervallgrenzen.' };
        }

        const generation = ++this._plotGeneration;

        const expr = rawExpr
            .replace(/×/g, '*')
            .replace(/÷/g, '/')
            .replace(/π/g, 'pi')
            .replace(/√\(/g, 'sqrt(')
            .replace(/²/g, '^2')
            .replace(/³/g, '^3');

        let math;
        try {
            math = await getMath();
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return { ok: false, message: `Math-Modul konnte nicht geladen werden: ${msg}` };
        }

        if (generation !== this._plotGeneration || !this.canvas) {
            return { ok: false, message: null, cancelled: true };
        }

        let f;
        let dfExpr;
        let ddfExpr;
        let df;
        let ddf;
        try {
            f = math.compile(expr);
            dfExpr = math.derivative(expr, 'x');
            ddfExpr = math.derivative(dfExpr, 'x');
            df = dfExpr.compile();
            ddf = ddfExpr.compile();
        } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return { ok: false, message: `Fehler: ${msg}` };
        }

        const steps = 400;
        const step = (maxX - minX) / steps;
        const points = [];
        const dfPoints = [];
        const ddfPoints = [];

        for (let i = 0; i <= steps; i += 1) {
            const x = minX + i * step;
            const evalSafe = (fn) => {
                try {
                    const y = fn.evaluate({ x });
                    return typeof y === 'number' && Number.isFinite(y) && Math.abs(y) <= 100
                        ? y
                        : null;
                } catch {
                    return null;
                }
            };
            points.push({ x, y: evalSafe(f) });
            dfPoints.push({ x, y: evalSafe(df) });
            ddfPoints.push({ x, y: evalSafe(ddf) });
        }

        this.latestAnalysis = `f(x) = ${rawExpr}\nf'(x) = ${dfExpr.toString()}\nf''(x) = ${ddfExpr.toString()}`;

        const isLight = theme === 'light';
        const gridColor = isLight ? 'rgba(15,23,42,0.12)' : 'rgba(242,244,248,0.12)';
        const tickColor = isLight ? '#334155' : '#cbd5e1';

        const datasets = [
            {
                label: 'f(x)',
                data: points,
                borderColor: isLight ? '#0f172a' : '#e2e8f0',
                borderWidth: 2,
                pointRadius: 0,
            },
            {
                label: "f'(x)",
                data: dfPoints,
                borderColor: '#f59e0b',
                borderDash: [5, 5],
                borderWidth: 1.25,
                pointRadius: 0,
            },
            {
                label: "f''(x)",
                data: ddfPoints,
                borderColor: '#a855f7',
                borderDash: [2, 5],
                borderWidth: 1.25,
                pointRadius: 0,
            },
        ];

        const options = {
            responsive: true,
            maintainAspectRatio: false,
            animation: false,
            scales: {
                x: {
                    type: 'linear',
                    min: minX,
                    max: maxX,
                    grid: { color: gridColor },
                    ticks: { color: tickColor },
                },
                y: { min: -10, max: 10, grid: { color: gridColor }, ticks: { color: tickColor } },
            },
            plugins: {
                zoom: {
                    pan: { enabled: true, mode: 'xy' },
                    zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'xy' },
                },
            },
        };

        if (this.chart) {
            this.chart.data.datasets = datasets;
            this.chart.options = options;
            this.chart.resetZoom?.();
            this.chart.update('none');
        } else {
            this.chart = new Chart(this.canvas.getContext('2d'), {
                type: 'line',
                data: { datasets },
                options,
            });
        }

        return { ok: true, analysis: this.latestAnalysis };
    }
}
