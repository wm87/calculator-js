import { describe, expect, it } from 'vitest';
import { integrateBetween, type DefiniteResult } from '../../../src/core/calculus/definite.ts';
import { toText } from '../../../src/core/calculus/notation.ts';
import { reportIntegral } from '../../../src/core/calculus/reports.ts';
import { bound, term } from './arbitrary.ts';

/*
 * Sollwerte aus einer zusammengesetzten Gauß-Legendre-Rechnung mit gleichwertigen Schreibweisen, in
 * denen nichts überläuft und sich nichts aufhebt: √(1 + e^(−2x²)) statt √(1 + e^(2x²))/e^(x²).
 */

const integrate = (source: string, from: string, to: string): DefiniteResult =>
    integrateBetween(term(source), bound(from), bound(to), null);

/** Relativ zum Wert; darunter liegen die Rundungsfehler der Sollwerte. */
const ROUNDING = 1e-14;

/** Fehlerschätzung oder halbe Breite der bewiesenen Einschließung */
function uncertaintyOf({ error, enclosure }: Extract<DefiniteResult, { type: 'value' }>): number {
    return error ?? (enclosure === null ? 0 : 0.5 * (enclosure.high - enclosure.low));
}

function expectAccurate(source: string, from: string, to: string, expected: number): void {
    const result = integrate(source, from, to);
    if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
    const error = uncertaintyOf(result);
    const tolerance = error + ROUNDING * Math.abs(expected);
    expect(Math.abs(result.value - expected)).toBeLessThanOrEqual(tolerance);
    expect(error).toBeLessThan(1e-8 * Math.abs(expected));
}

