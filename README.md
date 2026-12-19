# FX-007 Scientific Calculator

Ein wissenschaftlicher Taschenrechner als Web-App mit Standardrechner, Matrixoperationen, Zahlensystemen, Trigonometrie, Funktionsplotter und Einheitenumrechnung.

## Voraussetzungen

- Node.js `>=22.12.0`
- npm `>=10.8.2`

Die empfohlene Node-Version steht in `.nvmrc`. `package-lock.json` ist die verbindliche Dependency-Auflösung; Installationen in CI und reproduzierbaren Umgebungen verwenden `npm ci`.

## Entwicklung

```sh
npm ci
npm run dev
```

## Qualitätssicherung

```sh
npm run check
```

Der Check führt Formatprüfung, ESLint, Tests mit Coverage-Schwellen und den Produktionsbuild aus. Einzelne Befehle:

```sh
npm run format       # Prettier anwenden
npm run format:check
npm run lint
npm test
npm run test:coverage
npm run build
npm run audit
```

Die Coverage-Schwellen für die getesteten Kernmodule liegen bei 75 % Statements, 68 % Branches, 80 % Funktionen und 82 % Zeilen.
Das Plot-/Math.js-Modul wird erst beim Öffnen des PLOT-Reiters geladen.

## Architektur

- `src/core/`: Tokenizer, Ausdrucksauswertung, Matrizen, Zahlensysteme, Einheiten und Kurvenanalyse
- `src/features/`: UI-Funktionen und dynamische Untermenüs
- `src/plot/`: Plot-Controller und Chart-Integration
- `src/state/`: persistenter UI-Zustand
- `src/styles/`: responsive Ansichten und Themes
- `tests/`: Vitest-Regressionstests mit jsdom

Der Produktionsbuild zielt auf aktuelle Evergreen-Browser (`es2022`). Pushes und Pull Requests durchlaufen in GitHub Actions dieselbe `npm run check`-Pipeline.
