// ==========================================================================
// Plot Theme & Layout Helper – src/plotTheme.js
// ==========================================================================

const LIGHT_PALETTE = {
    canvasBg: '#ffffff',
    text: '#0f172a',
    axis: '#475569',
    grid: 'rgba(15, 23, 42, 0.18)',
    series: {
        fn: {
            color: '#1d4ed8',
            fill: 'rgba(29, 78, 216, 0.14)',
            width: 2.5,
            dash: [],
        },
        dfn: {
            color: '#d97706',
            fill: 'rgba(217, 119, 6, 0.12)',
            width: 2,
            dash: [6, 4],
        },
        d2fn: {
            color: '#7c3aed',
            fill: 'rgba(124, 58, 237, 0.12)',
            width: 2,
            dash: [2, 4],
        },
    },
};

const DARK_PALETTE = {
    canvasBg: '#0f172a',
    text: '#e2e8f0',
    axis: '#94a3b8',
    grid: 'rgba(148, 163, 184, 0.22)',
    series: {
        fn: {
            color: '#60a5fa',
            fill: 'rgba(96, 165, 250, 0.18)',
            width: 2.5,
            dash: [],
        },
        dfn: {
            color: '#fbbf24',
            fill: 'rgba(251, 191, 36, 0.14)',
            width: 2,
            dash: [6, 4],
        },
        d2fn: {
            color: '#c084fc',
            fill: 'rgba(192, 132, 252, 0.14)',
            width: 2,
            dash: [2, 4],
        },
    },
};

const SERIES_ORDER = ['fn', 'dfn', 'd2fn'];

function resolveSeriesSpec(dataset, index, palette) {
    const label = String(dataset?.label || '').toLowerCase();
    if (label.includes("f''") || label.includes('2')) return palette.series.d2fn;
    if (label.includes("f'") || label.includes('1')) return palette.series.dfn;
    if (label.includes('f(x)')) return palette.series.fn;

    const fallbackKey = SERIES_ORDER[index];
    return fallbackKey ? palette.series[fallbackKey] : null;
}

export function isPlotLightMode() {
    const view = document.getElementById('view3');
    if (view?.dataset.plotTheme === 'dark') return false;
    if (view?.dataset.plotTheme === 'light') return true;
    return true;
}

export function applyPlotTheme(chart, lightMode = isPlotLightMode()) {
    if (!chart || !chart.data) return;

    const palette = lightMode ? LIGHT_PALETTE : DARK_PALETTE;
    const canvas = chart.canvas;
    if (canvas) {
        canvas.style.backgroundColor = palette.canvasBg;
    }

    if (Array.isArray(chart.data.datasets)) {
        chart.data.datasets.forEach((dataset, index) => {
            const spec = resolveSeriesSpec(dataset, index, palette);
            if (!spec) return;

            dataset.borderColor = spec.color;
            dataset.backgroundColor = spec.fill;
            dataset.borderWidth = spec.width;
            dataset.borderDash = Array.isArray(spec.dash) ? [...spec.dash] : [];
            dataset.pointRadius = 0;
            dataset.pointHoverRadius = 3;
        });
    }

    const opts = chart.options;
    if (opts) {
        if (opts.plugins?.legend?.labels) {
            opts.plugins.legend.labels.color = palette.text;
            opts.plugins.legend.labels.boxWidth = 18;
            opts.plugins.legend.labels.boxHeight = 10;
            opts.plugins.legend.labels.padding = 8;
        }

        for (const axisKey of ['x', 'y']) {
            const scale = opts.scales?.[axisKey];
            if (!scale) continue;
            if (scale.border) {
                scale.border.display = true;
                scale.border.color = palette.axis;
            }
            if (scale.grid) {
                scale.grid.display = true;
                scale.grid.color = palette.grid;
            }
            if (scale.ticks) {
                scale.ticks.color = palette.text;
            }
        }
    }

    chart.update('none');
}

export function refreshPlotView(chart) {
    const view = document.getElementById('view3');
    if (!view || view.hidden || !chart) return;

    requestAnimationFrame(() => {
        applyPlotTheme(chart);
        chart.resize();
    });
}