describe('Werte der Integrale', () => {
    it.each([
        ['sin(e^(-10x²))/(e^(-10x²)·(1+x²))', '0', '20', 1.489_711_976_139_338_3],
        ['e^x·sin(e^(-x))/(1+x²)', '0', '∞', 1.506_171_491_235_177_6],
        ['e^x·tan(e^(-x))/(1+x²)', '0', '∞', 1.746_945_854_442_868_2],
        ['e^x·erf(e^(-x))/(1+x²)', '0', '∞', 1.644_513_589_025_912],
        ['e^x·erf(e^(-x))·e^(-x/100)', '0', '3000', 112.675_033_890_374_93],
    ])('winzige Argumente: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['x^x·(1+x·e^1000/cosh(1000))', '0', '1', 1.589_499_399_555_168],
        ['erf(x)·(1+√x·e^800/sinh(800))', '0', '1', 1.250_872_167_070_830_7],
        ['erf(x)/(1+x³·e^800/cosh(800))', '0', '1', 0.310_735_800_371_197_5],
    ])('große Konstanten: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['1/(1+(x/365)^200)', '0', '730', 365.015_010_455_454_96],
        ['1/(1+(x/50)^200)', '0', '100', 50.002_056_226_774_656],
        ['1/(1+(x/100)^300)', '100', '1000', 0.231_966_263_224_865_66],
        ['x/(2+(x/50)^250)', '25', '500', 472.291_530_859_336_8],
        ['(x/(x+1))^250·Si(x)', '0', '2000', 2135.620_219_609_372],
    ])('Stufen: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // Außerhalb des Tals ist der Integrand 1, im Tal −1: Es fehlt seine doppelte Breite. An den Stufen
    // hebt sich auf, was fehlt, denn erf und tanh sind ungerade.
    it.each([
        ['erf(1000(x-7))·erf(300(x-5))', '0', '100', 96],
        ['erf(20(x-210.3))·erf(40(x-213.6))', '0', '300', 293.4],
        ['erf(14(x-61.3))·erf(33(x-66.2))', '0', '300', 290.2],
        ['tanh(300(x-32.2))·tanh(300(x-32.4))', '0', '100', 99.6],
        // Drei Stufen: −1 bis 178,4, dann 1 bis 185,7, −1 bis 626,1 und zuletzt 1
        ['tanh(670(x-178.4))·tanh(456(x-185.7))·tanh(675(x-626.1))', '0', '1000', -237.6],
        ['x²·erf(1190(x-97.394))·erf(766(x-97.496))', '1', '101', 341_496.245_341_980_6],
        ['erf(300(x-1.01))²·√(1+x)', '0', '10', 23.647_707_153_035_71],
        ['tanh(100(x-41.3))²/(1+√x/10)', '0', '100', 61.358_388_445_388_12],
        ['erf(200(x-20))·tanh(50(x-21))/(1+x²)', '0', '∞', 1.566_045_809_522_439],
        ['erf(100(x-50))·tanh(30(x-50.5))·e^(-x/10)', '0', '∞', 9.993_428_280_973_937],
        ['tanh(20(x-42.4))·tanh(500(x-42.7))·e^(-x/30)', '0', '∞', 29.854_712_269_497_28],
    ])('Tal zwischen zwei Stufen: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // Gern steht eine Stufe auf einem runden Bruchteil des Bereichs. Ein Teilpunkt genau dort sähe auf
    // beiden Seiten nur konstante Werte.
    it.each([
        ['(1+erf(5600(x-2.5)))²·cos(x/10)', '0', '10', 23.762_404_922_830_29],
        ['erf(1000(x-25))·√(1+x/100)', '0', '100', 68.889_476_855_860_8],
        ['√(1+x)·erf(5000(x-3))', '0', '12', 21.248_111_049_021_24],
        ['(1+tanh(1000(x-25)))²·√(1+x)', '0', '100', 2353.224_282_812_468],
    ])('Stufe auf runder Stelle: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        // Im Argument steht mehr als eine lineare Funktion.
        ['erf(90(x²-400))·erf(90(x²-403))/(1+x²)', '0', '∞', 1.570_424_349_551_589],
        ['tanh(500(√x-5))·tanh(500(√x-5.03))/(1+x²)', '0', '∞', 1.569_846_399_326_885],
        // An der Stelle selbst verschwindet auch die Ableitung des Arguments.
        ['erf((300(x-32.2))³)²/(1+x²)', '0', '∞', 1.570_790_578_840_135],
        ['(1-2e^(-(300(x-32.2))^4))/(1+x²)', '0', '∞', 1.570_784_682_064_984],
        // 160 Glocken, von denen eine Suche nach Spitzen nur die ersten zeigt
        ['e^(-10000·sin(5x)²)/(1+x)', '0', '100', 0.026_228_102_310_822],
    ])('abgelesene Stellen: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // Um x = 0 ändert sich hier lange nichts, und dann fällt der Integrand auf einem Hundertstel ab. Den
    // ersten Wert liefert auch 3·Γ(1/2 + 1/6000)/√π, den dritten 2·Γ(1 + 1/2000).
    it.each([
        ['1-erf((x/3)^3000)', '0', '1000', 2.999_018_611_120_507],
        ['1-erf(x^150)', '0', '50', 0.993_503_473_038_622],
        ['e^(-x^1000)/√x', '0', '50', 1.999_423_278_636_348_8],
        ['e^(-x^500)·erf(x)', '0', '100', 0.485_097_084_948_862_8],
        ['e^(-(x-5)^500)·erf(x)', '0', '50', 1.997_699_033_495_147_4],
        ['e^(-((x-3)/2)^500)·erf(x)·x', '0', '50', 11.922_100_022_092_89],
        ['√(x^1000+1)/(1+x^500)·erf(x)', '0', '100', 99.433_945_322_758_55],
        ['arctan((2x)^2000)·erf(x-1)', '0', '10', 13.038_173_089_196_764],
    ])('steile Flanken: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['tanh(1000(x-3)²+1)/(1+x²)', '0', '∞', 1.569_816_005_500_562],
        ['erf((200(x-37.3))²+1/2)/(1+x²)', '0', '∞', 1.570_794_306_034_305],
        ['tanh((100(x-3))²+1/2)·erf(x)', '0', '10', 9.428_440_399_950_729],
        ['tanh((20(x-50))²+1/2)·erf(x)', '0', '100', 99.398_959_519_460_87],
        ['erf((20(x-50))²+1/2)·erf(x)', '0', '100', 99.407_675_569_099_11],
    ])(
        'Delle, wo das Argument nicht null wird: ∫ %s von %s bis %s',
        (source, from, to, expected) => {
            expectAccurate(source, from, to, expected);
        },
    );

    it.each([
        ['ln(2-1/(1+(x-3)²)^10000)·erf(x)', '0', '10', 6.529_330_314_581_128],
        ['ln(2-1/(1+(x-2.77)²)^50000)·erf(x)', '0', '10', 6.535_452_929_671_015],
        [
            'e^(-1/(1+(x-3.32)²)^50000)·ln(2-(1+(x-3.82)²)^(-50000))·erf(x)',
            '0',
            '5',
            3.065_732_806_084_107_6,
        ],
        // Zwischen den Glocken hat das Stück an beiden Rändern eine, an der sich fast alles aufhebt.
        [
            'ln(2-1/(1+(x-2.5)²)^10000)·ln(2-1/(1+(x-2.9)²)^10000)·erf(x)',
            '0',
            '5',
            2.115_848_276_308_341_7,
        ],
    ])('Glocken aus hohen Potenzen: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // Zähler und Nenner überschreiten beide den Bereich, in dem ihre Schranken etwas aussagen.
    it.each([
        ['x^1000/(1+x^1000)·√(x+1)', '0', '10', 22.436_294_138_242_236],
        ['(1-x^1000)/(1+x^1000)/√x', '0', '10', -2.324_553_675_402_218_5],
        ['x^1000/(1+x^1000)·erf(x)', '0', '10', 8.949_743_389_329_043],
        ['(1-x^1000)/(1+x^1000)·erf(x)', '0', '10', -8.463_676_362_205_844],
        ['x^5000/(1+x^5000)·erf(2x)', '0', '100', 98.999_510_920_433_27],
        ['(1-(x/30)^5001)/(1+(x/30)^5001)·erf(x)', '0', '100', -40.564_185_637_284_47],
    ])('Quotienten hoher Potenzen: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // Rechts der Stufe ist 1 − erf(u) als Gleitkommazahl 0; nachzurechnen lohnt es dort nicht.
    it.each([
        ['(1-erf(1000(x-0.5)))/(1+e^(2000(x-1.7)))/cosh(x)', '-∞', '10', 4.102_354_606_950_237],
        ['(1-erf(100(x-20)))·√(1+x)/(1+e^(50(x-60)))', '0', '100', 126.978_791_580_878],
        ['(1-erf(100(x-0.03)))·x/(1+e^(-10(x-1.56)))', '0', '10', 1.997_798_041_581_739e-10],
        [
            '(1-erf(20(x-2.5)))·erf(50(x-4.5))·arctan(10(x-4.3))/(1+x²)',
            '0',
            '5',
            3.667_623_961_776_121_7,
        ],
        ['(1-erf(100(x-1.005)))·tanh(1000(x-10.9))·(x²+1)', '1', '11', -0.024_129_458_181_628_96],
    ])('verschwindender Rest von erf: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['(1+tanh(500(x-3.9)))/√x', '0', '10', 4.749_743_790_996_554],
        ['sin(5x)·(1-tanh(5(x-20)))·(x²+1)', '0', '100', -95.904_487_482_644_58],
        ['(1-tanh(5(x-1)))/(1+e^(-100(x-5)))·(2+sin(3x))', '0', '5', 1.788_171_389_873_188_4e-19],
    ])('verschwindender Rest von tanh: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    // 1 − tanh x = 2/(1 + e^(2x)); die Reihe davon ergibt π²/24 und 3ζ(3)/8.
    it.each([
        ['x·(1-tanh(x))', '0', '∞', Math.PI ** 2 / 24],
        ['x²·(1-tanh(x))', '0', '∞', (3 * 1.202_056_903_159_594) / 8],
        ['(1-tanh(x))·cos(x)', '0', '∞', 0.516_127_717_919_831],
        ['x·(1-tanh(80(x-3)))', '0', '10', 9 + Math.PI ** 2 / (12 * 80 ** 2)],
        ['(1+tanh(100(x-3.9)))/√x', '0', '10', 4.749_748_916_848_191],
    ])('Abstand von tanh zu ±1: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['cos(2x)·√(1+e^(2x))/(x^150+cosh(x)+2)', '1', '3000', -0.434_943_535_387_413_1],
        ['tanh(40·(x-700))·|x-1|', '700', '1400', 734_287.886_995_998_8],
        ['x^x/(1+x^x)+e^(30·(x-4004))', '4', '4004', 4000.031_758_941_376],
        ['x^x/(1+x^x)+e^(300·(x-4004))', '4', '4004', 4000.001_758_941_376],
        // ∫ erf = erf(1) + (1/e − 1)/√π, dazu die halbe Glocke √π/200
        ['erf(x)+10^6·e^(-(10^8·x)²)', '0', '1', 0.494_927_227_366_783_5],
    ])('schmale Stufe oder Spitze am Rand: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['ln(1+x^4)/x²/(1+x)', '0', '∞', 0.947_398_046_106],
        ['ln(1+x^5)/x²/(1+x)', '0', '∞', 1.067_968_086_77],
        ['(1-erf(x²))·e^(2x)/(1+x²)', '0', '30', 1.375_076_444_02],
        ['(1-erf(x))·e^(2x)/(1+x²)', '1', '100', 0.260_139_615_910_174_9],
        ['(1-erf(x))·e^x/(1+x²)', '1', '∞', 0.068_981_346_314_227_16],
        ['(1-cos(e^(-x²)))/(3+x²)', '1', '∞', 0.003_220_908_332_336_191],
    ])('einzelne fehlende Werte: ∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        // Die ersten drei Sollwerte sind auf zwölf Stellen bekannt.
        const tolerance = uncertaintyOf(result) + 1e-11 * expected;
        expect(Math.abs(result.value - expected)).toBeLessThanOrEqual(tolerance);
        expect(uncertaintyOf(result)).toBeLessThan(1e-9 * expected);
    });

    it.each([
        ['x^84·sin(x^(-40))/(1+x³)', '0', '100', 2.380_949_816_852_597_7e82],
        ['x^88·sin(x^(-68))/(1+x³)', '0', '20', 1.456_137_136_349_866e22],
    ])('unbekannte, aber winzige Werte: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });

    it('nennt einen Wert jenseits der Gleitkommazahlen nicht 0', () => {
        const source = 'erf(x)·x^184·e^(-x)/e^(x/9)';
        expect(integrate(source, '1', '3000').type).toBe('imprecise');
        expect(() => integrate('(1+x/12)^1000·Si(x)', '1', '365')).toThrow('zu groß');
    });

    // Ab x = 20 trägt nichts mehr bei; bis dahin sind die Sollwerte gerechnet.
    it.each([
        ['(1+x/50)^200·e^(-25x)·cos(3x)', '1', '50000', -3.423_014_245_915_299_7e-11],
        ['(1+x/50)^200·e^(-25x)·sin(7x)²', '0', '50000', 0.007_321_224_630_755_007_6],
    ])('abklingende Schwingung: ∫ %s von %s bis %s', (source, from, to, expected) => {
        // Bewiesen ist hier nur eine Schranke um 10^279, sie darf den Wert nicht verdrängen.
        expectAccurate(source, from, to, expected);
    });

    it.each([
        ['1/(1+(x/5)^1000)', '100', '1000'],
        ['ln(x+2)/((x+0.25)^222+1)', '400', '6000'],
        ['e^(-x)·√x', '1000', '2000'],
    ])('unter dem Zahlenbereich: ∫ %s von %s bis %s', (source, from, to) => {
        expect(integrate(source, from, to)).toMatchObject({ type: 'value', value: 0, error: null });
    });

    it('behält auch dort die Ziffern, die feststehen', () => {
        const result = integrate('√(x+1)/((x+2)^233+x²+1)', '20', '50');
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        // Der Sollwert ist mit dem 10^300-Fachen des Integranden gerechnet.
        expect((result.value * 1e300) / 7.153_872_061_673e-14).toBeCloseTo(1, 8);
    });

    it('hält verschwindende Werte nicht für zu große', () => {
        expect(integrate('√(1-erf(x²))', '0', '30').type).not.toBe('undecided');
        expectAccurate('(1-tanh(2x))^(1/12)', '1', '∞', 2.277_149_419_551_109);
        expect(() => integrate('(1-tanh(x))·e^(x²)', '0', '100')).toThrow('zu groß');
    });

    // Beide Integranden bleiben unter 2, nur ihre Zwischenwerte laufen über.
    it.each([
        ['e^(x³)·ln(1+e^(-x³))/(1+x^6)', '0', '∞'],
        ['(1-tanh(2x))·e^(4x)/(1+x^5)', '1', '3000'],
    ])('hält verdeckte Werte nicht für zu große: ∫ %s von %s bis %s', (source, from, to) => {
        expect(['imprecise', 'value']).toContain(integrate(source, from, to).type);
    });

    it.each([
        // π·sin(200)/sinh(π/2)
        ['cos(x)·(1-tanh(x-200))', '0', '∞', (Math.PI * Math.sin(200)) / Math.sinh(Math.PI / 2)],
        // π·sin(1000)/sinh(π)
        ['cos(x)/(1+e^(x-1000))', '0', '∞', 0.224_935_259_994_981_12],
        ['cos(x)/((x+1)·(1+e^(3·(x-1000))))', '0', '∞', 0.344_069_712_367_558_5],
        ['(1+cos(x))/(1+x)³/(1+(x/3000)^10)', '0', '∞', 0.828_310_959_878_278_2],
    ])('Schwingung, die spät abreißt: ∫ %s von %s bis %s', (source, from, to, expected) => {
        expectAccurate(source, from, to, expected);
    });
});

