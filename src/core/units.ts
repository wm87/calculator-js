import { CalculatorError } from './errors.ts';

export interface Unit {
    readonly label: string;
    readonly symbol: string;
    /** Basiswert = (Wert + offset) × factor */
    readonly factor: number;
    readonly offset?: number;
}

export interface UnitCategory {
    readonly label: string;
    readonly units: Readonly<Record<string, Unit>>;
    /** Kleinster physikalisch möglicher Basiswert. */
    readonly minimum?: number;
}

export const UNIT_CATEGORIES = {
    length: {
        label: 'Länge',
        units: {
            m: { label: 'Meter (m)', symbol: 'm', factor: 1 },
            km: { label: 'Kilometer (km)', symbol: 'km', factor: 1000 },
            cm: { label: 'Zentimeter (cm)', symbol: 'cm', factor: 0.01 },
            mm: { label: 'Millimeter (mm)', symbol: 'mm', factor: 0.001 },
            mi: { label: 'Meilen (mi)', symbol: 'mi', factor: 1609.344 },
            ft: { label: 'Fuß (ft)', symbol: 'ft', factor: 0.3048 },
            in: { label: 'Zoll (in)', symbol: 'in', factor: 0.0254 },
        },
    },
    mass: {
        label: 'Masse',
        units: {
            kg: { label: 'Kilogramm (kg)', symbol: 'kg', factor: 1 },
            g: { label: 'Gramm (g)', symbol: 'g', factor: 1e-3 },
            mg: { label: 'Milligramm (mg)', symbol: 'mg', factor: 1e-6 },
            t: { label: 'Tonnen (t)', symbol: 't', factor: 1000 },
            lb: { label: 'Pfund (lb)', symbol: 'lb', factor: 0.45359237 },
            oz: { label: 'Unzen (oz)', symbol: 'oz', factor: 0.028349523125 },
        },
    },
    temperature: {
        label: 'Temperatur',
        minimum: 0,
        units: {
            C: { label: 'Celsius (°C)', symbol: '°C', factor: 1, offset: 273.15 },
            K: { label: 'Kelvin (K)', symbol: 'K', factor: 1 },
            F: { label: 'Fahrenheit (°F)', symbol: '°F', factor: 5 / 9, offset: 459.67 },
        },
    },
    speed: {
        label: 'Geschwindigkeit',
        units: {
            mps: { label: 'm/s', symbol: 'm/s', factor: 1 },
            kmh: { label: 'km/h', symbol: 'km/h', factor: 1 / 3.6 },
            mph: { label: 'mph', symbol: 'mph', factor: 0.44704 },
            kn: { label: 'Knoten (kn)', symbol: 'kn', factor: 1852 / 3600 },
        },
    },
    data: {
        label: 'Daten',
        units: {
            B: { label: 'Byte (B)', symbol: 'B', factor: 1 },
            bit: { label: 'Bit (bit)', symbol: 'bit', factor: 1 / 8 },
            KB: { label: 'KB (10³)', symbol: 'KB', factor: 1e3 },
            MB: { label: 'MB (10⁶)', symbol: 'MB', factor: 1e6 },
            GB: { label: 'GB (10⁹)', symbol: 'GB', factor: 1e9 },
            TB: { label: 'TB (10¹²)', symbol: 'TB', factor: 1e12 },
            KiB: { label: 'KiB (2¹⁰)', symbol: 'KiB', factor: 2 ** 10 },
            MiB: { label: 'MiB (2²⁰)', symbol: 'MiB', factor: 2 ** 20 },
            GiB: { label: 'GiB (2³⁰)', symbol: 'GiB', factor: 2 ** 30 },
        },
    },
    area: {
        label: 'Fläche',
        units: {
            m2: { label: 'Quadratmeter (m²)', symbol: 'm²', factor: 1 },
            ha: { label: 'Hektar (ha)', symbol: 'ha', factor: 1e4 },
            km2: { label: 'Quadratkilometer (km²)', symbol: 'km²', factor: 1e6 },
            ft2: { label: 'Quadratfuß (ft²)', symbol: 'ft²', factor: 0.09290304 },
            ac: { label: 'Acres (ac)', symbol: 'ac', factor: 4046.8564224 },
        },
    },
    volume: {
        label: 'Volumen',
        units: {
            l: { label: 'Liter (l)', symbol: 'l', factor: 1 },
            ml: { label: 'Milliliter (ml)', symbol: 'ml', factor: 1e-3 },
            m3: { label: 'Kubikmeter (m³)', symbol: 'm³', factor: 1000 },
            gal: { label: 'Gallonen US (gal)', symbol: 'gal', factor: 3.785411784 },
        },
    },
    time: {
        label: 'Zeit',
        units: {
            s: { label: 'Sekunden (s)', symbol: 's', factor: 1 },
            min: { label: 'Minuten (min)', symbol: 'min', factor: 60 },
            h: { label: 'Stunden (h)', symbol: 'h', factor: 3600 },
            d: { label: 'Tage (d)', symbol: 'd', factor: 86_400 },
            wk: { label: 'Wochen', symbol: 'Wochen', factor: 604_800 },
        },
    },
    pressure: {
        label: 'Druck',
        units: {
            Pa: { label: 'Pascal (Pa)', symbol: 'Pa', factor: 1 },
            bar: { label: 'Bar (bar)', symbol: 'bar', factor: 1e5 },
            psi: { label: 'PSI (psi)', symbol: 'psi', factor: 6894.757293168 },
        },
    },
    energy: {
        label: 'Energie',
        units: {
            J: { label: 'Joule (J)', symbol: 'J', factor: 1 },
            kJ: { label: 'Kilojoule (kJ)', symbol: 'kJ', factor: 1000 },
            cal: { label: 'Kalorien (cal)', symbol: 'cal', factor: 4.184 },
            kWh: { label: 'Kilowattstunden (kWh)', symbol: 'kWh', factor: 3.6e6 },
            BTU: { label: 'BTU', symbol: 'BTU', factor: 1055.05585262 },
        },
    },
    power: {
        label: 'Leistung',
        units: {
            W: { label: 'Watt (W)', symbol: 'W', factor: 1 },
            kW: { label: 'Kilowatt (kW)', symbol: 'kW', factor: 1000 },
            PS: { label: 'Pferdestärke (PS)', symbol: 'PS', factor: 735.49875 },
        },
    },
    torque: {
        label: 'Drehmoment',
        units: {
            Nm: { label: 'Newtonmeter (Nm)', symbol: 'Nm', factor: 1 },
            kpm: { label: 'Kilopondmeter (kp·m)', symbol: 'kp·m', factor: 9.80665 },
            ftlb: { label: 'Foot-Pound (ft·lb)', symbol: 'ft·lb', factor: 1.3558179483314 },
        },
    },
} as const satisfies Record<string, UnitCategory>;

