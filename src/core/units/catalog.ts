import { rational, type Rational } from '../exact/rational.ts';
import { UNIT_CATEGORIES } from './category-table.ts';
import { dimension, DIMENSIONLESS, type Dimension } from './dimension.ts';
import { factor, UNITY, type Factor } from './factor.ts';

/** Größen, die das SI als Zahl behandelt und die trotzdem nicht austauschbar sind */
export type Geometry = 'angle' | 'cycle' | 'solid' | 'turn';

export interface UnitDefinition {
    readonly symbol: string;
    readonly name: string;
    readonly dimension: Dimension;
    /** Größe in SI-Basiseinheiten */
    readonly factor: Factor;
    /** Nullpunkt gegenüber der Basiseinheit: Basiswert = (Wert + offset) · factor */
    readonly offset: Rational | null;
    readonly prefixes: 'binary' | 'none' | 'si';
    /** Gemessen statt festgelegt; der Faktor ist dann nur auf seine Stellen genau. */
    readonly isMeasured: boolean;
    /** Temperaturdifferenz im Unterschied zur Temperatur */
    readonly isDifference: boolean;
    /** Ebener Winkel, Schwingung (Hz), Umdrehung (rpm) oder Raumwinkel (lm = cd·sr) */
    readonly geometry: Geometry | null;
    /** Größe, die nur die Dimension mit anderen teilt: Energie- und Äquivalentdosis, Aktivität */
    readonly quantity: string | null;
}

// Reihenfolge der Exponenten: Masse, Länge, Zeit, Stromstärke, Temperatur, Stoffmenge, Licht, Daten
const MASS = dimension(1);
const LENGTH = dimension(0, 1);
const TIME = dimension(0, 0, 1);
const CURRENT = dimension(0, 0, 0, 1);
const TEMPERATURE = dimension(0, 0, 0, 0, 1);
const AMOUNT = dimension(0, 0, 0, 0, 0, 1);
const LUMINOUS = dimension(0, 0, 0, 0, 0, 0, 1);
const DATA = dimension(0, 0, 0, 0, 0, 0, 0, 1);
const AREA = dimension(0, 2);
const VOLUME = dimension(0, 3);
const SPEED = dimension(0, 1, -1);
const FREQUENCY = dimension(0, 0, -1);
const FORCE = dimension(1, 1, -2);
const PRESSURE = dimension(1, -1, -2);
const ENERGY = dimension(1, 2, -2);
const POWER = dimension(1, 2, -3);
const CHARGE = dimension(0, 0, 1, 1);

type Options = Partial<Omit<UnitDefinition, 'dimension' | 'factor' | 'name' | 'symbol'>> & {
    /** Weitere Schreibweisen; ab drei Buchstaben ohne Rücksicht auf Groß- und Kleinschreibung */
    readonly aliases?: readonly string[];
};

const definitions = new Map<string, UnitDefinition>();
const names = new Map<string, UnitDefinition>();

function define(
    symbol: string,
    name: string,
    size: Dimension,
    value: Factor | string,
    {
        aliases = [],
        offset = null,
        prefixes = 'none',
        isMeasured = false,
        isDifference = false,
        geometry = null,
        quantity = null,
    }: Options = {},
): void {
    const definition: UnitDefinition = {
        symbol,
        name,
        dimension: size,
        factor: typeof value === 'string' ? factor(value) : value,
        offset,
        prefixes,
        isMeasured,
        isDifference,
        geometry,
        quantity,
    };
    definitions.set(symbol, definition);
    for (const alias of [name, ...aliases]) {
        if (alias.length < 3) definitions.set(alias, definition);
        else names.set(alias.toLowerCase(), definition);
    }
}

const SI = { prefixes: 'si' } as const;
const DIFFERENCE = { isDifference: true } as const;
const ANGLE = { geometry: 'angle' } as const;
const SOLID = { ...SI, geometry: 'solid' } as const;