describe('Schwingungen, die spät oder kurz aussetzen', () => {
    // Sollwerte: Drehung des Wegs auf die imaginäre Achse und Residuen der Stufen
    it.each([
        ['cos(x)/(1+x)+cos(x)/(1+e^(x-170))', 0.437_676_685_345],
        ['cos(x)/(1+x)+cos(x)/(1+e^(x-300))', 0.071_415_325_215],
        ['cos(x)/√(1+x)·(1-(tanh(x-1773.1)-tanh(x-1800.8))/2)', 0.257_479_684_384],
        ['cos(2x)/(1+x)·(1+2/(1+e^(0.2(x-1000)))+0.5/(1+e^(5(x-1100))))', 0.506_045_280_867_4],
        ['sin(2x)/√(1+x)·(1000+1/(1+e^(2(x-861))))', 455.052_095_748_21],
        // Die breite Glocke stört den Takt nicht und darf keinen Aufwand kosten.
        ['sin(30x)·cos(x)/(100²+x²)', 3.337_041_902_53e-6],
        ['sin(50x)·cos(x)/(1+x²)', 0.020_024_119_855_147],
    ])('∫ %s von 0 bis ∞', (source, expected) => {
        expectAccurate(source, '0', '∞', expected);
    });
});

describe('Hohe Potenzen neben gewöhnlichen Quotienten', () => {
    // Sollwerte: Gauß-Legendre mit 20 und 31 Knoten auf Teilungen, die sich um ±1 verdichten.
    it.each([
        ['(2-x³)/(1+x²)·(1+x^1000/(1+x^1000))·erf(x+1)', '-5', '1', -19.690_984_807_2],
        ['(3+x)/√(1+x²)·(1+x^1000/(1+x^1000))·erf(x+1)', '-5', '1', 3.951_348_038_075],
        ['(0.503-x)/√(7.65+x²)·(1+x^10000/(1+x^10000))', '-10', '1', 16.877_675_281_81],
        ['(2-2.57x)/√(1+x^6)·x^1000·e^(1000(x+1))', '-3', '0', 0.255_621_047_563_1],
        ['(2-x)/√(1+x²)·(1+x^1000/(1+x^1000))', '-3', '0', 9.421_377_512_993],
        ['(2-x)/√(1+x²)·(1+x^1000/(1+x^1000))', '0', '3', 1.600_697_486_501],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        const tolerance = uncertaintyOf(result) + 1e-11 * Math.abs(expected);
        expect(Math.abs(result.value - expected)).toBeLessThanOrEqual(tolerance);
        expect(uncertaintyOf(result)).toBeLessThan(1e-9 * Math.abs(expected));
    });
});