export type UnitCategoryName = keyof typeof UNIT_CATEGORIES;

export const UNIT_CATEGORY_NAMES = Object.keys(UNIT_CATEGORIES) as readonly UnitCategoryName[];

export function isUnitCategoryName(name: string): name is UnitCategoryName {
    return Object.hasOwn(UNIT_CATEGORIES, name);
}

export function getUnit(category: UnitCategoryName, name: string): Unit {
    const { units }: UnitCategory = UNIT_CATEGORIES[category];
    const unit = Object.hasOwn(units, name) ? units[name] : undefined;
    if (unit === undefined) throw new CalculatorError('input', 'Unbekannte Einheit');
    return unit;
}

export function convertUnit(
    value: number,
    category: UnitCategoryName,
    from: string,
    to: string,
): number {
    const source = getUnit(category, from);
    const target = getUnit(category, to);
    const { minimum }: UnitCategory = UNIT_CATEGORIES[category];

    const baseValue = (value + (source.offset ?? 0)) * source.factor;
    if (minimum !== undefined && baseValue < minimum) {
        throw new CalculatorError('domain', 'Temperatur unterhalb des absoluten Nullpunkts');
    }
    const result = from === to ? value : baseValue / target.factor - (target.offset ?? 0);
    if (!Number.isFinite(result)) {
        throw new CalculatorError('overflow', 'Ergebnis außerhalb des Bereichs');
    }
    return result;
}
