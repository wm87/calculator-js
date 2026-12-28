import type { PlotChart } from '../../src/plot/chart.ts';

/** Ersatz für den Graphen von PLOT in Tests, denen ein echtes Canvas fehlt und die es nicht prüfen. */
export const createPlotChart = (): PlotChart => ({
    show: () => undefined,
    reveal: () => undefined,
    steer: () => undefined,
    resetZoom: () => undefined,
    resize: () => undefined,
    movedView: () => null,
    destroy: () => undefined,
    toBlob: () => Promise.resolve(null),
});