describe('Differenzen fast gleicher Werte', () => {
    // Sollwerte: Rechnung mit 50 Stellen; für x > 6 ist erf(x) = 1 und √(x² + a) − x geschlossen.
    it.each([
        ['(1-x/√(x²+3))·erf(x)', '100', '1000', 0.013_498_876_293_716_68],
        ['(1+x/√(x²+3))·erf(x)', '-1000', '-100', -0.013_498_876_293_716_68],
        ['(1-x/√(x²+1))·Si(x)', '100', '1000', 0.007_068_117_001_969_122],
        ['(1-x³/(x²+1)^(3/2))·erf(x)', '100', '1000', 0.013_499_375_668_746_05],
        ['(1-x/√(x²+1))·erf(x/100)', '0', '500', 0.030_085_950_162_286_3],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        expect(Math.abs(result.value - expected)).toBeLessThanOrEqual(uncertaintyOf(result));
        expect(uncertaintyOf(result)).toBeLessThan(1e-7 * Math.abs(expected));
    });
});

describe('Höhere Wurzeln', () => {
    // Sollwerte: Rechnung mit 50 Stellen. Ein gerundeter Exponent 1/3 verschöbe alle Werte gleich.
    it.each([
        ['1-x/(x^5+1)^(1/5)', '5', '10', 7.499_318_769_626_1e-5],
        ['1-x/(x^5+5)^(1/5)', '8', '16', 5.721_798_048_677_15e-5],
        ['1-x/(x^7+2)^(1/7)', '3', '6', 6.428_466_564_535_89e-5],
        ['(1-x/(x^7+5)^(1/7))·x', '3', '9', 5.851_504_957_490_43e-4],
        ['(1-x^4/(x^5+1)^(4/5))·x', '5', '15', 2.054_090_665_107_94e-3],
        ['(1-x/(x³+5)^(1/3))·|x-45|', '30', '60', 0.005_786_601_533_529_61],
        ['(1-x/(x³+5)^(1/3))·|x-86.9|', '40', '100', 0.013_347_477_220_870_4],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        // Die letzte Stelle einer Potenz ist nicht in jedem Browser gleich.
        expect(Math.abs(result.value / expected - 1)).toBeLessThan(3e-12);
    });
});