// --- Länge, Fläche, Volumen ---
define('m', 'Meter', LENGTH, '1', SI);
define('in', 'Zoll', LENGTH, '0.0254', { aliases: ['inch', '"'] });
define('mil', 'Tausendstel Zoll', LENGTH, '0.0000254', { aliases: ['thou'] });
define('ft', 'Fuß', LENGTH, '0.3048', { aliases: ['fuss', 'foot', 'feet', "'"] });
define('yd', 'Yard', LENGTH, '0.9144', { aliases: ['yards'] });
define('mi', 'Meile', LENGTH, '1609.344', { aliases: ['meilen', 'mile', 'miles'] });
define('nmi', 'Seemeile', LENGTH, '1852', { aliases: ['sm', 'seemeilen'] });
define('Å', 'Ångström', LENGTH, '1e-10', { aliases: ['angstrom'] });
define('au', 'Astronomische Einheit', LENGTH, '149597870700', { aliases: ['AE', 'AU'] });
define('ly', 'Lichtjahr', LENGTH, '9460730472580800', { aliases: ['Lj', 'lichtjahre'] });
// Aus dieser Entfernung erscheint eine Astronomische Einheit unter einer Bogensekunde.
define('pc', 'Parsec', LENGTH, factor('96939420213600000', -1), SI);
define('ar', 'Ar', AREA, '100');
define('ha', 'Hektar', AREA, '10000');
define('ac', 'Acre', AREA, '4046.8564224', { aliases: ['acres'] });
define('l', 'Liter', VOLUME, '0.001', { ...SI, aliases: ['L'] });
define('gal', 'Gallone (US)', VOLUME, '0.003785411784', { aliases: ['gallone', 'gallonen'] });
define('qt', 'Quart (US)', VOLUME, '0.000946352946');
define('pt', 'Pint (US)', VOLUME, '0.000473176473', { aliases: ['pint'] });
define('cup', 'Tasse (US)', VOLUME, '0.0002365882365', { aliases: ['cups'] });
define('floz', 'Flüssigunze (US)', VOLUME, '0.0000295735295625');
define('tbsp', 'Esslöffel (US)', VOLUME, '0.00001478676478125');
define('tsp', 'Teelöffel (US)', VOLUME, '0.00000492892159375');
define('galUK', 'Gallone (UK)', VOLUME, '0.00454609');
define('ptUK', 'Pint (UK)', VOLUME, '0.00056826125');
define('bbl', 'Barrel (Erdöl)', VOLUME, '0.158987294928', { aliases: ['barrel'] });

// --- Masse ---
define('g', 'Gramm', MASS, '0.001', SI);
define('t', 'Tonne', MASS, '1000', { ...SI, aliases: ['tonnen'] });
define('lb', 'Pfund', MASS, '0.45359237', { aliases: ['lbs', 'pound', 'pounds'] });
define('oz', 'Unze', MASS, '0.028349523125', { aliases: ['unzen', 'ounce'] });
define('ozt', 'Feinunze', MASS, '0.0311034768', { aliases: ['feinunzen'] });
define('gr', 'Grain', MASS, '0.00006479891');
define('st', 'Stone', MASS, '6.35029318');
define('tn', 'Short ton (US)', MASS, '907.18474');
define('lt', 'Long ton (UK)', MASS, '1016.0469088');
define('ct', 'Karat', MASS, '0.0002');
define('u', 'Atomare Masseneinheit', MASS, '1.66053906892e-27', {
    aliases: ['Da', 'dalton'],
    isMeasured: true,
});

// --- Zeit, Frequenz, Geschwindigkeit, Beschleunigung ---
define('s', 'Sekunde', TIME, '1', { ...SI, aliases: ['sekunden', 'sec'] });
define('min', 'Minute', TIME, '60', { aliases: ['minuten'] });
define('h', 'Stunde', TIME, '3600', { aliases: ['stunden', 'std'] });
define('d', 'Tag', TIME, '86400', { aliases: ['tage'] });
define('wk', 'Woche', TIME, '604800', { aliases: ['wochen'] });
define('a', 'Jahr (julianisch)', TIME, '31557600', { aliases: ['jahr', 'jahre', 'yr'] });
define('Hz', 'Hertz', FREQUENCY, '1', { ...SI, geometry: 'cycle', quantity: 'Frequenz' });
define('Bq', 'Becquerel', FREQUENCY, '1', { ...SI, quantity: 'Aktivität' });
define('rpm', 'Umdrehungen je Minute', FREQUENCY, '1/60', {
    geometry: 'turn',
    quantity: 'Frequenz',
});
define('mph', 'Meilen je Stunde', SPEED, '0.44704');
define('kn', 'Knoten', SPEED, '1852/3600');
define('c', 'Lichtgeschwindigkeit', SPEED, '299792458');
define('gₙ', 'Normfallbeschleunigung', dimension(0, 1, -2), '9.80665', { aliases: ['g0', 'gn'] });

