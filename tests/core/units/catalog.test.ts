import { describe, expect, it } from 'vitest';
import {
    divide,
    multiply,
    ONE,
    parseRational,
    type Rational,
} from '../../../src/core/exact/rational.ts';
import { findUnit, suggestUnit, UNITS } from '../../../src/core/units/catalog.ts';
import { UNIT_CATEGORIES } from '../../../src/core/units/categories.ts';
import { writeBaseUnits } from '../../../src/core/units/dimension.ts';
import { parseUnit } from '../../../src/core/units/parse.ts';
import { messageOf } from '../messages.ts';

const INCH = '0.0254';
const POUND = '0.45359237';
const GRAVITY = '9.80665';
const US_GALLON = [INCH, INCH, INCH, '231'] as const;

/**
 * Jede Einheit in SI-Basiseinheiten, als Produkt aus ihrer Definition und nicht aus dem Verzeichnis:
 * SI-Broschüre (9. Auflage), Yard-und-Pfund-Abkommen von 1959, NIST SP 811, IAU 2012 (au) und 2015
 * (pc), CODATA 2022 (u). „π“ und „1/π“ stehen für die Kreiszahl.
 */
const DEFINITIONS: Readonly<Record<string, readonly [base: string, ...factors: string[]]>> = {
    // Länge
    m: ['m', '1'],
    in: ['m', INCH],
    mil: ['m', INCH, '1/1000'],
    ft: ['m', INCH, '12'],
    yd: ['m', INCH, '36'],
    mi: ['m', INCH, '12', '5280'],
    nmi: ['m', '1852'],
    Å: ['m', '1/10000000000'],
    au: ['m', '149597870700'],
    ly: ['m', '299792458', '365.25', '86400'],
    pc: ['m', '149597870700', '648000', '1/π'],
    // Fläche und Volumen
    ar: ['m²', '100'],
    ha: ['m²', '10000'],
    ac: ['m²', INCH, INCH, '144', '43560'],
    l: ['m³', '1/1000'],
    gal: ['m³', ...US_GALLON],
    qt: ['m³', ...US_GALLON, '1/4'],
    pt: ['m³', ...US_GALLON, '1/8'],
    cup: ['m³', ...US_GALLON, '1/16'],
    floz: ['m³', ...US_GALLON, '1/128'],
    tbsp: ['m³', ...US_GALLON, '1/256'],
    tsp: ['m³', ...US_GALLON, '1/768'],
    galUK: ['m³', '4.54609', '1/1000'],
    ptUK: ['m³', '4.54609', '1/8000'],
    bbl: ['m³', ...US_GALLON, '42'],
    // Masse
    g: ['kg', '1/1000'],
    t: ['kg', '1000'],
    lb: ['kg', POUND],
    oz: ['kg', POUND, '1/16'],
    ozt: ['kg', POUND, '480/7000'],
    gr: ['kg', POUND, '1/7000'],
    st: ['kg', POUND, '14'],
    tn: ['kg', POUND, '2000'],
    lt: ['kg', POUND, '2240'],
    ct: ['kg', '1/5000'],
    u: ['kg', '1.66053906892E-27'],
    // Zeit, Frequenz, Geschwindigkeit, Beschleunigung
    s: ['s', '1'],
    min: ['s', '60'],
    h: ['s', '60', '60'],
    d: ['s', '24', '3600'],
    wk: ['s', '7', '24', '3600'],
    a: ['s', '365.25', '24', '3600'],
    Hz: ['s⁻¹', '1'],
    Bq: ['s⁻¹', '1'],
    rpm: ['s⁻¹', '1/60'],
    mph: ['m·s⁻¹', INCH, '12', '5280/3600'],
    kn: ['m·s⁻¹', '1852/3600'],
    c: ['m·s⁻¹', '299792458'],
    gₙ: ['m·s⁻²', GRAVITY],
    // Temperatur
    K: ['K', '1'],
    '°C': ['K', '1'],
    '°F': ['K', '5/9'],
    '°R': ['K', '5/9'],
    'Δ°C': ['K', '1'],
    'Δ°F': ['K', '5/9'],
    // Kraft, Druck, Energie, Leistung
    N: ['kg·m·s⁻²', '1'],
    kp: ['kg·m·s⁻²', GRAVITY],
    lbf: ['kg·m·s⁻²', POUND, GRAVITY],
    dyn: ['kg·m·s⁻²', '1/100000'],
    Pa: ['kg·m⁻¹·s⁻²', '1'],
    bar: ['kg·m⁻¹·s⁻²', '100000'],
    atm: ['kg·m⁻¹·s⁻²', '101325'],
    at: ['kg·m⁻¹·s⁻²', GRAVITY, '10000'],
    Torr: ['kg·m⁻¹·s⁻²', '101325/760'],
    mmHg: ['kg·m⁻¹·s⁻²', '13595.1', GRAVITY, '1/1000'],
    psi: ['kg·m⁻¹·s⁻²', POUND, GRAVITY, '10000/254', '10000/254'],
    J: ['kg·m²·s⁻²', '1'],
    Wh: ['kg·m²·s⁻²', '3600'],
    cal: ['kg·m²·s⁻²', '4.184'],
    eV: ['kg·m²·s⁻²', '1.602176634E-19'],
    BTU: ['kg·m²·s⁻²', '4.1868', '1000', POUND, '5/9'],
    erg: ['kg·m²·s⁻²', '1/10000000'],
    W: ['kg·m²·s⁻³', '1'],
    PS: ['kg·m²·s⁻³', '75', GRAVITY],
    hp: ['kg·m²·s⁻³', '550', INCH, '12', POUND, GRAVITY],
    // Winkel und Verhältnisse
    rad: ['1', '1'],
    '°': ['1', '1/180', 'π'],
    '′': ['1', '1/180', '1/60', 'π'],
    '″': ['1', '1/180', '1/3600', 'π'],
    gon: ['1', '1/200', 'π'],
    U: ['1', '2', 'π'],
    sr: ['1', '1'],
    '%': ['1', '1/100'],
    '‰': ['1', '1/1000'],
    ppm: ['1', '1/1000000'],
    // Elektrizität, Licht, Chemie, Strahlung
    A: ['A', '1'],
    C: ['s·A', '1'],
    Ah: ['s·A', '3600'],
    V: ['kg·m²·s⁻³·A⁻¹', '1'],
    Ω: ['kg·m²·s⁻³·A⁻²', '1'],
    S: ['kg⁻¹·m⁻²·s³·A²', '1'],
    F: ['kg⁻¹·m⁻²·s⁴·A²', '1'],
    H: ['kg·m²·s⁻²·A⁻²', '1'],
    Wb: ['kg·m²·s⁻²·A⁻¹', '1'],
    T: ['kg·s⁻²·A⁻¹', '1'],
    G: ['kg·s⁻²·A⁻¹', '1/10000'],
    mol: ['mol', '1'],
    kat: ['s⁻¹·mol', '1'],
    cd: ['cd', '1'],
    lm: ['cd', '1'],
    lx: ['m⁻²·cd', '1'],
    Gy: ['m²·s⁻²', '1'],
    Sv: ['m²·s⁻²', '1'],
    // Daten
    bit: ['bit', '1'],
    B: ['bit', '8'],
};

