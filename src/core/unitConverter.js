export const CATEGORY_LABELS = {
    length: 'Länge',
    volume: 'Volumen',
    weight: 'Gewicht / Masse',
    pressure: 'Druck',
    speed: 'Geschwindigkeit',
    power: 'Leistung',
    temperature: 'Temperatur',
    time: 'Zeit',
    energy: 'Energie',
    torque: 'Drehmoment',
    area: 'Fläche',
    data: 'Datenmenge',
};

export const UNIT_LABELS = {
    m: 'Meter (m)',
    km: 'Kilometer (km)',
    cm: 'Zentimeter (cm)',
    mile: 'Meilen (mi)',
    inch: 'Zoll (in)',
    liter: 'Liter (l)',
    ml: 'Milliliter (ml)',
    m3: 'Kubikmeter (m³)',
    gallon: 'Gallonen US (gal)',
    kg: 'Kilogramm (kg)',
    g: 'Gramm (g)',
    lb: 'Pfund (lb)',
    oz: 'Unzen (oz)',
    pascal: 'Pascal (Pa)',
    bar: 'Bar (bar)',
    psi: 'PSI (psi)',
    ms: 'Meter/Sekunde (m/s)',
    kmh: 'Kilometer/Stunde (km/h)',
    mph: 'Meilen/Stunde (mph)',
    watt: 'Watt (W)',
    kw: 'Kilowatt (kW)',
    ps: 'Pferdestärke (PS)',
    celsius: 'Celsius (°C)',
    fahrenheit: 'Fahrenheit (°F)',
    kelvin: 'Kelvin (K)',
    sec: 'Sekunden (s)',
    min: 'Minuten (min)',
    hour: 'Stunden (h)',
    day: 'Tage (d)',
    week: 'Wochen (W)',
    joule: 'Joule (J)',
    kj: 'Kilojoule (kJ)',
    cal: 'Kalorien (cal)',
    kwh: 'Kilowattstunden (kWh)',
    btu: 'BTU',
    nm: 'Newtonmeter (Nm)',
    kgm: 'Kilopondmeter (kg·m)',
    ftlb: 'Foot-Pound (ft·lb)',
    m2: 'Quadratmeter (m²)',
    ha: 'Hektar (ha)',
    km2: 'Quadratkilometer (km²)',
    ft2: 'Quadratfuß (ft²)',
    acre: 'Acres (ac)',
    bit: 'Bit (bit)',
    byte: 'Byte (B)',
    kb: 'Kilobyte (kB)',
    mb: 'Megabyte (MB)',
    gb: 'Gigabyte (GB)',
    tb: 'Terabyte (TB)',
};

export const units = {
    length: { m: 1, km: 1000, cm: 0.01, mile: 1609.344, inch: 0.0254 },
    volume: { liter: 1, ml: 0.001, m3: 1000, gallon: 3.785411784 },
    weight: { kg: 1, g: 0.001, lb: 0.45359237, oz: 0.028349523125 },
    pressure: { pascal: 1, bar: 100000, psi: 6894.757293168 },
    speed: { ms: 1, kmh: 1 / 3.6, mph: 0.44704 },
    power: { watt: 1, kw: 1000, ps: 735.49875 },
    temperature: 'special',
    time: { sec: 1, min: 60, hour: 3600, day: 86400, week: 604800 },
    energy: { joule: 1, kj: 1000, cal: 4.184, kwh: 3600000, btu: 1055.05585262 },
    torque: { nm: 1, kgm: 9.80665, ftlb: 1.3558179483314 },
    area: { m2: 1, ha: 10000, km2: 1000000, ft2: 0.09290304, acre: 4046.8564224 },
    data: { bit: 1, byte: 8, kb: 8000, mb: 8e6, gb: 8e9, tb: 8e12 },
};

function populateSelect(selectEl, entries, selectedValue = null) {
    if (!selectEl) return;
    const fragment = document.createDocumentFragment();
    for (const [value, label] of entries) {
        const option = document.createElement('option');
        option.value = value;
        option.textContent = label;
        fragment.appendChild(option);
    }
    selectEl.replaceChildren(fragment);
    if (selectedValue && entries.some(([v]) => v === selectedValue)) {
        selectEl.value = selectedValue;
    }
}

export function populateCategories(selectedCategory = 'length') {
    const categorySelect = document.getElementById('category');
    if (!categorySelect) return;
    const entries = Object.keys(units).map((key) => [
        key,
        CATEGORY_LABELS[key] || key.charAt(0).toUpperCase() + key.slice(1),
    ]);
    populateSelect(categorySelect, entries, selectedCategory);
}

export function updateUnits(category) {
    const fromSelect = document.getElementById('unitFrom');
    const toSelect = document.getElementById('unitTo');
    if (!fromSelect || !toSelect) return;

    const safeCategory = units[category] ? category : 'length';
    const entries =
        safeCategory === 'temperature'
            ? [
                  ['celsius', UNIT_LABELS.celsius],
                  ['fahrenheit', UNIT_LABELS.fahrenheit],
                  ['kelvin', UNIT_LABELS.kelvin],
              ]
            : Object.keys(units[safeCategory]).map((unitKey) => [
                  unitKey,
                  UNIT_LABELS[unitKey] || unitKey,
              ]);

    populateSelect(fromSelect, entries, entries[0]?.[0] ?? null);
    populateSelect(toSelect, entries, entries[1]?.[0] ?? entries[0]?.[0] ?? null);
}

export function convertTemperature(value, from, to) {
    const num = Number(value);
    if (!Number.isFinite(num)) return NaN;

    let kelvin;
    switch (from) {
        case 'celsius':
            kelvin = num + 273.15;
            break;
        case 'fahrenheit':
            kelvin = (num - 32) * (5 / 9) + 273.15;
            break;
        case 'kelvin':
            kelvin = num;
            break;
        default:
            return NaN;
    }

    if (kelvin < 0) return NaN;

    switch (to) {
        case 'celsius':
            return kelvin - 273.15;
        case 'fahrenheit':
            return (kelvin - 273.15) * (9 / 5) + 32;
        case 'kelvin':
            return kelvin;
        default:
            return NaN;
    }
}

export function convertUnit(value, category, from, to) {
    const num = Number(value);
    if (!Number.isFinite(num)) return NaN;
    if (category === 'temperature') return convertTemperature(num, from, to);

    const table = units[category];
    if (!table || typeof table !== 'object') return NaN;

    const fromFactor = table[from];
    const toFactor = table[to];
    if (!fromFactor || !toFactor) return NaN;
    if (from === to) return num;

    const result = (num * fromFactor) / toFactor;
    return Number.isFinite(result) ? result : NaN;
}
