/** Farben der Graphen im aktuellen Theme; die Werte stehen in styles/tokens.css. */
export interface ChartColors {
    readonly paper: string;
    readonly text: string;
    readonly axis: string;
    readonly grid: string;
    readonly series: readonly string[];
    readonly zero: string;
    readonly high: string;
    readonly low: string;
    readonly turn: string;
    readonly pole: string;
    readonly area: string;
}

export function readChartColors(): ChartColors {
    const styles = getComputedStyle(document.documentElement);
    const read = (name: string): string => styles.getPropertyValue(`--chart-${name}`).trim();
    return {
        paper: read('paper'),
        text: read('text'),
        axis: read('axis'),
        grid: read('grid'),
        series: ['1', '2', '3', '4', '5'].map(read),
        zero: read('zero'),
        high: read('high'),
        low: read('low'),
        turn: read('turn'),
        pole: read('pole'),
        area: read('area'),
    };
}
