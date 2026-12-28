import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UNIT_CATEGORIES } from '../../src/core/units/categories.ts';
import {
    click,
    display,
    environment,
    mountApp,
    openTab,
    press,
    pressKeys,
    query,
    text,
    type,
    unmountApp,
} from './harness.ts';

const INPUT = '[data-conv-input]';

const choose = (name: string, value: string): void => {
    const select = query<HTMLSelectElement>(`[data-conv-${name}]`);
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
};
const valueOf = (selector: string): string => query<HTMLInputElement>(selector).value;
const output = (): string => text('[data-conv-output]');
/** Relationszeichen und Ergebnis, zum Beispiel `≈ 27.7777777778 m/s` */
const answer = (): string => `${text('.conv-question').slice(-1)} ${output()}`;
const HISTORY_ENTRY = '#view5 .report-details li button';
const status = (): string => text('[data-conv-status]');
const units = (): string[] => ['cat', 'from', 'to'].map((name) => valueOf(`[data-conv-${name}]`));
/** Ersetzt den Text eines Felds wie auf der Tastatur: Jede Taste ändert, was gerade dasteht. */
const retypeField = (selector: string, value: string): void => {
    type(value.charAt(0), selector);
    for (const letter of value.slice(1)) type(valueOf(selector) + letter, selector);
};
const FROM = '[data-conv-custom-from]';
const TO = '[data-conv-custom-to]';
/** Tippt Zeichen für Zeichen, mit einem Eingabeereignis je Taste. */
const typeSlowly = (value: string): void => {
    for (let end = 1; end <= value.length; end += 1) type(value.slice(0, end), INPUT);
};
/** Löscht Zeichen für Zeichen bis auf den angegebenen Rest. */
const erase = (rest = ''): void => {
    while (valueOf(INPUT) !== rest) type(valueOf(INPUT).slice(0, -1), INPUT);
};
const cells = (): Record<string, string> =>
    Object.fromEntries(
        [...document.querySelectorAll('.conv-table tbody tr')].map((row) => [
            row.querySelector('button')?.textContent ?? '',
            row.querySelector('td')?.textContent ?? '',
        ]),
    );
const steps = (): string => text('#conv-panel-steps');
const facts = (): Record<string, string> =>
    Object.fromEntries(
        [...document.querySelectorAll('#conv-panel-result dt')].map((term) => [
            term.textContent,
            term.nextElementSibling?.textContent ?? '',
        ]),
    );

beforeEach(async () => {
    mountApp('#conv');
    await vi.waitFor(() => query(INPUT), { timeout: 20_000 });
});
afterEach(unmountApp);