// --- Temperatur ---
define('K', 'Kelvin', TEMPERATURE, '1', SI);
define('°C', 'Grad Celsius', TEMPERATURE, '1', {
    offset: rational(27_315n, 100n),
    aliases: ['℃', 'celsius', 'degC'],
});
define('°F', 'Grad Fahrenheit', TEMPERATURE, '5/9', {
    offset: rational(45_967n, 100n),
    aliases: ['℉', 'fahrenheit', 'degF'],
});
define('°R', 'Grad Rankine', TEMPERATURE, '5/9', { aliases: ['rankine'] });
define('Δ°C', 'Differenz in Grad Celsius', TEMPERATURE, '1', DIFFERENCE);
define('Δ°F', 'Differenz in Grad Fahrenheit', TEMPERATURE, '5/9', DIFFERENCE);

// --- Kraft, Druck, Energie, Leistung ---
define('N', 'Newton', FORCE, '1', SI);
define('kp', 'Kilopond', FORCE, '9.80665', { aliases: ['kgf'] });
define('lbf', 'Pound-force', FORCE, '4.4482216152605');
define('dyn', 'Dyn', FORCE, '0.00001');
define('Pa', 'Pascal', PRESSURE, '1', SI);
define('bar', 'Bar', PRESSURE, '100000', SI);
define('atm', 'Physikalische Atmosphäre', PRESSURE, '101325');
define('at', 'Technische Atmosphäre', PRESSURE, '98066.5');
define('Torr', 'Torr', PRESSURE, '101325/760');
define('mmHg', 'Millimeter Quecksilbersäule', PRESSURE, '133.322387415');
// lbf/in² mit exakt festgelegtem Pfund, Zoll und Normfallbeschleunigung
define('psi', 'Pfund je Quadratzoll', PRESSURE, '4.4482216152605/0.00064516');
define('J', 'Joule', ENERGY, '1', SI);
define('Wh', 'Wattstunde', ENERGY, '3600', SI);
define('cal', 'Kalorie (thermochemisch)', ENERGY, '4.184', { ...SI, aliases: ['kalorie'] });
define('eV', 'Elektronenvolt', ENERGY, '1.602176634e-19', SI);
define('BTU', 'British thermal unit (IT)', ENERGY, '1055.05585262');
define('erg', 'Erg', ENERGY, '1e-7');
define('W', 'Watt', POWER, '1', SI);
define('PS', 'Pferdestärke', POWER, '735.49875', { aliases: ['pferdestärken'] });
define('hp', 'Horsepower', POWER, '745.69987158227022');

// --- Winkel ---
define('rad', 'Radiant', DIMENSIONLESS, '1', { ...SI, ...ANGLE });
define('°', 'Grad', DIMENSIONLESS, factor('1/180', 1), { ...ANGLE, aliases: ['deg'] });
define('′', 'Bogenminute', DIMENSIONLESS, factor('1/10800', 1), { ...ANGLE, aliases: ['arcmin'] });
define('″', 'Bogensekunde', DIMENSIONLESS, factor('1/648000', 1), {
    ...ANGLE,
    aliases: ['arcsec'],
});
define('gon', 'Gon', DIMENSIONLESS, factor('1/200', 1), ANGLE);
define('U', 'Umdrehung', DIMENSIONLESS, factor('2', 1), {
    ...ANGLE,
    aliases: ['turn', 'umdrehungen'],
});
define('sr', 'Steradiant', DIMENSIONLESS, '1', SOLID);
define('%', 'Prozent', DIMENSIONLESS, '0.01');
define('‰', 'Promille', DIMENSIONLESS, '0.001');
define('ppm', 'Millionstel', DIMENSIONLESS, '0.000001');

