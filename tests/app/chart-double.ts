/** Ersatz für Chart.js: jsdom hat kein Canvas, geprüft wird nur, was die App übergibt. */

type TickLabel = (
    value: number,
    index: number,
    ticks: readonly { readonly value: number }[],
) => string;

export interface Config {
    readonly data: { readonly datasets: readonly { readonly label: string }[] };
    readonly options: {
        readonly scales: Readonly<
            Record<'x' | 'y', { readonly ticks: { readonly callback: TickLabel } }>
        >;
    };
}

/** Übergebene Einstellungen in der Reihenfolge der Aufrufe */
export const configs: Config[] = [];

export class Chart {
    readonly config: Config;

    static register(): void {
        // Bausteine von Chart.js braucht der Ersatz nicht.
    }

    constructor(_: HTMLCanvasElement, config: Config) {
        this.config = config;
        configs.push(config);
    }
}

export const [
    Filler,
    Legend,
    LinearScale,
    LineController,
    LineElement,
    PointElement,
    ScatterController,
    Tooltip,
] = Array.from({ length: 8 }, () => ({}));