interface Traits {
    readonly offset: string | null;
    readonly isDifference: boolean;
    readonly isMeasured: boolean;
    readonly geometry: string | null;
    readonly quantity: string | null;
}

/** Merkmale, die nur wenige Einheiten haben; bei allen anderen gilt der Vorgabewert. */
const TRAITS: Readonly<Record<string, Partial<Traits>>> = {
    '°C': { offset: '273.15' },
    '°F': { offset: '459.67' },
    'Δ°C': { isDifference: true },
    'Δ°F': { isDifference: true },
    u: { isMeasured: true },
    rad: { geometry: 'angle' },
    '°': { geometry: 'angle' },
    '′': { geometry: 'angle' },
    '″': { geometry: 'angle' },
    gon: { geometry: 'angle' },
    U: { geometry: 'angle' },
    sr: { geometry: 'solid' },
    lm: { geometry: 'solid' },
    lx: { geometry: 'solid' },
    Hz: { geometry: 'cycle', quantity: 'Frequenz' },
    rpm: { geometry: 'turn', quantity: 'Frequenz' },
    Bq: { quantity: 'Aktivität' },
    Gy: { quantity: 'Energiedosis' },
    Sv: { quantity: 'Äquivalentdosis' },
};
const NO_TRAITS: Traits = {
    offset: null,
    isDifference: false,
    isMeasured: false,
    geometry: null,
    quantity: null,
};