// --- Elektrizität, Licht, Chemie, Strahlung ---
define('A', 'Ampere', CURRENT, '1', SI);
define('C', 'Coulomb', CHARGE, '1', SI);
define('Ah', 'Amperestunde', CHARGE, '3600', SI);
define('V', 'Volt', dimension(1, 2, -3, -1), '1', SI);
define('Ω', 'Ohm', dimension(1, 2, -3, -2), '1', SI);
define('S', 'Siemens', dimension(-1, -2, 3, 2), '1', SI);
define('F', 'Farad', dimension(-1, -2, 4, 2), '1', SI);
define('H', 'Henry', dimension(1, 2, -2, -2), '1', SI);
define('Wb', 'Weber', dimension(1, 2, -2, -1), '1', SI);
define('T', 'Tesla', dimension(1, 0, -2, -1), '1', SI);
define('G', 'Gauß', dimension(1, 0, -2, -1), '0.0001', { ...SI, aliases: ['gauss'] });
define('mol', 'Mol', AMOUNT, '1', SI);
define('kat', 'Katal', dimension(0, 0, -1, 0, 0, 1), '1', SI);
define('cd', 'Candela', LUMINOUS, '1', SI);
define('lm', 'Lumen', LUMINOUS, '1', SOLID);
define('lx', 'Lux', dimension(0, -2, 0, 0, 0, 0, 1), '1', SOLID);
define('Gy', 'Gray', dimension(0, 2, -2), '1', { ...SI, quantity: 'Energiedosis' });
define('Sv', 'Sievert', dimension(0, 2, -2), '1', { ...SI, quantity: 'Äquivalentdosis' });

// --- Daten ---
define('bit', 'Bit', DATA, '1', { prefixes: 'binary', aliases: ['bits', 'b'] });
define('B', 'Byte', DATA, '8', { prefixes: 'binary', aliases: ['bytes'] });

/** Alle Einheiten ohne Vorsatz, jede einmal */
export const UNITS: readonly UnitDefinition[] = [...new Set(definitions.values())];

// --- Vorsätze ---

export interface Prefix {
    readonly symbol: string;
    readonly name: string;
    readonly factor: Factor;
}

const decimal = (symbol: string, name: string, exponent: number): Prefix => ({
    symbol,
    name,
    factor: factor(`1e${exponent}`),
});
/** Bit und Byte haben nur Vielfache: Wer mbit schreibt, meint Mbit und nicht Tausendstel. */
const LARGE_PREFIXES: readonly Prefix[] = [
    decimal('Q', 'Quetta', 30),
    decimal('R', 'Ronna', 27),
    decimal('Y', 'Yotta', 24),
    decimal('Z', 'Zetta', 21),
    decimal('E', 'Exa', 18),
    decimal('P', 'Peta', 15),
    decimal('T', 'Tera', 12),
    decimal('G', 'Giga', 9),
    decimal('M', 'Mega', 6),
    decimal('k', 'Kilo', 3),
];
const SI_PREFIXES: readonly Prefix[] = [
    ...LARGE_PREFIXES,
    decimal('h', 'Hekto', 2),
    decimal('da', 'Deka', 1),
    decimal('d', 'Dezi', -1),
    decimal('c', 'Zenti', -2),
    decimal('m', 'Milli', -3),
    decimal('µ', 'Mikro', -6),
    decimal('n', 'Nano', -9),
    decimal('p', 'Piko', -12),
    decimal('f', 'Femto', -15),
    decimal('a', 'Atto', -18),
    decimal('z', 'Zepto', -21),
    decimal('y', 'Yokto', -24),
    decimal('r', 'Ronto', -27),
    decimal('q', 'Quekto', -30),
];
const BINARY_PREFIXES: readonly Prefix[] = (
    [
        ['Ki', 'Kibi'],
        ['Mi', 'Mebi'],
        ['Gi', 'Gibi'],
        ['Ti', 'Tebi'],
        ['Pi', 'Pebi'],
        ['Ei', 'Exbi'],
        ['Zi', 'Zebi'],
        ['Yi', 'Yobi'],
        ['Ri', 'Robi'],
        ['Qi', 'Quebi'],
    ] as const
).map(([symbol, name], index) => ({
    symbol,
    name,
    factor: { ratio: rational(1024n ** BigInt(index + 1)), pi: 0 },
}));