describe('CONV', () => {
    it('rechnet live und tauscht die Einheiten', () => {
        expect(output()).toBe('0.001 km');
        choose('cat', 'temperature');
        type('0', INPUT);
        expect(text('.conv-question')).toBe('0 °C =');
        expect(output()).toBe('32 °F');
        click('[data-conv-swap]');
        expect(answer()).toBe('≈ −17.7777777778 °C');
        expect(facts()['Exakt']).toBe('−160/9 °C');
        choose('to', 'K');
        expect(answer()).toBe('≈ 255.372222222 K');
        type('-500', INPUT);
        expect(status()).toContain('Nullpunkts');
        expect(query('.conv-answer').hidden).toBe(true);
    });

    it('übernimmt Einheiten aus der Eingabe in die Auswahl', () => {
        type('5 ft 11 in → cm', INPUT);
        expect(output()).toBe('180.34 cm');
        expect(text('.conv-question')).toBe('5 ft 11 in =');
        expect(units()).toEqual(['length', 'ft', 'cm']);
        type('100 km/h', INPUT);
        expect(units()).toEqual(['speed', 'km/h', 'm/s']);
        expect(answer()).toBe('≈ 27.7777777778 m/s');
        type('100 km/h in mph', INPUT);
        expect(answer()).toBe('≈ 62.1371192237 mph');
        type('7 l/100 km → mi/gal', INPUT);
        expect(facts()).toHaveProperty('Hinweis: Kehrwert');
        type('90 ° → rad', INPUT);
        expect(facts()['Exakt']).toBe('π/2 rad');
    });

    it('behält bei „in Worten“ genannte Einheiten nach einer neuen Auswahl nicht bei', () => {
        type('5 ft 6 in → cm', INPUT);
        choose('to', 'm');
        expect(valueOf(INPUT)).toBe('5.5');
        expect(output()).toBe('1.6764 m');
        type('1 ft 1 in → cm', INPUT);
        click('[data-conv-swap]');
        expect(valueOf(INPUT)).toBe('13/12');
        expect(units()).toEqual(['length', 'cm', 'ft']);
    });

    it('behält das gewählte Ziel, egal wie der Text ins Feld kommt', () => {
        for (const [size, target, value, expected] of [
            ['time', 's', '90 min', '= 5400 s'],
            ['length', 'in', '30 cm', '≈ 11.811023622 in'],
            ['temperature', 'K', '20 °C', '= 293.15 K'],
            ['area', 'ha', '3 km²', '= 300 ha'],
            ['data', 'MB', '3 GB', '= 3000 MB'],
            ['speed', 'kn', '100 km/h', '≈ 53.9956803456 kn'],
        ] as const) {
            choose('cat', size);
            choose('to', target);
            type('', INPUT);
            typeSlowly(value);
            expect(answer()).toBe(expected);
            expect(valueOf('[data-conv-to]')).toBe(target);
        }
    });

    it('antwortet beim Tippen in jeder Größe wie beim Einfügen', () => {
        for (const { id, units: listed } of UNIT_CATEGORIES) {
            const last = listed.at(-1)?.unit ?? '';
            const request = `3 ${listed[Math.floor(listed.length / 2)]?.unit ?? ''}`;
            const answerTo = (enter: (value: string) => void): string => {
                choose('cat', id);
                choose('to', last);
                type('', INPUT);
                enter(request);
                return `${request}: ${answer()}`;
            };
            const typed = answerTo(typeSlowly);
            const pasted = answerTo((value) => {
                type(value, INPUT);
            });
            expect(typed).toBe(pasted);
            expect(valueOf('[data-conv-to]')).toBe(last);
        }
    });

    it('merkt sich ein im Text genanntes Ziel', () => {
        type('5 ft in cm', INPUT);
        typeSlowly('6 ft');
        expect(answer()).toBe('= 182.88 cm');
        type('5 kg', INPUT);
        expect(units()).toEqual(['mass', 'kg', 'lb']);
        type('7 ft', INPUT);
        expect(units()).toEqual(['length', 'ft', 'cm']);
    });

    it('nimmt nach einer Fehlermeldung die neue Auswahl an', () => {
        type('5 ft → kg', INPUT);
        expect(status()).toContain('lässt sich nicht in kg');
        choose('cat', 'mass');
        expect(units()).toEqual(['mass', 'kg', 'lb']);
        expect(valueOf(INPUT)).toBe('5');
        expect(answer()).toBe('≈ 11.0231131092 lb');
        type('-300 °C → K', INPUT);
        choose('to', '°F');
        expect(units()).toEqual(['temperature', '°C', '°F']);
        expect(status()).toContain('Nullpunkts');
        type('0 km/l → l/100 km', INPUT);
        click('[data-conv-swap]');
        expect(units()).toEqual(['consumption', 'l/(100 km)', 'km/l']);
        type('abc', INPUT);
        choose('cat', 'length');
        expect(valueOf(INPUT)).toBe('abc');
    });

    it('liest °C unter „Temperaturdifferenz“ als Unterschied', () => {
        choose('cat', 'temperature-difference');
        type('10 °C', INPUT);
        expect(text('.conv-question')).toBe('10 Δ°C =');
        expect(output()).toBe('18 Δ°F');
        expect(units()).toEqual(['temperature-difference', 'Δ°C', 'Δ°F']);
        type('10 °C → °F', INPUT);
        expect(output()).toBe('18 Δ°F');
        choose('cat', 'temperature');
        type('10 °C → Δ°F', INPUT);
        expect(status()).toContain('eine Temperaturdifferenz');
    });

    it('liest °C wieder als Temperatur, sobald eine andere Größe zu sehen ist', () => {
        const replace = (value: string): void => {
            type(value, INPUT);
        };
        const retype = (value: string): void => {
            erase();
            typeSlowly(value);
        };
        const clearAndType = (value: string): void => {
            click('#clear');
            typeSlowly(value);
        };
        for (const enter of [replace, typeSlowly, retype, clearAndType]) {
            choose('cat', 'temperature-difference');
            enter('5 m');
            expect(valueOf('[data-conv-cat]')).toBe('length');
            enter('20 °C → °F');
            expect(answer()).toBe('= 68 °F');
            expect(units()).toEqual(['temperature', '°C', '°F']);
        }
        choose('cat', 'temperature-difference');
        type('10 °C', INPUT);
        click('#execute');
        type('1 bar', INPUT);
        type('37 °C', INPUT);
        expect(answer()).toBe('= 98.6 °F');
        // Ein ausdrückliches Δ°C ist noch keine Wahl für die nächste Angabe.
        type('10 Δ°C', INPUT);
        type('20 °C', INPUT);
        expect(answer()).toBe('= 68 °F');
    });

    it('bleibt bei „Temperaturdifferenz“, solange sie gewählt und zu sehen ist', () => {
        choose('cat', 'temperature-difference');
        type('', INPUT);
        typeSlowly('10 °C');
        expect(answer()).toBe('= 18 Δ°F');
        // „10 °“ ist beim Tippen und Löschen nur ein Zwischenstand und kein Winkel.
        erase();
        expect(units()).toEqual(['temperature-difference', 'Δ°C', 'Δ°F']);
        typeSlowly('15 °C');
        expect(answer()).toBe('= 27 Δ°F');
        typeSlowly('20 °X');
        erase('20 °');
        type('20 °C', INPUT);
        expect(answer()).toBe('= 36 Δ°F');
        type('10 °C → mK', INPUT);
        type('15 °C → mK', INPUT);
        expect(answer()).toBe('= 15000 mK');
    });

    it('zeigt beim Löschen wieder die Einheiten der ganzen Angabe', () => {
        choose('cat', 'time');
        choose('to', 's');
        type('', INPUT);
        typeSlowly('90 min');
        erase('90 m');
        expect(units()).toEqual(['length', 'm', 'km']);
        erase('9');
        expect(units()).toEqual(['time', 'min', 's']);
        expect(answer()).toBe('= 540 s');
    });

    it('rechnet mit frei geschriebenen Einheiten', () => {
        choose('cat', 'custom');
        expect(query('[data-conv-from]').hidden).toBe(true);
        type('kg·m/s²', '[data-conv-custom-from]');
        type('kN', '[data-conv-custom-to]');
        type('500', INPUT);
        expect(output()).toBe('0.5 kN');
        type('kg', '[data-conv-custom-to]');
        expect(status()).toContain('Kraft, M·L·T⁻²');
        type('m/', '[data-conv-custom-to]');
        expect(status()).toBe('Nach: Einheit unvollständig');
        expect(query('[data-conv-status]').classList).toContain('is-info');
        query('[data-conv-custom-to]').focus();
        type('', '[data-conv-custom-to]');
        click('[data-conv-insert="²"]');
        expect(valueOf('[data-conv-custom-to]')).toBe('²');
        choose('cat', 'mass');
        expect(query('[data-conv-custom-to]').hidden).toBe(true);
        expect(answer()).toBe('≈ 1102.31131092 lb');
    });

    it('lässt freie Einheiten auch bearbeiten, solange im Wertfeld eine steht', () => {
        type('5 kg·m/s²', INPUT);
        expect(valueOf('[data-conv-cat]')).toBe('custom');
        retypeField(TO, 'kN');
        expect(valueOf(TO)).toBe('kN');
        expect(answer()).toBe('= 0.005 kN');
        retypeField(FROM, 'MN');
        expect(answer()).toBe('= 5000 kN');
        expect(valueOf(INPUT)).toBe('5');
        type('1 J/(kg·K) → cal/(g·K)', INPUT);
        for (const expected of ['cal/(g·K', 'cal/(g·', 'cal/(g', 'cal/(']) {
            type(valueOf(TO).slice(0, -1), TO);
            expect(valueOf(TO)).toBe(expected);
        }
        type('5.00 kg·m/s²', INPUT);
        query(TO).focus();
        click('[data-conv-insert="²"]');
        expect(valueOf(TO)).toBe('kg·m/s²²');
        expect(valueOf(INPUT)).toBe('5.00');
    });

    it('liest Striche in jedem Feld passend zur Gegenseite', () => {
        choose('cat', 'custom');
        type('6,5', INPUT);
        type('°', FROM);
        type("'", TO);
        expect(answer()).toBe('= 390 ′');
        click('[data-conv-swap]');
        expect([valueOf(FROM), valueOf(TO)]).toEqual(["'", '°']);
        expect(answer()).toBe('≈ 0.108333333333 °');
        type('m', TO);
        expect(answer()).toBe('= 1.9812 m');
        type('m', FROM);
        type('″', TO);
        expect(answer()).toBe('≈ 255.905511811 in');
        // Im Wertfeld zählt auch die Einheit, die nur in der Auswahl steht.
        choose('cat', 'angle');
        type("6,5 → '", INPUT);
        expect(answer()).toBe('= 390 ′');
        expect(units()).toEqual(['angle', '°', '′']);
        choose('cat', 'length');
        type('2,54 → ″', INPUT);
        expect(answer()).toBe('= 100 in');
        // Ein gewählter Strich gilt auch für die nächste Angabe.
        choose('cat', 'custom');
        type("'", TO);
        type('2 °', INPUT);
        expect(answer()).toBe('= 120 ′');
    });

    it('übernimmt ein Ziel auch ohne Ausgangseinheit in die Auswahl', () => {
        type('5 → mm', INPUT);
        expect(answer()).toBe('= 5000 mm');
        expect(units()).toEqual(['length', 'm', 'mm']);
        choose('from', 'ft');
        expect(answer()).toBe('= 1524 mm');
        type('5 → mm', INPUT);
        click('[data-conv-swap]');
        expect(answer()).toBe('≈ 0.0164041994751 ft');
        choose('cat', 'temperature');
        type('20 → K', INPUT);
        expect(units()).toEqual(['temperature', '°C', 'K']);
        choose('cat', 'temperature-difference');
        type('20 → K', INPUT);
        expect(answer()).toBe('= 20 K');
        expect(units()).toEqual(['temperature-difference', 'Δ°C', 'K']);
        type('5 → kg', INPUT);
        expect(status()).toContain('lässt sich nicht in kg');
        expect(units()).toEqual(['temperature-difference', 'Δ°C', 'K']);
    });

    it('kennzeichnet das Feld, in dem der Fehler steht', () => {
        const invalid = (): (string | null)[] =>
            [INPUT, FROM, TO].map((field) => query(field).getAttribute('aria-invalid'));
        type('5 blub', INPUT);
        expect(status()).toBe('Unbekannte Einheit: blub.');
        expect(invalid()).toEqual(['true', null, null]);
        type('5', INPUT);
        expect(invalid()).toEqual([null, null, null]);
        choose('cat', 'custom');
        type('blub', FROM);
        expect(status()).toBe('Von: Unbekannte Einheit: blub.');
        expect(invalid()).toEqual([null, 'true', null]);
        type('kg', FROM);
        type('s', TO);
        expect(status()).toBe('Nach: kg (Masse, M) lässt sich nicht in s (Zeit, T) umrechnen');
        expect(invalid()).toEqual([null, null, 'true']);
        type('g', TO);
        expect(status()).toBe('');
        expect(invalid()).toEqual([null, null, null]);
        type('-5 °C → K', INPUT);
        type('-500 °C → K', INPUT);
        expect(invalid()).toEqual(['true', null, null]);
    });

    it('nimmt Unfertiges beim Tippen hin, aber nicht mehr nach =', () => {
        const tone = (): string => query('[data-conv-status]').className;
        type('5 km/', INPUT);
        expect(tone()).toContain('is-info');
        expect(query(INPUT).hasAttribute('aria-invalid')).toBe(false);
        click('#execute');
        expect(status()).toBe('Einheit unvollständig');
        expect(tone()).toContain('is-error');
        expect(query(INPUT).getAttribute('aria-invalid')).toBe('true');
        type('5 km/h', INPUT);
        expect(status()).toBe('');
        expect(query(INPUT).hasAttribute('aria-invalid')).toBe(false);
    });

    it('schreibt Einheiten so zurück, dass sie lesbar bleiben', () => {
        type('3 m/0,5 s → m/s', INPUT);
        expect(answer()).toBe('= 6 m/s');
        click('[data-conv-swap]');
        expect(answer()).toBe('= 1.5 m/(0.5 s)');
        type('5 deg^2 → rad²', INPUT);
        click('[data-conv-swap]');
        expect(answer()).toBe('≈ 16414.0317501 °²');
        type('5000 t → Kilotonne', INPUT);
        click('[data-conv-swap]');
        expect(answer()).toBe('= 5000000 t');
        type('9 l → 0,75 l', INPUT);
        expect(output()).toBe('12 · (0.75 l)');
        choose('cat', 'custom');
        type('5', INPUT);
        type('kg/(m*s^2)', '[data-conv-custom-from]');
        type('Pa', '[data-conv-custom-to]');
        expect(answer()).toBe('= 5 Pa');
    });

    it('wechselt bei unbekannten Zusammensetzungen selbst zu den freien Einheiten', () => {
        type('1 J/(kg·K) → cal/(g·K)', INPUT);
        expect(valueOf('[data-conv-cat]')).toBe('custom');
        expect(valueOf('[data-conv-custom-to]')).toBe('cal/(g·K)');
        expect(answer()).toBe('≈ 0.000239005736138 cal/(g·K)');
        click('#conv-tab-table');
        expect(text('#conv-panel-table')).toContain('keine Vergleichstabelle');
        type('3 kg·m', INPUT);
        expect(output()).toBe('3 kg·m');
    });

    it('stellt die Genauigkeit ein', () => {
        type('1 km → mi', INPUT);
        choose('digits', '3');
        expect(answer()).toBe('≈ 0.621 mi');
        choose('digits', '40');
        expect(answer()).toBe('≈ 0.6213711922373339696174341843633182215859 mi');
        choose('digits', 'input');
        expect(answer()).toBe('≈ 0.62 mi');
        type('1.500 km → mi', INPUT);
        expect(answer()).toBe('≈ 0.9321 mi');
        type('5 ft 11 in → m', INPUT);
        expect(output()).toBe('1.8034 m');
        type('5 1/2 in → mm', INPUT);
        expect(answer()).toBe('= 139.7 mm');
        type('20 °C → K', INPUT);
        expect(answer()).toBe('≈ 293 K');
        type('20,5 °C → K', INPUT);
        expect(answer()).toBe('≈ 293.7 K');
        type('293 K → °C', INPUT);
        expect(answer()).toBe('≈ 20 °C');
        type('1E-99 K → °C', INPUT);
        expect(answer()).toBe('≈ −273.15 °C');
        type('273 K → °C', INPUT);
        expect(answer()).toBe('≈ 0 °C');
        // Jede Zeile hat ihre eigene letzte Stelle.
        expect(cells()).toMatchObject({ K: '273', '°C': '≈ 0', '°F': '≈ 32', '°R': '≈ 491' });
    });

    it('behält die Ziffern der Eingabe beim Wechsel der Einheiten', () => {
        choose('digits', 'input');
        type('5.00 ft in cm', INPUT);
        expect(answer()).toBe('≈ 152 cm');
        choose('to', 'm');
        expect(valueOf(INPUT)).toBe('5.00');
        expect(answer()).toBe('≈ 1.52 m');
        type('5.00 ft in cm', INPUT);
        click('[data-conv-swap]');
        expect(answer()).toBe('≈ 0.164 ft');
    });

    it('kennzeichnet Gerundetes und Gemessenes', () => {
        type('1/3 km → m', INPUT);
        expect(text('.conv-question')).toBe('1/3 km ≈');
        expect(output()).toBe('333.333333333 m');
        type('0 ° → rad', INPUT);
        expect(answer()).toBe('= 0 rad');
        type('1234567890123456789012345678 m → km', INPUT);
        expect(text('.conv-question')).toBe('1234567890123456789012345678 m ≈');
        type('1 u → kg', INPUT);
        expect(answer()).toBe('≈ 1.66053906892·10⁻²⁷ kg');
        expect(facts()['Genauigkeit']).toContain('Messwert');
        type('7 l/100 km → mi/gal', INPUT);
        expect(facts()['Größe']).toContain('Verbrauch');
        type('5 dm² → m²', INPUT);
        expect(facts()['Größe']).toBe('Fläche: L², in SI-Einheiten m²');
        type('100 km/h', INPUT);
        choose('to', 'm/s');
        click('#conv-tab-table');
        expect(cells()).toMatchObject({ 'km/h': '100', 'm/s': '≈ 27.7777777778' });
    });

    it.each(['from', 'to'])('behält mit AC die freien Einheiten, auch im Feld „%s“', (name) => {
        type('5 kg·m/s² → N', INPUT);
        choose('cat', 'custom');
        for (const [field, unit] of [
            ['from', 'kg'],
            ['to', 'g'],
        ]) {
            type(unit ?? '', `[data-conv-custom-${field ?? ''}]`);
        }
        const unitField = `[data-conv-custom-${name}]`;
        query(unitField).focus();
        click('#clear');
        expect(valueOf(INPUT)).toBe('');
        expect(valueOf('[data-conv-custom-from]')).toBe('kg');
        expect(valueOf('[data-conv-custom-to]')).toBe('g');
        expect(document.activeElement).toBe(query(INPUT));
        type('2', INPUT);
        expect(output()).toBe('2000 g');
    });

    it('lässt mit AC freie Einheiten leer, die man selbst gelöscht hat', () => {
        choose('cat', 'custom');
        type('', '[data-conv-custom-from]');
        type('', '[data-conv-custom-to]');
        query('[data-conv-custom-to]').focus();
        for (const value of ['5', '']) {
            type(value, INPUT);
            click('#clear');
            expect(valueOf(INPUT)).toBe('');
            expect(valueOf('[data-conv-custom-from]')).toBe('');
            expect(valueOf('[data-conv-custom-to]')).toBe('');
            expect(document.activeElement).toBe(query(INPUT));
            query('[data-conv-custom-to]').focus();
        }
    });

    it('gibt die Tabelle so aus, wie Tabellenkalkulationen sie lesen', async () => {
        vi.spyOn(navigator, 'language', 'get').mockReturnValue('de-DE');
        type('2,5 m² → cm²', INPUT);
        click('[data-conv-csv]');
        const { blob } = environment.downloads[0] ?? { blob: new Blob() };
        expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 3)]).toEqual([
            0xef, 0xbb, 0xbf,
        ]);
        const lines = (await blob.text()).split('\r\n');
        expect(lines[0]).toBe('Wert;Einheit;Name;Genauigkeit');
        expect(lines).toContain('2,5;m²;Quadratmeter;exakt');
        // Die Zahl bleibt eine Zahl; dass sie gerundet ist, steht daneben.
        expect(lines).toContain('3875,00775002;in²;Quadratzoll;gerundet');
    });

    it('lässt Tabellenzeilen ohne Ergebnis leer', async () => {
        choose('cat', 'consumption');
        choose('from', 'km/l');
        choose('to', 'mi/gal');
        type('8', INPUT);
        type('0', INPUT);
        expect(output()).toBe('0 mi/gal');
        expect(cells()).toMatchObject({ 'l/(100 km)': '–', 'km/l': '0' });
        expect(text('.conv-table caption')).toContain('0 km/l');
        click('[data-conv-csv]');
        expect(await environment.downloads[0]?.blob.text()).toContain('–');
        choose('cat', 'temperature');
        choose('from', 'K');
        choose('to', '°R');
        type('-5', INPUT);
        expect(output()).toBe('−9 °R');
        expect(cells()).toMatchObject({ '°C': '–', K: '−5' });
        expect(steps()).toContain('−5 · 1 = −5 K');
    });

    it('hält den Fokus in der neu gebauten Tabelle und nach einem Beispiel', () => {
        const press = (selector: string): void => {
            query(selector).focus();
            click(selector);
        };
        type('1 bar', INPUT);
        click('#conv-tab-table');
        press('[aria-label="Nach Torr umrechnen: Torr"]');
        expect(document.activeElement?.textContent).toBe('Torr');
        type('0 km/l → mi/gal', INPUT);
        press('[aria-label="Nach Liter auf 100 km umrechnen: l/(100 km)"]');
        expect(status()).toContain('Kehrwert von 0');
        expect(document.activeElement?.id).toBe('conv-panel-table');
        // Eine Mausbedienung an anderer Stelle zieht den Fokus nicht in die Tabelle.
        type('1 bar', INPUT);
        query('[data-conv-to]').focus();
        choose('to', 'Pa');
        expect(document.activeElement).toBe(query('[data-conv-to]'));
        type('', INPUT);
        press('#view5 .report-examples button');
        expect(document.activeElement).toBe(query(INPUT));
    });

    it('rechnet aus der Tabelle auch mit freier Ausgangseinheit weiter', () => {
        type('5 kg·m²/s² → J', INPUT);
        click('#conv-tab-table');
        click('[aria-label="Nach Kilojoule umrechnen: kJ"]');
        expect(status()).toBe('');
        expect(answer()).toBe('= 0.005 kJ');
    });

    it('vergleicht alle Einheiten und gibt sie als CSV aus', async () => {
        type('1 bar', INPUT);
        click('#conv-tab-table');
        const rows = [...document.querySelectorAll('.conv-table tbody tr')];
        expect(rows).toHaveLength(11);
        expect(text('.conv-table .is-target button')).toBe('psi');
        click('[aria-label="Nach Torr umrechnen: Torr"]');
        expect(valueOf('[data-conv-to]')).toBe('Torr');
        expect(valueOf(INPUT)).toBe('1');
        click('[data-conv-csv]');
        const [download] = environment.downloads;
        expect(download?.name).toBe('umrechnung.csv');
        expect(await download?.blob.text()).toContain('100000');
    });

    it('lehnt riesige Potenzen von π ab und zeigt kein altes Ergebnis mehr', () => {
        for (const source of ['π³³³ rad', 'π^99 rad', `π${'⁹'.repeat(22)} rad`]) {
            type('1 m', INPUT);
            type(source, INPUT);
            expect(status()).toBe('Exponent von π zu groß');
            expect(query('.conv-answer').hidden).toBe(true);
        }
        type('π^12 rad', INPUT);
        expect(answer()).toBe('≈ 52956723.2353 °');
    });

    it('meldet einen angefangenen Bruch nicht als Fehler', () => {
        type('5 3/', INPUT);
        expect(status()).toBe('Zahl unvollständig');
        expect(query('[data-conv-status]').classList).toContain('is-info');
    });

    it('zeigt den Rechenweg', () => {
        type('20 °C → °F', INPUT);
        click('#conv-tab-steps');
        expect(document.querySelectorAll('#conv-panel-steps li')).toHaveLength(3);
        expect(text('#conv-panel-steps')).toContain('(20 + 273.15) · 1 = 293.15 K');
        type('', INPUT);
        expect(text('#conv-panel-steps')).toBe('Noch kein Rechenweg.');
    });

    it('beginnt bei leerem Feld mit Beispielen', () => {
        type('', INPUT);
        const examples = [
            ...document.querySelectorAll<HTMLElement>('#view5 .report-examples button'),
        ];
        expect(examples).toHaveLength(4);
        for (const example of examples) {
            example.click();
            expect(status()).toBe('');
            expect(output()).not.toBe('–');
        }
    });

    it('führt einen Verlauf und stellt Einträge wieder her', () => {
        type('5 ft 11 in → cm', INPUT);
        press(query(INPUT), 'Enter');
        type('3 kg → lb', INPUT);
        click('#execute');
        expect(text('#view5 summary')).toBe('Verlauf (2)');
        [...document.querySelectorAll<HTMLElement>(HISTORY_ENTRY)][1]?.click();
        expect(valueOf(INPUT)).toBe('5 ft 11 in → cm');
        expect(units()).toEqual(['length', 'ft', 'cm']);
        type('abc', INPUT);
        click('#execute');
        expect(status()).toBe('Ungültige Zahl.');
        expect(text('#view5 summary')).toBe('Verlauf (2)');
        click('#clear');
        expect(valueOf(INPUT)).toBe('');
        click('#power');
        click('#power');
        openTab('CONV');
        expect(document.querySelector(HISTORY_ENTRY)).toBeNull();
        expect(output()).toBe('0.001 km');
    });

    it('stellt aus dem Verlauf auch Genauigkeit und Größe wieder her', () => {
        const restore = (): void => {
            click(HISTORY_ENTRY);
        };
        choose('digits', 'input');
        type('5.0 ft in cm', INPUT);
        click('#execute');
        expect(text(HISTORY_ENTRY)).toBe('5 ft → cm≈ 150 cm');
        choose('digits', '12');
        expect(answer()).toBe('= 152.4 cm');
        restore();
        expect(answer()).toBe('≈ 150 cm');
        choose('digits', '12');
        choose('cat', 'temperature-difference');
        type('10 °C → mK', INPUT);
        click('#execute');
        choose('cat', 'length');
        restore();
        expect(answer()).toBe('= 10000 mK');
    });

    it.each([
        [['5'], '5'],
        [['.', '5'], '.5'],
        [['−', '4'], '−4'],
        [['÷', '4'], '1/4'],
        [['×', '1', '0', '^', '3'], '1·10^3'],
    ])('ersetzt den Startwert mit %j durch %s', (keys, expected) => {
        expect(valueOf(INPUT)).toBe('1');
        pressKeys(...keys);
        expect(valueOf(INPUT)).toBe(expected);
    });

    it('hängt Einheiten an den Startwert an', () => {
        click('[data-conv-insert="°"]');
        expect(valueOf(INPUT)).toBe('1°');
    });

    it('setzt ANS mit der Taste des Tastenfelds als Zahl ein', () => {
        openTab('STD');
        type('2×3');
        click('#execute');
        openTab('CONV');
        type('', INPUT);
        pressKeys('Ans');
        expect(valueOf(INPUT)).toBe('6');
        expect(answer()).toBe('= 0.006 km');
    });

    it('tauscht ANS mit den anderen Modi', () => {
        click('[data-conv-ans]');
        expect(status()).toBe('Noch kein ANS-Ergebnis vorhanden.');
        openTab('STD');
        type('2×21');
        click('#execute');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(output()).toBe('0.042 km');
        pressKeys('0', '=');
        expect(output()).toBe('0.42 km');
        openTab('STD');
        type('ans·100');
        click('#execute');
        expect(text('[role="log"]')).toContain('42');
    });

    it('übernimmt ANS ohne Rundungsreste', () => {
        openTab('STD');
        type('1÷10');
        click('#execute');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(valueOf(INPUT)).toBe('0.1');
        expect(output()).toBe('0.0001 km');
        type('1 Qm^12 → qm^12', INPUT);
        click('#execute');
        expect(output()).toContain('·10⁷²⁰');
        // Größer als jede Gleitkommazahl, aber genau bekannt
        click('[data-conv-ans]');
        expect(valueOf(INPUT)).toBe('1E+720');
        openTab('STD');
        type('Ans÷10^719');
        click('#execute');
        expect(display().value).toBe('10');
    });

    it.each([
        ['10^400', '1E+400', '= 1·10³⁹⁷ km'],
        ['−10^400', '-1E+400', '= −1·10³⁹⁷ km'],
        ['e^1000', '≈1.970071114017047E+434', '≈ 1.97007111402·10⁴³¹ km'],
        ['e^−1000', '≈5.0759588975494568E-435', '≈ 5.07595889755·10⁻⁴³⁸ km'],
        ['√2', '≈1.414213562373095', '≈ 0.00141421356237 km'],
    ])('übernimmt %s aus STD, auch jenseits der Gleitkommazahlen', (source, text, expected) => {
        openTab('STD');
        type(source);
        click('#execute');
        openTab('CONV');
        click('[data-conv-ans]');
        expect(valueOf(INPUT)).toBe(text);
        expect(answer()).toBe(expected);
    });

    it('führt ein gerundetes ANS überall als gerundet, eine getippte Zahl nicht', () => {
        openTab('STD');
        type('√2');
        click('#execute');
        openTab('CONV');
        type('5 m → cm', INPUT);
        click('[data-conv-ans]');
        expect(answer()).toBe('≈ 141.421356237 cm');
        expect(text('.conv-question')).toBe('≈ 1.414213562373095 m ≈');
        expect(text('#conv-panel-result .report-facts')).toContain(
            'gerundet, wie schon die Eingabe',
        );
        // Beim Tauschen bleibt die Zahl gerundet.
        click('[data-conv-swap]');
        expect(valueOf(INPUT)).toBe('≈1.414213562373095');
        click('[data-conv-swap]');
        click('#execute');
        expect(text('#conv-panel-result .report-details li strong')).toBe('≈ 141.421356237 cm');
        openTab('STD');
        expect(text('[data-std-ans]')).toBe('ANS ≈ 141.421356237');
        for (const [source, cell, expected] of [
            ['≈1.5 m → cm', '≈ 150', 'ANS ≈ 150'],
            ['1.5 m → cm', '150', 'ANS = 150'],
        ] as const) {
            openTab('CONV');
            type(source, INPUT);
            expect(text('.conv-table .is-target td')).toBe(cell);
            click('#execute');
            openTab('STD');
            expect(text('[data-std-ans]')).toBe(expected);
        }
        // Auch aus mehreren Teilen wird beim Tauschen eine einzige gerundete Zahl.
        openTab('CONV');
        type('≈5 ft 11 in → cm', INPUT);
        click('[data-conv-swap]');
        expect(valueOf(INPUT)).toBe('≈71/12');
        expect(answer()).toBe('≈ 0.194116360455 ft');
    });

    it.each(['500!', '10^4000', '10^−4000'])('sagt, warum %s nicht ins Feld passt', (source) => {
        openTab('STD');
        type(source);
        click('#execute');
        openTab('CONV');
        type('5 m', INPUT);
        click('[data-conv-ans]');
        expect(status()).toBe('ANS hat zu viele Stellen für dieses Feld.');
        expect(valueOf(INPUT)).toBe('5 m');
        expect(query<HTMLButtonElement>('.btn[data-value="Ans"]').disabled).toBe(true);
    });

    it('gibt Messwerte nur gerundet weiter, festgelegte Größen dagegen exakt', () => {
        for (const [source, expected] of [
            ['1 u → kg', '≈ 1.66053906892·10'],
            ['0 u → kg', '= 0'],
            ['1 lbf → N', '(4.4482216152605)'],
        ] as const) {
            openTab('CONV');
            type(source, INPUT);
            click('#execute');
            openTab('STD');
            type('Ans');
            click('#execute');
            expect(text('[role="log"]')).toContain(expected);
        }
    });

    it.each(['1E400 u → kg', '1E-300 u → kg'])(
        'gibt %s nicht als falsches ANS weiter',
        (source) => {
            type(source, INPUT);
            click('#execute');
            click('[data-conv-ans]');
            expect(status()).toBe('Das letzte Ergebnis ist für ANS zu groß oder zu klein.');
            expect(valueOf(INPUT)).toBe(source);
            openTab('STD');
            type('Ans');
            click('#execute');
            expect(text('.std-shell [role="alert"]')).toContain('für ANS zu groß oder zu klein');
        },
    );

    it('gibt Winkel samt π exakt weiter', () => {
        type('180° → rad', INPUT);
        click('#execute');
        openTab('STD');
        type('Ans÷π');
        click('#execute');
        expect(display().value).toBe('1');
    });

    it('kennzeichnet die Zieleinheit der Tabelle als gedrückt', () => {
        click('#conv-tab-table');
        const states = [...document.querySelectorAll('.conv-table button')].map((unit) =>
            unit.getAttribute('aria-pressed'),
        );
        expect(states.filter((state) => state === 'true')).toHaveLength(1);
        expect(new Set(states)).toEqual(new Set(['true', 'false']));
    });

    it('setzt mit ÷ einen Schrägstrich zwischen Einheiten', () => {
        type('', INPUT);
        pressKeys('1', '÷', '4');
        expect(valueOf(INPUT)).toBe('1/4');
        expect(output()).toBe('0.00025 km');
    });

    it('kopiert Zahl oder Gleichung', () => {
        const writeText = vi.fn(() => Promise.resolve());
        vi.stubGlobal('navigator', { clipboard: { writeText } });
        type('-1 m → km', INPUT);
        const [number, equation] = document.querySelectorAll<HTMLElement>(
            '#view5 .report-export button',
        );
        number?.click();
        equation?.click();
        type('100 km/h → m/s', INPUT);
        equation?.click();
        expect(writeText.mock.calls).toEqual([
            ['-0.001'],
            ['−1 m = −0.001 km'],
            ['100 km/h ≈ 27.7777777778 m/s'],
        ]);
    });
});