describe('Singularität am Rand', () => {
    // Sollwerte aus der Potenzreihe und aus der Substitution x = c + u^10
    it.each([
        ['x^(-0.99)·cos(x)', '0', '1', 99.761_406_443_686_61],
        // Noch näher an −1 entscheidet die letzte Stelle von x^r im Browser, ob ein Wert feststeht.
        ['x^(-0.9999)·cos(x)', '0', '1', 9999.760_200_500_8],
        ['e^(-x)/(x-2)^0.9', '2', '4', 1.280_208_135_369_94],
        ['cos(x)/(x-20)^0.78', '20', '21', 1.064_452_918_6],
        ['sin(5x)/(x-50)^0.8', '50', '52', -2.746_680_268_29],
        ['√(1+x³)/(x-50)^0.8', '50', '52', 2051.055_603_97],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        expect(result.type).toBe('value');
        const value = result.type === 'value' ? result.value : NaN;
        expect(Math.abs(value / expected - 1)).toBeLessThan(5e-11);
    });
});

describe('Schwingung mit sanftem Abfall', () => {
    it('hebt sich fast ganz auf und behält trotzdem sieben Stellen', () => {
        const result = integrate('cos(4x)·(π/2-atan((x-50)/7))', '0', '∞');
        if (result.type !== 'value') throw new Error(`Kein Wert: ${result.type}`);
        // Sollwert aus der partiell integrierten Form ∫ sin(4x)·7/(49+(x−50)²)/4 dx
        expect(Math.abs(result.value - 1.716_113_433_394_53e-4)).toBeLessThan(
            uncertaintyOf(result),
        );
        expect(uncertaintyOf(result)).toBeLessThan(1e-11);
    });
});