const NO_PREFIX: Prefix = { symbol: '', name: '', factor: UNITY };

export interface PrefixedUnit {
    readonly prefix: Prefix;
    readonly unit: UnitDefinition;
    /** Schreibweise, die `findUnit` wieder als dieselbe Einheit liest */
    readonly symbol: string;
}

const prefixesOf = ({ prefixes }: UnitDefinition): readonly Prefix[] => {
    if (prefixes === 'none') return [];
    return prefixes === 'binary' ? [...BINARY_PREFIXES, ...LARGE_PREFIXES] : SI_PREFIXES;
};

const findPlain = (source: string): UnitDefinition | undefined =>
    definitions.get(source) ?? names.get(source.toLowerCase());

/** Eine Zentitonne behält ihren Namen, denn ct ist das Karat. */
function attachPrefix(prefix: Prefix, unit: UnitDefinition): PrefixedUnit {
    const short = prefix.symbol + unit.symbol;
    const isTaken = prefix !== NO_PREFIX && findPlain(short) !== undefined;
    return { prefix, unit, symbol: isTaken ? prefix.name + unit.name.toLowerCase() : short };
}

/** Tastaturschreibweisen des Vorsatzes Mikro: griechisches My und `u` */
function readPrefix(source: string, prefix: Prefix): string | null {
    const spellings = prefix.symbol === 'µ' ? ['µ', 'μ', 'u'] : [prefix.symbol];
    const spelling = spellings.find((candidate) => source.startsWith(candidate));
    return spelling === undefined ? null : source.slice(spelling.length);
}

/**
 * Sucht eine Einheit. Eigene Zeichen haben Vorrang vor Zusammensetzungen: `min` ist die Minute und
 * nicht Milli-Zoll, `Pa` das Pascal und nicht das Peta-Jahr.
 */
export function findUnit(source: string): PrefixedUnit | null {
    const direct = findPlain(source);
    if (direct !== undefined) return attachPrefix(NO_PREFIX, direct);
    const name = source.toLowerCase();
    for (const prefix of [...BINARY_PREFIXES, ...SI_PREFIXES]) {
        const rest = readPrefix(source, prefix);
        // „Kilometer“ steht so in der Auswahl und muss deshalb auch lesbar sein.
        const prefixName = prefix.name.toLowerCase();
        const unit =
            (rest === null ? undefined : definitions.get(rest)) ??
            (name.startsWith(prefixName) ? names.get(name.slice(prefixName.length)) : undefined);
        if (unit !== undefined && prefixesOf(unit).includes(prefix)) {
            return attachPrefix(prefix, unit);
        }
    }
    return null;
}

/** Produkte, die ohne Malzeichen üblich sind; ein Vorsatz gehört zur ersten Einheit: kNm, mAs. */
const PRODUCTS = [
    ['N', 'm'],
    ['N', 'cm'],
    ['N', 'mm'],
    ['kp', 'm'],
    ['A', 's'],
    ['V', 's'],
    ['V', 'A'],
    ['W', 's'],
] as const;

const nameOf = ({ prefix, unit }: PrefixedUnit): string => (prefix.name + unit.name).toLowerCase();

/** `kNm` oder „Kilonewtonmeter“ */
function findProduct(source: string): readonly [PrefixedUnit, PrefixedUnit] | null {
    const name = source.toLowerCase();
    for (const [first, second] of PRODUCTS) {
        const [head, right] = [findUnit(first), findUnit(second)];
        if (head === null || right === null) continue;
        const isNamed = name.endsWith(nameOf(head) + nameOf(right));
        if (!isNamed && !source.endsWith(first + second)) continue;
        const left = findUnit(source.slice(0, -(isNamed ? nameOf(right) : second).length));
        if (left?.unit === head.unit) return [left, right];
    }
    return null;
}

