import { isSameDimension, type Dimension } from './dimension.ts';
import { parseUnit, type Unit } from './parse.ts';

export interface UnitChoice {
    /** Einheit in der Schreibweise von `parseUnit` */
    readonly unit: string;
    readonly name: string;
}

export interface UnitCategory {
    readonly id: string;
    readonly label: string;
    readonly units: readonly UnitChoice[];
    /** Vorauswahl beim Öffnen */
    readonly initial: readonly [from: string, to: string];
}

type Source = Readonly<Record<string, string>>;

function category(
    id: string,
    label: string,
    initial: readonly [string, string],
    units: Source,
): UnitCategory {
    return {
        id,
        label,
        initial,
        units: Object.entries(units).map(([unit, name]) => ({ unit, name })),
    };
}

export const UNIT_CATEGORIES: readonly UnitCategory[] = [
    category('length', 'Länge', ['m', 'km'], {
        nm: 'Nanometer',
        µm: 'Mikrometer',
        mm: 'Millimeter',
        cm: 'Zentimeter',
        dm: 'Dezimeter',
        m: 'Meter',
        km: 'Kilometer',
        in: 'Zoll',
        ft: 'Fuß',
        yd: 'Yard',
        mi: 'Meile',
        nmi: 'Seemeile',
        mil: 'Tausendstel Zoll',
        Å: 'Ångström',
        au: 'Astronomische Einheit',
        ly: 'Lichtjahr',
        pc: 'Parsec',
    }),
    category('area', 'Fläche', ['m²', 'ha'], {
        'mm²': 'Quadratmillimeter',
        'cm²': 'Quadratzentimeter',
        'm²': 'Quadratmeter',
        ar: 'Ar',
        ha: 'Hektar',
        'km²': 'Quadratkilometer',
        'in²': 'Quadratzoll',
        'ft²': 'Quadratfuß',
        'yd²': 'Quadratyard',
        ac: 'Acre',
        'mi²': 'Quadratmeile',
    }),
    category('volume', 'Volumen', ['l', 'm³'], {
        'mm³': 'Kubikmillimeter',
        ml: 'Milliliter',
        cl: 'Zentiliter',
        l: 'Liter',
        hl: 'Hektoliter',
        'm³': 'Kubikmeter',
        'in³': 'Kubikzoll',
        'ft³': 'Kubikfuß',
        tsp: 'Teelöffel (US)',
        tbsp: 'Esslöffel (US)',
        floz: 'Flüssigunze (US)',
        cup: 'Tasse (US)',
        pt: 'Pint (US)',
        qt: 'Quart (US)',
        gal: 'Gallone (US)',
        ptUK: 'Pint (UK)',
        galUK: 'Gallone (UK)',
        bbl: 'Barrel (Erdöl)',
    }),
    category('mass', 'Masse', ['kg', 'lb'], {
        µg: 'Mikrogramm',
        mg: 'Milligramm',
        g: 'Gramm',
        kg: 'Kilogramm',
        t: 'Tonne',
        gr: 'Grain',
        ct: 'Karat',
        oz: 'Unze',
        ozt: 'Feinunze',
        lb: 'Pfund',
        st: 'Stone',
        tn: 'Short ton (US)',
        lt: 'Long ton (UK)',
        u: 'Atomare Masseneinheit',
    }),
    category('temperature', 'Temperatur', ['°C', '°F'], {
        '°C': 'Celsius',
        K: 'Kelvin',
        '°F': 'Fahrenheit',
        '°R': 'Rankine',
    }),
    category('temperature-difference', 'Temperaturdifferenz', ['Δ°C', 'Δ°F'], {
        'Δ°C': 'Celsius',
        K: 'Kelvin',
        'Δ°F': 'Fahrenheit',
    }),
    category('time', 'Zeit', ['h', 'min'], {
        ns: 'Nanosekunde',
        µs: 'Mikrosekunde',
        ms: 'Millisekunde',
        s: 'Sekunde',
        min: 'Minute',
        h: 'Stunde',
        d: 'Tag',
        wk: 'Woche',
        a: 'Jahr (365.25 Tage)',
    }),
    category('speed', 'Geschwindigkeit', ['km/h', 'm/s'], {
        'm/s': 'Meter je Sekunde',
        'km/h': 'Kilometer je Stunde',
        mph: 'Meilen je Stunde',
        kn: 'Knoten',
        'ft/s': 'Fuß je Sekunde',
        c: 'Lichtgeschwindigkeit',
    }),
    category('acceleration', 'Beschleunigung', ['m/s²', 'gₙ'], {
        'm/s²': 'Meter je Quadratsekunde',
        gₙ: 'Normfallbeschleunigung',
        'ft/s²': 'Fuß je Quadratsekunde',
        'km/(h·s)': 'km/h je Sekunde',
    }),
    category('force', 'Kraft', ['N', 'kp'], {
        mN: 'Millinewton',
        N: 'Newton',
        kN: 'Kilonewton',
        MN: 'Meganewton',
        kp: 'Kilopond',
        lbf: 'Pound-force',
        dyn: 'Dyn',
    }),
    category('pressure', 'Druck', ['bar', 'psi'], {
        Pa: 'Pascal',
        hPa: 'Hektopascal',
        kPa: 'Kilopascal',
        MPa: 'Megapascal',
        mbar: 'Millibar',
        bar: 'Bar',
        atm: 'Physikalische Atmosphäre',
        at: 'Technische Atmosphäre',
        Torr: 'Torr',
        mmHg: 'Millimeter Quecksilbersäule',
        psi: 'Pfund je Quadratzoll',
    }),
    category('energy', 'Energie', ['kWh', 'MJ'], {
        J: 'Joule',
        kJ: 'Kilojoule',
        MJ: 'Megajoule',
        Wh: 'Wattstunde',
        kWh: 'Kilowattstunde',
        MWh: 'Megawattstunde',
        cal: 'Kalorie',
        kcal: 'Kilokalorie',
        eV: 'Elektronenvolt',
        BTU: 'British thermal unit',
        erg: 'Erg',
    }),
    category('power', 'Leistung', ['kW', 'PS'], {
        mW: 'Milliwatt',
        W: 'Watt',
        kW: 'Kilowatt',
        MW: 'Megawatt',
        PS: 'Pferdestärke',
        hp: 'Horsepower',
        'BTU/h': 'BTU je Stunde',
    }),
    category('torque', 'Drehmoment', ['N·m', 'lbf·ft'], {
        'N·cm': 'Newtonzentimeter',
        'N·m': 'Newtonmeter',
        'kN·m': 'Kilonewtonmeter',
        'kp·m': 'Kilopondmeter',
        'lbf·ft': 'Pound-force-foot',
        'lbf·in': 'Pound-force-inch',
    }),
    category('angle', 'Winkel', ['°', 'rad'], {
        '°': 'Grad',
        '′': 'Bogenminute',
        '″': 'Bogensekunde',
        rad: 'Radiant',
        mrad: 'Milliradiant',
        gon: 'Gon',
        U: 'Umdrehung',
    }),
    category('frequency', 'Frequenz', ['Hz', 'rpm'], {
        Hz: 'Hertz',
        kHz: 'Kilohertz',
        MHz: 'Megahertz',
        GHz: 'Gigahertz',
        rpm: 'Umdrehungen je Minute',
    }),
    category('data', 'Datenmenge', ['GB', 'GiB'], {
        bit: 'Bit',
        B: 'Byte',
        kB: 'Kilobyte, 10³',
        MB: 'Megabyte, 10⁶',
        GB: 'Gigabyte, 10⁹',
        TB: 'Terabyte, 10¹²',
        PB: 'Petabyte, 10¹⁵',
        KiB: 'Kibibyte, 2¹⁰',
        MiB: 'Mebibyte, 2²⁰',
        GiB: 'Gibibyte, 2³⁰',
        TiB: 'Tebibyte, 2⁴⁰',
    }),
    category('data-rate', 'Datenrate', ['Mbit/s', 'MB/s'], {
        'bit/s': 'Bit je Sekunde',
        'kbit/s': 'Kilobit je Sekunde',
        'Mbit/s': 'Megabit je Sekunde',
        'Gbit/s': 'Gigabit je Sekunde',
        'kB/s': 'Kilobyte je Sekunde',
        'MB/s': 'Megabyte je Sekunde',
        'GB/s': 'Gigabyte je Sekunde',
        'MiB/s': 'Mebibyte je Sekunde',
    }),
    category('consumption', 'Verbrauch', ['l/(100 km)', 'mi/gal'], {
        'l/(100 km)': 'Liter auf 100 km',
        'km/l': 'Kilometer je Liter',
        'mi/gal': 'Meilen je Gallone (US)',
        'mi/galUK': 'Meilen je Gallone (UK)',
    }),
    category('density', 'Dichte', ['g/cm³', 'kg/m³'], {
        'kg/m³': 'Kilogramm je Kubikmeter',
        'g/cm³': 'Gramm je Kubikzentimeter',
        'kg/l': 'Kilogramm je Liter',
        'g/l': 'Gramm je Liter',
        'lb/ft³': 'Pfund je Kubikfuß',
    }),
    category('flow', 'Volumenstrom', ['l/min', 'm³/h'], {
        'l/s': 'Liter je Sekunde',
        'l/min': 'Liter je Minute',
        'm³/h': 'Kubikmeter je Stunde',
        'm³/s': 'Kubikmeter je Sekunde',
        'gal/min': 'Gallonen je Minute (US)',
    }),
    category('charge', 'Elektrische Ladung', ['mAh', 'C'], {
        C: 'Coulomb',
        mC: 'Millicoulomb',
        mAh: 'Milliamperestunde',
        Ah: 'Amperestunde',
    }),
];

export function getCategory(id: string): UnitCategory | undefined {
    return UNIT_CATEGORIES.find((candidate) => candidate.id === id);
}

/** Kategorie, die eine Einheit als Auswahl anbietet; `preferred` gewinnt bei Mehrdeutigkeit. */
export function findCategory(unit: Unit, preferred?: UnitCategory): UnitCategory | undefined {
    const candidates = preferred === undefined ? UNIT_CATEGORIES : [preferred, ...UNIT_CATEGORIES];
    return candidates.find(({ units }) => units.some((choice) => choice.unit === unit.text));
}

/** Name der Größe, zum Beispiel „Geschwindigkeit“ für m/s */
export function nameOfDimension(dimension: Dimension): string | null {
    const match = UNIT_CATEGORIES.find(({ initial }) =>
        isSameDimension(parseUnit(initial[0]).dimension, dimension),
    );
    return match?.label ?? null;
}
