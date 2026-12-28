<div align="center">

<img src="public/favicon.svg" width="72" height="72" alt="">

# FX-007

**Wissenschaftlicher Taschenrechner im Browser – exakt, schnell und ohne Anmeldung.**

[![CI](https://github.com/wm87/calculator-js/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/wm87/calculator-js/actions/workflows/ci.yml)
[![Demo](https://img.shields.io/website?url=https%3A%2F%2Fwm87.github.io%2Fcalculator-js%2F&label=Demo&up_message=online&down_message=offline)](https://wm87.github.io/calculator-js/)
[![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white)](./tsconfig.json)
[![Barrierefreiheit](https://img.shields.io/badge/WCAG_2.2_AA-automatisch_gepr%C3%BCft-15803d)](#qualität)
[![Lizenz](https://img.shields.io/badge/Lizenz-Apache_2.0-475569)](./LICENSE)

<a href="https://wm87.github.io/calculator-js/"><img src="docs/images/live-demo.svg" width="248" height="52" alt="Live-Demo öffnen"></a>

[Modi](#die-acht-modi) · [Bedienung](#bedienung) · [Schnellstart](#schnellstart) · [Architektur](#architektur) · [Qualität](#qualität) · [Mitwirken](#mitwirken)

<a href="https://wm87.github.io/calculator-js/"><img src="public/social-preview.png" width="100%" alt="FX-007 mit Funktionsplotter, Integralrechner und Fractal-Viewer nebeneinander"></a>

</div>

## Warum FX-007?

- **Exakt statt gerundet.** Matrizen und Einheiten rechnen mit Brüchen beliebiger Größe, Eigenwerte erscheinen als `(5 + √33)/2`, Integrale als `2√3π/3` und Nullstellen als `3π/10`.
- **Bewiesen statt behauptet.** Jede Stammfunktion wird durch Ableiten geprüft, eigentliche Integrale elementarer Funktionen erhalten eine garantierte Einschließung, soweit der Aufwand reicht. `=` steht nur vor genauen Werten, `≈` vor gerundeten, und angezeigt werden nur Ziffern, die feststehen.
- **Nachvollziehbar.** Der Rechenweg nennt jede Zeilenumformung und jede Ableitungs- und Integrationsregel.
- **Privat.** Alles läuft lokal im Browser. Es gibt keinen Server, keine Konten und kein Tracking.
- **Für alle bedienbar.** Tastatur, Maus und Touch, durchgehend dunkles oder helles Theme, vom Handy bis zum großen Bildschirm.

## Die acht Modi

Jeder Modus hat einen eigenen Direktlink in die Demo.

| Modus                                                  | Wofür                                                   | Zum Ausprobieren                                        |
| ------------------------------------------------------ | ------------------------------------------------------- | ------------------------------------------------------- |
| [**STD**](https://wm87.github.io/calculator-js/#std)   | Exakt rechnen, Gleichungen lösen, Rechenweg             | `√8 + √2` → `3√2`, `x² = 5x − 6` → `2` und `3`          |
| [**MAT**](https://wm87.github.io/calculator-js/#mat)   | Matrizen, Zerlegungen, Eigenwerte und Gleichungssysteme | `A = [[1, 2], [3, 4]]` → `A⁻¹ = [[−2, 1], [3/2, −1/2]]` |
| [**BIN**](https://wm87.github.io/calculator-js/#bin)   | Zahlensysteme, Bitlogik, Zweierkomplement und IEEE 754  | `0xF0 OR 0b1010` → `250`                                |
| [**PLOT**](https://wm87.github.io/calculator-js/#plot) | Funktionen zeichnen, exakte Kurvendiskussion            | `(x²+1)/(x−1)` → Asymptote `y = x + 1`                  |
| [**ANA**](https://wm87.github.io/calculator-js/#ana)   | Ableiten und Integrieren mit Rechenweg                  | `e^(-x²)` von `-∞` bis `∞` → `√π`                       |
| [**TRIG**](https://wm87.github.io/calculator-js/#trig) | Winkel und Dreiecke exakt, mit Einheitskreis            | `tan(x) = 1` → `x = 45° + k·180°`                       |
| [**CONV**](https://wm87.github.io/calculator-js/#conv) | Einheiten exakt umrechnen, auch zusammengesetzte        | `5 ft 11 in → cm` → `180.34 cm`                         |
| [**FRAC**](https://wm87.github.io/calculator-js/#frac) | Fraktale bis 10²⁵⁰-fach vergrößern und untersuchen      | Orte → „Versteckte Spirale“, dann `Minibrot`            |

<table>
  <tr>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#ana"><img src="docs/images/fx-007-ana.png" alt="ANA: Das Integral von 1/(2 + cos x) von 0 bis 2π ist exakt 2√3π/3, mit bewiesener Einschließung"></a><br><b>ANA</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#mat"><img src="docs/images/fx-007-mat.png" alt="MAT: Inverse einer Matrix als exakte Brüche mit Determinante und Rechenweg"></a><br><b>MAT</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#plot"><img src="docs/images/fx-007-plot.png" alt="PLOT: (x² + 1)/(x − 1) mit Hochpunkt, Tiefpunkt, Polstelle und schräger Asymptote"></a><br><b>PLOT</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#frac"><img src="docs/images/fx-007-frac.png" alt="FRAC: Minibrot der Periode 8007 bei 10³¹-facher Vergrößerung"></a><br><b>FRAC</b></td>
  </tr>
</table>

<details>
<summary><b>Weitere Ansichten:</b> STD, BIN, TRIG und CONV</summary>
<br>
<table>
  <tr>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#std"><img src="docs/images/fx-007-std.png" alt="STD: 1/3 + 1/4 ist exakt 7/12, die Gleichung x² = 5x − 6 hat die Lösungen 2 und 3"></a><br><b>STD</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#bin"><img src="docs/images/fx-007-bin.png" alt="BIN: 0xF0 OR 0b1010 ergibt 250, in vier Basen und als Bitfeld"></a><br><b>BIN</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#trig"><img src="docs/images/fx-007-trig.png" alt="TRIG: Einheitskreis bei 210°, der Kosinus ist exakt −√3/2"></a><br><b>TRIG</b></td>
    <td align="center" width="25%"><a href="https://wm87.github.io/calculator-js/#conv"><img src="docs/images/fx-007-conv.png" alt="CONV: 5 Fuß 11 Zoll sind genau 180,34 Zentimeter"></a><br><b>CONV</b></td>
  </tr>
</table>
</details>

<details>
<summary><b>Alle Funktionen im Detail</b></summary>

#### STD – Standardrechnung

- **Exakt mit Formelsatz:** `√8 + √2` ergibt `3√2`, `1/3 + 1/4` ergibt `7/12`, `sin(60)` ergibt `√3/2`, jeweils mit Näherung. Auch `200!` ist kein Problem.
- **Gleichungen lösen:** `x² = 5x − 6` liefert `x₁ = 2, x₂ = 3`, auch mit Wurzeln, Beträgen, Logarithmen und Winkelfunktionen. Genannt wird nur, was bewiesen oder durch einen Vorzeichenwechsel gesichert ist, und dabei steht, ob die Liste vollständig ist.
- **Rechenweg** nach den Vorrangregeln, Operation für Operation
- **Details** zu jedem Ergebnis: gemischte Zahl, Periode, Primfaktoren, 40 Ziffern bei Brüchen und sonst 15, Grad/Minuten/Sekunden, technische Schreibweise, Näherungsbruch
- **Speicher und Variablen:** `M+`, `M−`, `MR` und Zuweisungen wie `r = 2.5`, alle ohne Rundung
- **Verlauf:** Jede Zeile nennt Winkelmaß und Werte, von denen sie abhängt. Beim Öffnen gelten wieder ihr Winkelmaß und ihr `ANS`, Variablen behalten ihren heutigen Wert. „Verlauf leeren“ und „Variablen löschen“ räumen auf.
- Vorschau als Formel während der Eingabe, dazu Kombinatorik, `ggT`, `kgV`, Logarithmen zu jeder Basis und die `2nd`-Taste für die zweite Belegung

#### MAT – Matrizen

- Vier Matrizen von 1×1 bis 8×8, frei verknüpfbar in Ausdrücken wie `2A·B⁻¹ − 3E`
- Determinante, Inverse, Transponierte, Rang, Spur, Zeilenstufenform, Kern, LU- und QR-Zerlegung, Norm und Kondition
- Eigenwerte mit Vielfachheit, auch komplexe, und reelle Eigenvektoren; irrationale auf Wunsch mit Wurzel
- Gleichungssysteme `A·x = B` mit vollständigem Lösungsraum
- Irrationale oder mit `≈` eingegebene Einträge rechnen mit Fehlerschranke. Steht keine Ziffer fest, erscheint der Bereich, etwa `3.8 ± 1.1`.
- Rechenweg Schritt für Schritt
- Änderungen am Blatt lassen sich zurücknehmen; der Verlauf setzt auf Wunsch die damaligen Matrizen wieder ein
- Einfügen aus Tabellenkalkulationen, auch von Werten mit Schranke wie `3.8 ± 1.1`; Ausgabe als Tabelle, LaTeX oder CSV

#### BIN – Zahlensysteme und Bitlogik

- **Vier Basen zugleich:** hexadezimal, dezimal, oktal und binär, auch gemischt in einem Ausdruck wie `0xF0 OR 0b1010`
- **Wortbreiten** von 8 bis 128 Bit mit und ohne Vorzeichen. Ein Überlauf wird mit dem wahren Ergebnis gemeldet. Ohne feste Breite rechnet BIN exakt mit Zahlen bis 20 000 Bit, auch mit Brüchen: `0.1` ist binär `0.0(0011)`.
- **Operationen:** `AND`, `OR`, `XOR`, `NOT`, `NAND`, `NOR`, `XNOR`, Schieben, Rotieren, `MOD`, `popcnt`, `clz`, `ctz`, `bswap`, `rev`, `gray`, `gcd` und weitere, mit der Rangfolge von C
- **Bitfeld** zum Umschalten einzelner Bits, dazu Bytefolge, Parität, Datentyp und Unicode-Zeichen
- **IEEE 754:** half, bfloat16, float, double und quad mit exaktem Speicherwert, Rundungsfehler und Abstand zur nächsten Zahl, in beide Richtungen
- **Gerundetes** wie `√2` aus ANS rechnet mit Fehlerschranke weiter. Bitoperationen verlangen eine genaue ganze Zahl.
- **Rechenweg** für Umrechnung und Zweierkomplement

#### PLOT – Funktionsanalyse

- Bis zu fünf Funktionen, getrennt durch Semikolon, mit Ableitungen, Tangente und Asymptoten im selben Bild
- **Exakte Kurvendiskussion:** Definitionsbereich, Symmetrie, Periode, Nullstellen mit Vielfachheit, Extrem- und Wendepunkte, Pole, Lücken, Sprünge, Verhalten im Unendlichen, Asymptoten, Monotonie, Krümmung und Wertebereich. Die Nullstelle von `sin(2x) + cos(3x)` heißt dort `3π/10`, nicht 0,942.
- **Schnittpunkte** aller Funktionen
- Zoomen und Verschieben mit Maus, Fingern, Tasten und Tastatur; die Kurve wird in jeder Vergrößerung neu berechnet. Bei periodischen Funktionen zählt die Achse in Vielfachen von π.
- Die Kurvendiskussion läuft im Hintergrund, die Seite bleibt bedienbar.
- Auch `floor`, `mod`, `max`, `min` und `sign`; dort wird numerisch gesucht und das Ergebnis entsprechend gekennzeichnet
- Wertetabelle, CSV- und PNG-Export

#### ANA – Differential- und Integralrechnung

- **Ableiten:** erste bis dritte Ableitung als Formel, mit Produkt-, Quotienten- und Kettenregel Schritt für Schritt
- **Tangente und Normale** an jeder Stelle, am Rand des Definitionsbereichs einseitig; Knicke, Spitzen und senkrechte Tangenten werden über Grenzwerte erkannt
- **Stammfunktionen:** Partialbrüche, partielle Integration, Substitution, Weierstraß, Wurzelintegrale und mehr. Jedes Ergebnis wird durch Ableiten geprüft, fast immer symbolisch bewiesen.
- **Nicht elementare Fälle:** Ergebnisse mit `erf`, `Si`, `Ci`, `Ei` und Fresnel-Integralen. Wo die Sätze von Liouville oder Tschebyscheff eine elementare Stammfunktion ausschließen, steht das dabei.
- **Bestimmte Integrale:** exakter Wert über den Hauptsatz, dazu die Fläche zwischen Graph und x-Achse und bei elementaren Funktionen meist eine mit Intervallarithmetik bewiesene Einschließung
- **Uneigentliche Integrale:** Konvergenz und Divergenz werden aus dem asymptotischen Verhalten begründet, bei Polen folgt der Cauchy-Hauptwert
- Formelsatz mit MathML, Graph mit eingefärbter Fläche, Verlauf, Kopieren als Text oder LaTeX

#### TRIG – Trigonometrie

- **Einheitskreis zum Anfassen:** Winkel mit Maus, Finger oder Pfeiltasten drehen und Sinus, Kosinus und Tangens als Strecken sehen. Besondere Winkel rasten ein.
- **Exakte Werte** aller sechs Funktionen: `cos(210)` ist `−√3/2`, `sin(36)` ist `√(10 − 2√5)/4`. Pole werden gemeldet.
- **Alle Lösungen** von Gleichungen und Umkehrfunktionen: `tan(x) = 1` ergibt `x = 45° + k·180°`. Die Periode ist bewiesen, nicht geraten.
- **Winkelmaße** Grad, Bogenmaß und Gon, dazu Grad, Minuten und Sekunden wie `30°15′20″`, mit Quadrant und Bezugswinkel
- **Dreiecke** aus drei beliebigen Angaben nach SSS, SWS, WSW, SWW und SSW; gibt es zwei Lösungen, erscheinen beide. Maßstäbliche Zeichnung, Fläche, Höhen, In- und Umkreis, so weit möglich exakt.
- **Rechenweg** über Quadrant und Bezugswinkel, beim Dreieck über Sinussatz, Kosinussatz und Winkelsumme
- Kopieren als Text oder LaTeX, mit allen Lösungen, Winkelmaß und benutztem ANS

#### CONV – Einheiten

- **Exakte Faktoren:** gerechnet wird mit Brüchen und π als Symbol. `100 km/h` sind `250/9 m/s`, `90°` sind `π/2 rad`. Bis zu 40 Ziffern oder so viele wie in der Eingabe.
- **Ganze Anfragen:** `5 ft 11 in → cm`, `100 km/h in mph` oder `7 l/100 km → mi/gal`, auch ausgeschrieben wie `20 Grad Celsius in Fahrenheit`
- **Zahlen** dürfen gegliedert sein: `12 345,6` oder `1.234,5`. Ein einzelner Punkt oder ein einzelnes Komma ist immer das Dezimalzeichen.
- **Freie Einheiten** wie `kg·m²/s³` mit allen SI- und Binärvorsätzen (Bit und Byte ab Kilo). Eine Dimensionsanalyse lehnt Unvereinbares mit Begründung ab.
- **Gerundetes** ist mit `≈` gekennzeichnet. Ein gerundetes ANS steht als `≈1.414213562373095` im Feld, und dann sind auch Ergebnis, Tabelle und Rechenweg gerundet.
- 22 Größen von Länge bis Datenrate, dazu eine Vergleichstabelle mit CSV-Export und der Rechenweg über die SI-Einheiten

#### FRAC – Fraktale

- **Bis zu 10²⁵⁰-fache Vergrößerung:** Eine Referenzbahn wird mit bis zu 1088 Bit gerechnet, jeder Bildpunkt nur als kleine Abweichung davon. Bilineare Näherungen überspringen dabei Tausende Schritte.
- **Fünf Familien:** Mandelbrot, Multibrot `z³` und `z⁴`, Burning Ship und Tricorn, jeweils mit ihren Julia-Mengen
- **Minibrot-Suche:** sucht numerisch nach der größten verkleinerten Kopie der Menge im Bild, bestimmt ihr Zentrum mit dem Newton-Verfahren und fährt hin
- **Punktanalyse:** Bahn, Periode, Multiplikator, Zentrum der Komponente und Abstand zum Rand, alles mit mitgeführter Fehlerschranke. Der Rechenweg begründet, ob der Punkt zur Menge gehört. Was sich nicht entscheiden lässt, steht auch so da.
- **Bilddaten:** Fläche mit so vielen Ziffern, wie feststehen, Perioden, Boxdimension des Randes und das verwendete Verfahren
- **Vier Färbungen:** Verlauf, Relief, Filamente und Perioden mit acht Farbpaletten, geglättet mit bis zu 16 Messpunkten je Bildpunkt
- Die Iterationsgrenze wählt sich selbst. Die Adresszeile zeigt immer den aktuellen Ausschnitt mit allen Stellen; Neuladen und Lesezeichen führen zum selben Bild. Dazu Vollbild und PNG-Export mit 3840 Bildpunkten an der längeren Seite.

</details>

## Bedienung

| Taste                    | Wirkung                                                                                                                                |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Enter`                  | Rechnen; in MAT zur nächsten Zelle, in ANA je nach Feld Tangente oder Integral                                                         |
| `↑` `↓`                  | STD und Ausdruck in MAT: im Verlauf blättern, die angefangene Eingabe bleibt erhalten · Zellen in MAT: Zeile wechseln                  |
| `←` `→` `Pos1` `Ende`    | Auf der Modusleiste und auf Reitern: wechseln · BIN: durch das Bitfeld gehen                                                           |
| `Pfeile` `+` `-` `0`     | Auf dem Bild in PLOT und FRAC: verschieben, zoomen, zurück zur Übersicht; in FRAC untersucht `Enter` die Bildmitte                     |
| `Pfeile` `Bild↑` `Bild↓` | TRIG: Zeiger im Einheitskreis um 1° oder 15° drehen                                                                                    |
| `Strg+Z`                 | Eingabe zurücknehmen, auch nach Tasten des Rechners; in MAT auch Null, Einheit, Zufall, Größe und Einfügen (auf Telefonen mit `↶`)     |
| `AC`                     | Eingabe und Ergebnis des Modus löschen. Verlauf, ANS und Variablen bleiben, in MAT auch die Matrizen bis auf die aktive Zelle.         |
| `ANS`                    | Letztes Ergebnis einsetzen, über alle Modi hinweg. Brüche bleiben überall genau; `√2` und `π` gehen in MAT, BIN und CONV gerundet ein. |
| `OFF` `ON`               | Alles zurücksetzen                                                                                                                     |

Tasten, die der offene Modus nicht lesen kann, sind gesperrt.

### Schreibweise

STD, TRIG, ANA, PLOT und die Zellen in MAT lesen Ausdrücke gleich:

| Eingabe                       | Bedeutung                                               |
| ----------------------------- | ------------------------------------------------------- |
| `2,5` und `2.5`               | Komma und Punkt sind beide Dezimalzeichen.              |
| `log(8; 2)`                   | Argumente trennt das Semikolon; `log(8,2)` wäre lg 8,2. |
| `1/2x`                        | x/2                                                     |
| `sin x²`                      | (sin x)²                                                |
| `lg` `log` · `ln` · `log₂(x)` | Logarithmus zur Basis 10 · e · 2                        |
| `50%` · `7 mod 3`             | durch 100 · Rest mit dem Vorzeichen des Teilers         |
| `2e3`                         | das Produkt 2·e·3 mit der Eulerschen Zahl               |
| `2E3`                         | 2000                                                    |

PLOT und ANA rechnen Winkel im Bogenmaß, die übrigen Modi im eingestellten Winkelmaß. In MAT gilt es für Zellen wie `sin(30)`. Matrix-Ausdrücke kennen Zahlen, `√`, `π`, `e`, die Matrizen und ihre Funktionen; `E` ist dort die Einheitsmatrix.

> [!TIP]
> BIN folgt den Programmiersprachen: `^` ist XOR, `**` die Potenz (die Taste `xʸ` setzt sie ein), `%` der Rest mit dem Vorzeichen des Dividenden. Einen Zehnerexponenten gibt es dort nicht.

## Schnellstart

Voraussetzung ist Node.js 22, 24 oder 26 in einer aktuellen Version, empfohlen ist die aus [`.nvmrc`](./.nvmrc).

```sh
git clone https://github.com/wm87/calculator-js.git
cd calculator-js
npm ci
npm run dev
```

Der Entwicklungsserver läuft unter <http://localhost:5173>.

| Befehl              | Zweck                                                                      |
| ------------------- | -------------------------------------------------------------------------- |
| `npm run check`     | Alles vor einem Commit: Format, Typen, Lint, Tests mit Coverage, Build     |
| `npm test`          | Unit- und Integrationstests                                                |
| `npm run test:fuzz` | Zufallstests mit wechselndem Startwert und bis zu zehnmal so vielen Fällen |
| `npm run test:e2e`  | Browser- und Barrierefreiheitstests gegen den Produktionsbuild             |
| `npm run build`     | Produktionsbuild nach `dist/`                                              |
| `npm run preview`   | Produktionsbuild lokal ansehen                                             |
| `npm run format`    | Dateien formatieren                                                        |
| `npm run art`       | Hintergrundbild neu berechnen                                              |

Die Browsertests brauchen einmalig `npx playwright install chromium`. Mit `PLAYWRIGHT_CHANNEL=msedge` oder `chrome` nutzen sie stattdessen einen installierten Browser. Ist `CI` gesetzt, bauen sie nicht selbst, sondern prüfen den vorhandenen Ordner `dist/`. Mit `E2E_FONTS="Verdana; Lucida Console; Times New Roman"` laufen sie mit anderen Schriften für Text, Ziffern und Formeln; so fällt schon unter Windows auf, was in den breiteren Schriften von Linux und Android nicht mehr passt.

## Architektur

```mermaid
flowchart LR
    keypad["Tastenfeld und Moduswahl<br>app.ts"] --> view{{"View-Schnittstelle"}}
    view --> direct["STD<br>standard/"]
    view -. "beim ersten Öffnen geladen" .-> lazy["MAT · BIN · PLOT · ANA · TRIG · CONV · FRAC<br>matrix/ radix/ plot/ calculus/ trigonometry/ units/ fractal/"]
    direct --> core["Rechenkern ohne DOM<br>core/"]
    lazy --> core
    lazy --> worker["Web Worker<br>für Fraktale und Kurvendiskussion"]
    worker --> core
```

| Verzeichnis                                                                    | Inhalt                                                                     |
| ------------------------------------------------------------------------------ | -------------------------------------------------------------------------- |
| `src/core/`                                                                    | Ausdrücke, Brüche, Matrizen und die exakte Standardrechnung in `standard/` |
| `src/core/calculus/`                                                           | Computeralgebra: Terme, Ableiten, Integrieren, Grenzwerte, Einschließungen |
| `src/core/curve/`                                                              | Kurvendiskussion, Abtastung und numerische Suche                           |
| `src/core/radix/`                                                              | Stellenwertsysteme, Maschinenwörter, Bitlogik, IEEE 754                    |
| `src/core/units/`                                                              | Einheitenverzeichnis, Dimensionsanalyse, Umrechnung                        |
| `src/core/trigonometry/`                                                       | Winkelanalyse und Dreiecksberechnung                                       |
| `src/core/fractal/`                                                            | Festkommazahlen, Störungsrechnung, Zentren, Färbung und Punktanalyse       |
| `src/standard/` `views/`                                                       | STD sowie der Stellvertreter für nachgeladene Modi                         |
| `src/matrix/` `radix/` `plot/` `calculus/` `trigonometry/` `units/` `fractal/` | Umfangreiche Modi, die erst bei Bedarf geladen werden                      |
| `src/ui/`                                                                      | DOM-Helfer, Reiter, Theme, Formelsatz, Zwischenablage                      |
| `src/styles/`                                                                  | Design-Tokens, Grundgerüst und ein Stylesheet je Modus                     |
| `tests/` `e2e/`                                                                | Vitest für Kern und App, Playwright mit axe für echte Browser              |
| `tools/`                                                                       | Generator für das berechnete Hintergrundbild                               |

**Entscheidungen**

- **Der Kern kennt keine Oberfläche.** `core/` wird ohne DOM-Typen übersetzt, und ESLint verbietet dort jeden Import aus Ansichten oder Paketen.
- **Ein Verfahren, zwei Zahlbereiche.** Matrixalgorithmen laufen exakt mit Brüchen und nur bei irrationalen Einträgen mit Gleitkommazahlen, dann mit mitlaufender Fehlerschranke.
- **Kein Ergebnis ohne Kontrolle.** Eine Stammfunktion erscheint nur, wenn ihre Ableitung den Integranden ergibt. Ein exakter Integralwert wird mit einer unabhängigen numerischen Rechnung verglichen; widersprechen sich beide, erscheint keiner der Werte. Ist der Vergleich nicht möglich, etwa bei Werten über 10³⁰⁸, steht das dabei.
- **Schritte statt Uhr.** Aufwendige Rechnungen haben ein festes Budget an Rechenschritten. Dieselbe Eingabe ergibt deshalb auf jedem Gerät dasselbe, und die Seite friert nicht ein.
- **Tiefe statt Rauschen.** Fraktale rechnen mit Störungsrechnung, sobald die kürzere Bildseite unter etwa 10⁻⁹ liegt. Tests vergleichen sie mit der exakten Iteration in voller Stellenzahl.
- **Eigene Parser statt `eval`.** Ausdrücke werden durch rekursiven Abstieg ausgewertet.
- **Kein HTML aus Zeichenketten.** Eingaben landen ausschließlich als Text im Dokument.
- **Fehler nennen ihren Grund.** Erwartete Fehler tragen eine verständliche Meldung, alles andere gilt als Programmfehler und wird nicht verschluckt.

## Qualität

Jeder Push auf `main` durchläuft dieselben Prüfungen. Der Build für die Demo entsteht dabei einmal, wird im Browser geprüft und genau so veröffentlicht, sobald alles bestanden ist.

- **Statisch:** TypeScript im strengsten Modus, typbasierte ESLint-Regeln und Prettier
- **Unit- und Integrationstests:** auf Node 22, 24 und 26, mit verbindlichen Coverage-Grenzen
- **Zufallstests:** prüfen mathematische Gesetze wie `A·A⁻¹ = E` und `A·v = λ·v`, die Ableitungen beliebiger Funktionen, die Umkehrbarkeit jeder Einheit und den Abgleich von Bitoperationen und Gleitkommazahlen mit der Plattform. Die Startwerte stehen fest, damit jeder Lauf dasselbe prüft; `npm run test:fuzz` sucht mit wechselnden.
- **Integraltafel:** über 150 Integrale, deren Stammfunktion beim Ableiten nachweislich wieder den Integranden ergibt. Jede Gleichung ihrer Rechenwege wird numerisch nachgerechnet.
- **Browsertests:** Desktop und Mobilgerät gegen den Produktionsbuild; Fehler in der Konsole lassen sie scheitern
- **Barrierefreiheit:** jeder Modus in beiden Themes automatisch gegen WCAG 2.2 AA (axe), dazu Fenster bis 320 × 256 Pixel, Schrift mit 200 %, erzwungene Farben und sichtbarer Fokus
- **Lieferkette:** GitHub Actions auf Commits festgelegt, Dependabot und `npm audit`

### Sicherheit und Datenschutz

Der Build enthält eine strikte Content-Security-Policy mit Trusted Types und verbietet damit fremde Skripte und Verbindungen zu anderen Servern. Gespeichert wird nur die Theme-Auswahl, und zwar lokal im Browser. Sicherheitslücken bitte vertraulich melden, wie in [SECURITY.md](./.github/SECURITY.md) beschrieben.

### Unterstützte Browser

Chrome und Edge ab 110, Firefox ab 121, Safari ab 16. Diese Grenzen folgen aus den verwendeten Webfunktionen; automatisch getestet wird mit Chromium.

### Bekannte Grenzen

- QR-Zerlegung, Norm und Kondition sind exakt, wenn alle Wurzeln aufgehen, sonst gerundet und mit `≈` gekennzeichnet. Matrizen mit irrationalen Einträgen wie `√2` rechnen immer gerundet.
- Gleichungen ohne geschlossene Lösung werden numerisch gelöst; ob die Liste vollständig ist, wird nach Möglichkeit bewiesen. Gelingt das nicht, steht es am Ergebnis. Bei unendlich vielen Lösungen ohne Periode erscheinen meist die nächsten bei 0.
- Kurvendiskussion, besondere Punkte und Pollinien in PLOT gelten für das eingegebene Intervall; die Kurve selbst stimmt auch außerhalb.
- Funktionen mit `floor`, `mod`, `max` und Ähnlichem untersucht PLOT auf einem Raster; sehr schmale Stellen können dabei fehlen. Neben einer hebbaren Lücke meldet es manchmal zu viele Stellen; dann hilft ein anderes Intervall.
- Die atomare Masseneinheit ist in CONV ein Messwert (CODATA 2022), alle übrigen Faktoren sind festgelegt.
- ANA findet nicht jede existierende Stammfunktion und unterscheidet deshalb zwischen „nicht gefunden“ und „bewiesen: gibt es nicht“. Ist nicht bewiesen, dass alle Pole des Integranden bekannt sind, nennt es keinen Wert, sondern lässt die Konvergenz offen.
- Die Einschließungen setzen voraus, dass `Math.sin`, `Math.exp` und die übrigen Grundfunktionen des Browsers auf acht Einheiten der letzten Stelle genau sind. Bei sehr steilen Stufen und schnellen Schwingungen kann die Einschließung fehlen. Ohne sie und ohne geschlossene Form ist der Fehler eines Integrals geschätzt und so gekennzeichnet. Stufen und Spitzen, die nicht am Term abzulesen sind, etwa mehr als 60 in wechselndem Abstand, kann eine solche Schätzung übersehen.
- Ausdrücke werden reell gerechnet, nur Eigenwerte erscheinen auch komplex. `x^(1/3)` ist wie üblich für `x ≥ 0` erklärt; `∛x` gilt in STD und PLOT auch für negative Zahlen, in ANA nicht.
- Geprüft wird automatisch in Chromium. Safari, Firefox und Vorleseprogramme sind nicht von Hand getestet.

## Mitwirken

Fehlerberichte und Ideen sind als [Issue](https://github.com/wm87/calculator-js/issues/new/choose) willkommen. Für Codebeiträge:

1. Repository forken und einen Branch anlegen
2. Änderung samt Test umsetzen
3. `npm run check` und `npm run test:e2e` ausführen
4. Pull Request öffnen

Änderungen stehen im [Changelog](./CHANGELOG.md).

## Lizenz

Veröffentlicht unter der [Apache License 2.0](./LICENSE).

Der Build enthält [Chart.js](https://www.chartjs.org), [chartjs-plugin-zoom](https://www.chartjs.org/chartjs-plugin-zoom/) und [@kurkle/color](https://github.com/kurkle/color), alle unter der MIT-Lizenz. Ihre Lizenztexte liegen jedem Build als [`licenses.txt`](https://wm87.github.io/calculator-js/licenses.txt) bei.