/** „Quadratmeter“ und „Kubikzoll“: Name einer Einheit mit ihrem Exponenten */
function findPower(source: string): readonly [unit: PrefixedUnit, exponent: number] | null {
    const [, square, cube] = /^(?:quadrat(\p{L}{3,})|kubik(\p{L}{3,}))$/iu.exec(source) ?? [];
    const unit = findUnit(square ?? cube ?? '');
    return unit === null ? null : [unit, square === undefined ? 3 : 2];
}

/** Einheiten mit ihren Exponenten hinter einem einzelnen Wort: `km`, `Nm` oder „Quadratmeter“ */
export function findUnits(
    source: string,
): readonly (readonly [unit: PrefixedUnit, exponent: number])[] | null {
    const single = findUnit(source);
    if (single !== null) return [[single, 1]];
    const power = findPower(source);
    if (power !== null) return [power];
    return findProduct(source)?.map((unit) => [unit, 1] as const) ?? null;
}

/** Namen aus mehreren Wörtern oder mit Zusatz und die Einheit dazu */
const LONG_NAMES: readonly (readonly [name: string, unit: string])[] = [
    ...UNITS.map(({ name, symbol }) => [name, symbol] as const),
    ...UNIT_CATEGORIES.flatMap(({ units }) => units.map(({ name, unit }) => [name, unit] as const)),
].filter(([name]) => !/^\p{L}+$/u.test(name));

/**
 * Dieselben Namen klein geschrieben: „kilometer je stunde“, „gallone (uk)“. Sie stehen so in der
 * Auswahl und müssen deshalb auch lesbar sein.
 */
export const PHRASES: ReadonlyMap<string, string> = new Map(
    LONG_NAMES.map(([name, unit]) => [name.toLowerCase(), unit]),
);

const LISTED: ReadonlySet<string> = new Set(
    UNIT_CATEGORIES.flatMap(({ units }) => units.map(({ unit }) => unit)),
);

/** Alle Schreibweisen mit und ohne Vorsatz, geordnet nach ihrer Kleinschreibung */
const SPELLINGS: ReadonlyMap<string, readonly string[]> = UNITS.flatMap((unit) =>
    [NO_PREFIX, ...prefixesOf(unit)].map((prefix) => attachPrefix(prefix, unit).symbol),
).reduce((groups, symbol) => {
    const key = symbol.toLowerCase();
    return groups.set(key, [...(groups.get(key) ?? []), symbol]);
}, new Map<string, string[]>());

/**
 * Bekannte Schreibweisen, die sich nur in Groß- und Kleinschreibung unterscheiden. Gebräuchliche
 * Einheiten gehen vor: Hinter MM steckt eher mm als Mm.
 */
export function findSimilar(source: string): readonly string[] {
    const matches = SPELLINGS.get(source.toLowerCase()) ?? [];
    const changes = (candidate: string): number =>
        Array.from(candidate).filter((letter, index) => letter !== source.charAt(index)).length;
    const rank = (candidate: string): number =>
        changes(candidate) + (LISTED.has(candidate) ? 0 : source.length);
    return matches.toSorted((a, b) => rank(a) - rank(b));
}

/** Vorschlag zu einer unbekannten Schreibweise, etwa `km` zu KM */
export function suggestUnit(source: string): string | null {
    const [best = null] = findSimilar(source);
    // b ist das Bit, gemeint ist oft das Byte: Ein einzelner Vorschlag läge leicht um 8 daneben.
    const isByte = best?.endsWith('B') === true && source.endsWith('b');
    if (isByte) return `${best.slice(0, -1)}bit oder ${best}`;
    // Ein Esslöffel ist je nach Land verschieden groß; die Auswahl kennt den aus den USA.
    const start = `${source.toLowerCase()} (`;
    return best ?? LONG_NAMES.find(([name]) => name.toLowerCase().startsWith(start))?.[0] ?? null;
}