/** SI-Broschüre, Tabelle 7 */
const SI_PREFIXES: readonly (readonly [symbol: string, name: string, exponent: number])[] = [
    ['Q', 'Quetta', 30],
    ['R', 'Ronna', 27],
    ['Y', 'Yotta', 24],
    ['Z', 'Zetta', 21],
    ['E', 'Exa', 18],
    ['P', 'Peta', 15],
    ['T', 'Tera', 12],
    ['G', 'Giga', 9],
    ['M', 'Mega', 6],
    ['k', 'Kilo', 3],
    ['h', 'Hekto', 2],
    ['da', 'Deka', 1],
    ['d', 'Dezi', -1],
    ['c', 'Zenti', -2],
    ['m', 'Milli', -3],
    ['µ', 'Mikro', -6],
    ['n', 'Nano', -9],
    ['p', 'Piko', -12],
    ['f', 'Femto', -15],
    ['a', 'Atto', -18],
    ['z', 'Zepto', -21],
    ['y', 'Yokto', -24],
    ['r', 'Ronto', -27],
    ['q', 'Quekto', -30],
];
/** IEC 80000-13; Robi und Quebi sind die beiden jüngsten. */
const BINARY_PREFIXES: readonly (readonly [symbol: string, name: string])[] = [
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
];
const PREFIXES = [...SI_PREFIXES, ...BINARY_PREFIXES];

const read = (source: string): Rational => {
    const [n, d] = source.split('/').map((part) => parseRational(part));
    if (n === undefined || n === null || d === null) throw new Error(source);
    return d === undefined ? n : divide(n, d);
};
const readable = (source: string): boolean => messageOf(() => parseUnit(source)) === '';

describe('Einheitenverzeichnis', () => {
    it('ist hier vollständig nachgeschlagen', () => {
        expect(UNITS.map(({ symbol }) => symbol).sort()).toEqual(Object.keys(DEFINITIONS).sort());
        for (const symbol of Object.keys(TRAITS)) expect(DEFINITIONS).toHaveProperty([symbol]);
    });

    it.each(Object.entries(DEFINITIONS))('%s ist so groß wie seine Definition', (symbol, entry) => {
        const [base, ...factors] = entry;
        const unit = findUnit(symbol)?.unit;
        const ratio = factors
            .filter((part) => !part.includes('π'))
            .reduce((size, part) => multiply(size, read(part)), ONE);
        const pi = factors.includes('π') ? 1 : factors.includes('1/π') ? -1 : 0;
        expect(unit?.symbol).toBe(symbol);
        expect(unit?.factor).toEqual({ ratio, pi });
        expect(writeBaseUnits(unit?.dimension ?? [])).toBe(base);
        const { offset, ...traits } = { ...NO_TRAITS, ...TRAITS[symbol] };
        expect(unit).toMatchObject(traits);
        expect(unit?.offset).toEqual(offset === null ? null : read(offset));
    });

    it.each(SI_PREFIXES)('Vorsatz %s (%s) ist 10^%d', (symbol, name, exponent) => {
        const size = read(`1E${exponent}`);
        for (const source of [`${symbol}W`, `${name}watt`]) {
            const found = findUnit(source);
            expect(found?.unit.symbol).toBe('W');
            expect(found?.prefix).toEqual({ symbol, name, factor: { ratio: size, pi: 0 } });
        }
    });

    it('zählt Binärvorsätze in Potenzen von 1024', () => {
        for (const [index, [symbol, name]] of BINARY_PREFIXES.entries()) {
            const size = { n: 1024n ** BigInt(index + 1), d: 1n };
            for (const source of [`${symbol}B`, `${symbol}bit`, `${name}byte`]) {
                expect(findUnit(source)?.prefix.factor).toEqual({ ratio: size, pi: 0 });
            }
        }
    });

    it('teilt Bit und Byte nicht: mbit ist ein vertipptes Mbit', () => {
        for (const [symbol, name, exponent] of SI_PREFIXES) {
            // „dbit“ und „cB“ gibt es nicht; ein Bit ist die kleinste Einheit.
            const isLarge = exponent >= 3;
            for (const source of [`${symbol}bit`, `${symbol}B`, `${name}byte`]) {
                expect([source, readable(source)]).toEqual([source, isLarge]);
            }
        }
    });
});