describe('Fehlerangabe bei fehlenden und ungenauen Funktionswerten', () => {
    const ROOT = 1.798_572_779_750_694_5;
    const SIGMOID = 1.185_844_482_996_243;
    const TANH = 0.908_945_090_375_366_3;
    const LOGISTIC = 1.630_432_658_761_847_2;

    it.each([
        ['ln(1+e^(x³))/(1+x^5)', '0', '∞', LOGISTIC],
        ['√(1+e^(2x²))/e^(x²)/(1+x²)', '0', '∞', ROOT],
        ['√(1+e^(-2x²))/(1+x²)', '0', '∞', ROOT],
        ['e^(x³)/(1+e^(x³))/(1+x²)', '0', '∞', SIGMOID],
        ['1/((1+e^(-x³))·(1+x²))', '0', '∞', SIGMOID],
        ['sinh(x³)/cosh(x³)/(1+x²)', '0', '∞', TANH],
        ['tanh(x³)/(1+x²)', '0', '∞', TANH],
        ['√(1+e^(2x³))/e^(x³)/(1+x²)', '0', '∞', 1.824_783_528_164_434_7],
        ['e^(2x)·ln(1+e^(-2x))/(1+x³)', '0', '18', 1.053_966_956_002_012_6],
        ['e^(2x)·ln(1+e^(-2x))/(1+x³)', '0', '100', 1.055_460_060_065_598_3],
        ['e^x·ln(1+e^(-x))/(1+x³)', '0', '36', 0.985_334_918_780_317_5],
        ['e^x·ln(1+e^(-x))/(1+x^6)', '0', '100', 0.824_725_341_693_270_6],
        ['(1-tanh(x))^(1/10)', '0', '100', 5.319_912_007_132_98],
        ['e^(-25)·(1-tanh(x))^(1/10)', '0', '100', 5.319_912_007_132_98 * Math.exp(-25)],
        ['e^(-120)·(1-tanh(x))^(1/10)', '0', '100', 5.319_912_007_132_98 * Math.exp(-120)],
        ['ln(1+e^(-x))^(1/10)', '0', '100', 9.961_701_362_2],
        ['sin(x)²/(1+x)^(3/2)·e^(-(x/5000)^8)', '0', '∞', 0.894_494_801_371_316_8],
        ['sin(x)²/(1+x)²/(1+(x/3000)^20)', '0', '∞', 0.398_853_691_021_016_4],
        ['cos(x)²/(1+x)^(3/2)·e^(-(x/5000)^20)', '0', '∞', 1.076_442_824_293_715_8],
        ['cos(x)·(π/2-atan(x-5000))', '0', '∞', -1.141_819_793_958_344_8],
        ['sin(x)·(π/2-atan(x-1000))', '0', '∞', 2.490_635_776_503_78],
        ['cos(x+1)·(1-tanh(x-1000))', '0', '∞', -0.427_027_016_607_688_4],
    ])('∫ %s von %s bis %s', (source, from, to, expected) => {
        const result = integrate(source, from, to);
        // Lieber kein Wert als einer, dessen Fehlerangabe nicht stimmt
        expect(['imprecise', 'value']).toContain(result.type);
        const deviation = result.type === 'value' ? Math.abs(result.value - expected) : 0;
        const error = result.type === 'value' ? uncertaintyOf(result) : 0;
        expect(deviation).toBeLessThanOrEqual(error + ROUNDING * Math.abs(expected));
    });

    it('verliert dadurch keine Werte, die sich gewöhnlich berechnen lassen', () => {
        expectAccurate('ln(1+e^(x³))/(1+x^5)', '0', '∞', LOGISTIC);
        expectAccurate('√(1+e^(-2x²))/(1+x²)', '0', '∞', ROOT);
        expectAccurate('1/(1+e^(x^9))', '0', '∞', 0.496_878_542_899_782_45);
    });
});