describe('Namen und Zeichen', () => {
    it('liest jede Zusammensetzung aus Vorsatz und Einheit so wieder ein, wie sie geschrieben wird', () => {
        let count = 0;
        for (const { symbol, name } of UNITS) {
            const sources = PREFIXES.flatMap(([short, long]) => [
                short + symbol,
                long + name.toLowerCase(),
            ]);
            for (const source of [symbol, name, ...sources].filter(readable)) {
                const unit = parseUnit(source);
                const again = parseUnit(unit.text);
                expect([source, again.text]).toEqual([source, unit.text]);
                expect([source, again.factor]).toEqual([source, unit.factor]);
                expect(again.dimension).toEqual(unit.dimension);
                count += 1;
            }
        }
        expect(count).toBeGreaterThan(1500);
    });

    it.each([
        ['Kilotonne', 'kt', 'kg', '1E6'],
        ['Zentitonne', 'Zentitonne', 'kg', '10'],
        ['Femtotonnen', 'Femtotonne', 'kg', '1E-12'],
        ['Gigaradiant', 'Gigaradiant', '1', '1E9'],
        ['Petasiemens', 'Petasiemens', 'kg⁻¹·m⁻²·s³·A²', '1E15'],
    ])('schreibt %s als %s', (source, expected, base, size) => {
        const unit = parseUnit(source);
        expect(unit.text).toBe(expected);
        expect(writeBaseUnits(unit.dimension)).toBe(base);
        expect(unit.factor.ratio).toEqual(read(size));
    });

    it('liest jeden Namen der Auswahl als seine Einheit', () => {
        for (const { id, units } of UNIT_CATEGORIES) {
            // Dort heißt die Differenz kurz „Celsius“; die Größe entscheidet, was gemeint ist.
            if (id === 'temperature-difference') continue;
            for (const { name, unit } of units) {
                for (const source of [name, name.toLowerCase(), name.replace(' je ', ' pro ')]) {
                    expect([source, parseUnit(source).text]).toEqual([source, unit]);
                }
            }
        }
    });

    it('liest ausgeschriebene Zusammensetzungen wie dieselben aus Zeichen', () => {
        const words = [
            ['Meter', 'm'],
            ['Kilometer', 'km'],
            ['Kubikmeter', 'm³'],
            ['Liter', 'l'],
            ['Sekunde', 's'],
            ['Quadratsekunde', 's²'],
            ['Stunde', 'h'],
            ['Gramm', 'g'],
            ['Bit', 'bit'],
        ] as const;
        const operators = [
            [' je ', '/'],
            [' pro ', '/'],
            ['/', '/'],
            ['·', '·'],
            [' ', '·'],
        ] as const;
        const textsOf = (at: 0 | 1): string[] =>
            words.flatMap((a) =>
                words.flatMap((b) =>
                    words.flatMap((c) =>
                        operators.flatMap((first) =>
                            operators.map(
                                (second) => a[at] + first[at] + b[at] + second[at] + c[at],
                            ),
                        ),
                    ),
                ),
            );
        const symbols = textsOf(1);
        const different = textsOf(0).filter(
            (name, index) => parseUnit(name).text !== parseUnit(symbols[index] ?? '').text,
        );
        expect(symbols).toHaveLength(9 ** 3 * 25);
        expect(different).toEqual([]);
    });

    it('liest jeden Namen des Verzeichnisses als seine Einheit', () => {
        for (const { name, symbol } of UNITS) {
            expect([name, parseUnit(name).text]).toEqual([name, symbol]);
        }
    });

    it('schlägt nur vor, was dann auch so gelesen wird', () => {
        let count = 0;
        for (const { symbol } of UNITS) {
            for (const prefix of ['', ...PREFIXES.map(([short]) => short)]) {
                const plain = prefix + symbol;
                for (const source of [plain, plain.toLowerCase(), plain.toUpperCase()]) {
                    for (const suggestion of suggestUnit(source)?.split(' oder ') ?? []) {
                        expect(parseUnit(suggestion).text).toBe(suggestion);
                        expect(suggestion.toLowerCase()).toMatch(
                            new RegExp(`^${source.toLowerCase()}(it)?$`),
                        );
                        count += 1;
                    }
                }
            }
        }
        expect(count).toBeGreaterThan(3000);
    });

    it('nennt zu mb und gb auch das Bit, denn b ist hier das Bit', () => {
        expect(['mb', 'gb', 'Kb', 'gib', 'mbit', 'MBit', 'KB', 'mB'].map(suggestUnit)).toEqual([
            'Mbit oder MB',
            'Gbit oder GB',
            'kbit oder kB',
            'Gibit oder GiB',
            'Mbit',
            'Mbit',
            'kB',
            'MB',
        ]);
        expect(messageOf(() => parseUnit('mb/s'))).toBe(
            'Unbekannte Einheit: mb. Meintest du Mbit oder MB?',
        );
    });
});