describe('Anzeige ungenauer Werte', () => {
    const written = (source: string, from: string, to: string): string =>
        toText(reportIntegral(source, from, to, null).result);

    it('verliert den Wert nicht, wenn das Nachrechnen des Integranden aufwendig ist', () => {
        // Hier zählt das Budget des ganzen Berichts mit.
        expect(written('(x/(x+1))^250·Si(x)', '0', '2000')).toMatch(/ ≈ 2135\.6202\d*$/);
    });

    it.each([
        ['(1+tanh(500(x-7.4709)))²/(1+x)', '0', '10', / ≈ 1\.04456193643$/],
        ['e^(-x)·tanh(100(x-5.1032))·erf(66(x-5.3928))/√(x-5)', '5', '6', / ≈ 0\.0035081758343$/],
        [
            'e^(-x)·erf(99(x-5.2855))·tanh(110(x-5.3333))/(x-5)^0.75',
            '5',
            '6',
            / ≈ 0\.0216282673372$/,
        ],
        [
            'ln(2+x)·tanh(3900(x-2.0199))·erf(6600(x-2.0271))/(x-2)^(1/3)',
            '2',
            '3',
            / ≈ 2\.1488488501$/,
        ],
        ['(1-e^(-100(x-4)²))·(x-4)·cos(3x)·erf(x)', '0', '900', / ≈ −292\.2226$/],
    ])('kommt mit den Rechenschritten aus: ∫ %s von %s bis %s', (source, from, to, shown) => {
        expect(written(source, from, to)).toMatch(shown);
    });

    it.each([
        ['(1-erf(x²))·e^(2x)/(1+x²)', '0', '30', / ≈ 1\.37507644402$/],
        ['ln(1+x^5)/x²/(1+x)', '0', '∞', / ≈ 1\.06796808677$/],
    ])('rechnet nicht zu viele Stellen nach: ∫ %s von %s bis %s', (source, from, to, shown) => {
        expect(written(source, from, to)).toMatch(shown);
    });

    it('bleibt mit wenigen Ziffern in der bewiesenen Einschließung', () => {
        // Bewiesen ist 0,5119 ≤ I ≤ 0,5152, auf zwei Ziffern gerundet stünde dort 0,51.
        expect(written('(√(1+e^(-2x))-1)·e^(2x)/(1+x^4)', '0', '20')).toMatch(/ ≈ 0\.514$/);
    });

    it('zählt eine unbekannte, aber verschwindende Schwingung im exakten Wert nicht', () => {
        // Bis auf e^(−1000) ist das (Si(1) + cos(1) + sin(1))/2 − π/4.
        expect(written('sin(e^x)·e^(-2x)', '0', '1000')).toMatch(/ ≈ 0\.378530017124$/);
    });
});
