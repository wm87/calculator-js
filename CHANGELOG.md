# Changelog

## 2.0.0 – 28. Dezember 2026

Version 2.0.0 baut den Rechner von Grund auf neu. Alle Modi rechnen exakt, wo es geht, und sagen dazu, was gerundet, bewiesen oder nur numerisch gesucht ist.

### Neu

**Modi**

- STD ist komplett neu: exakte Ergebnisse als Formel, Gleichungen, Rechenweg, Details zu jedem Ergebnis, Variablen, Speicher, Kombinatorik, `ggT`, `kgV` und eine `2nd`-Taste. Nach `=` rechnet jedes Rechenzeichen mit dem exakten Ergebnis weiter, auch das Minus.
- MAT ist komplett neu: exakte Bruchrechnung, vier Matrizen, Ausdrücke wie `2A·B⁻¹ − 3E`, Rang, Zeilenstufenform, Kern, LU, QR, Eigenwerte und -vektoren, Gleichungssysteme, Rechenweg, Einfügen aus Tabellenkalkulationen sowie Kopieren als Tabelle oder LaTeX. Änderungen am Blatt lassen sich mit `Strg+Z` oder `↶` zurücknehmen.
- BIN ist komplett neu: Ausdrücke mit gemischten Basen und Bitoperationen, Wortbreiten von 8 bis 128 Bit mit Überlaufmeldung, umschaltbares Bitfeld, IEEE 754 in fünf Formaten, periodische Brüche, Rechenweg und Verlauf.
- PLOT ist komplett neu: exakte Kurvendiskussion mit Symmetrie, Periode, Vielfachheiten, Asymptoten, Wendepunkten, Monotonie und Wertebereich, Schnittpunkte, Tangente und Ableitungen im Graphen, Zoom mit neu berechneter Kurve, Wertetabelle und PNG-Export.
- Modus ANA für Differential- und Integralrechnung: exakte Ableitungen, Tangenten und Stammfunktionen mit Rechenweg, bestimmte Integrale mit Fläche und bewiesener Einschließung, uneigentliche mit begründeter Konvergenz oder Divergenz, Formelsatz, Graph und LaTeX.
- TRIG ist komplett neu: Einheitskreis zum Drehen, exakte Werte aller sechs Winkelfunktionen, alle Lösungen von Gleichungen und Umkehrfunktionen mit bewiesener Periode, Dreiecke aus drei beliebigen Angaben mit Zeichnung, Rechenweg, Verlauf und Kopieren als Text oder LaTeX.
- CONV ist komplett neu: exakte Brüche und π statt gerundeter Faktoren, ganze Anfragen wie `5 ft 11 in → cm` oder `20 Grad Celsius in Fahrenheit`, frei zusammengesetzte Einheiten mit Dimensionsanalyse, 22 Größen, Vergleichstabelle, Rechenweg und wählbare Genauigkeit.
- Modus FRAC: Fractal-Viewer für Mandelbrot, Multibrot, Burning Ship und Tricorn mit ihren Julia-Mengen. Bis 10²⁵⁰-fache Vergrößerung durch Störungsrechnung, Minibrot-Suche, Punktanalyse mit Beweis, Bilddaten mit Boxdimension, vier Färbungen, Links auf jeden Ausschnitt und PNG-Export mit 3840 Bildpunkten.

**Überall**

- Winkel in Gon und in Grad, Minuten und Sekunden wie `30°15′20″` sowie `cot`, `sec` und `csc`.
- `ANS` ist in allen Modi dasselbe Ergebnis: `1/3` aus STD ergibt überall mal 3 genau 1. Gerundetes bleibt mit `≈` gekennzeichnet.
- Jede Zeile eines Verlaufs nennt, wovon sie abhängt (Winkelmaß, Zahlenbasis, ANS, Grenzen), und stellt sie beim Öffnen wieder her. Nur Variablen in STD behalten ihren heutigen Wert.
- Neues Gerätedesign mit Tasten zum Eindrücken, gefasstem Bildschirm und Solarzelle, neuer Startbildschirm und ein vollständig berechnetes Hintergrundbild. Im dunklen Theme sind alle Modi und Graphen dunkel.
- In niedrigen Fenstern, bei 200 % Zoom und auf Telefonen im Querformat stehen Anzeige und Tasten nebeneinander.
- Auf Touchgeräten zeigt das Feld, in das die Tasten schreiben, Rahmen und Schreibmarke und rollt beim Tippen mit.
- Drucken und „Als PDF speichern“ zeigen Rechenwege und Graphen in voller Länge, dunkel auf hell und ohne Tastenfeld.
- Markierte Formeln lassen sich mit Wurzel und Bruchstrich kopieren und wieder eingeben.
- Direktlinks öffnen einen Modus sofort, zum Beispiel `#mat` oder `#frac`.
- Live-Demo unter <https://wm87.github.io/calculator-js/>, veröffentlicht nach jedem erfolgreichen Prüflauf auf `main`.

### Geändert

**Eingabe**

- STD, TRIG, ANA, PLOT und die Zellen in MAT lesen Ausdrücke gleich: `1/2x` ist x/2, `sin x²` ist (sin x)², `2^3 nCr 2` ist (2³) nCr 2, `10²³` ist 10 hoch 23.
- Komma und Punkt sind Dezimalzeichen, Argumente trennt das Semikolon: `log(8; 2)`.
- `%` heißt „durch 100“; nur in BIN ist es der Rest.
- Das kleine `e` ist die Eulersche Zahl, das große `E` der Zehnerexponent: `1e2` heißt in diesen Modi 1·e·2. CONV lehnt `1e2 m` mit einem Hinweis ab.
- `mod` hat in STD und TRIG das Vorzeichen des Teilers: `−7 mod 3` ist 2 wie in PLOT, nicht −1. `0^0` ist nicht definiert statt 1.
- `·` gilt in allen Modi als Malzeichen, und Ergebnisse schreiben den Zehnerexponenten als großes `E`.
- Was sich verschieden lesen lässt, wird mit einem Hinweis abgelehnt, statt still etwas anderes zu rechnen: `log3(9)`, `30°15`, `0.(3)`, `5 3`.

**Bedienung**

- `AC` löscht Eingabe und Ergebnis, aber weder Verlauf noch ANS oder Variablen; `OFF` und `ON` setzen alles zurück.
- `Strg+Z` nimmt auch zurück, was mit den Tasten des Rechners eingegeben wurde.
- `↑` blättert im Verlauf, `↓` führt zur angefangenen Eingabe zurück.
- STD zeigt Fehler an und behält die Eingabe zur Korrektur. Fehlerhafte Felder sind in allen Modi gekennzeichnet und werden genannt.
- Tasten, die der offene Modus nicht lesen kann, sind gesperrt. Ausgeschaltet reagiert nur der Einschalter.
- Das Tastenfeld öffnet auf Telefonen nicht mehr die Bildschirmtastatur.
- CSV-Dateien haben bei deutscher Spracheinstellung Semikolon und Dezimalkomma.
- In CONV heißt der Knoten `kn`; `kt` ist die Kilotonne. Die Auswahl nennt das Einheitenzeichen zuerst: „km – Kilometer“.
- MAT schreibt das richtige Minuszeichen. Kopierte Tabellen und CSV behalten das der Tastatur, damit andere Programme damit rechnen.

**Technik**

- Codebasis auf striktes TypeScript umgestellt und nach Rechenlogik, Modi und Oberfläche getrennt. Der Rechenkern kommt ohne Browser aus.
- PLOT kommt ohne mathjs aus und lädt dadurch deutlich weniger Code; die Kurvendiskussion läuft in einem Web Worker.
- `main.css` in Design-Tokens, Komponenten und Ansichten zerlegt; Cascade Layers ersetzen `!important` und Selektorketten.
- Aufwendige Rechnungen haben ein festes Budget an Schritten und melden, wenn es nicht reicht.
- Firefox wird ab Version 121 unterstützt.
- Die CI baut die Demo einmal, prüft diesen Build in vier Teilen im Browser und veröffentlicht genau ihn. Zufallstests haben feste Startwerte, `npm run test:fuzz` sucht mit wechselnden.

### Behoben

**Alle Modi**

- `ANS` und weiterverwendete Ergebnisse mit Exponent wurden falsch gelesen: `Ans+1` ergab nach `1e+21` rund 24,7.
- `log10(1000)` und `log2(8)` rechneten stillschweigend mit log(10)·1000 statt mit der genannten Basis.
- `--5`, `3×--2` und `.5` wurden abgelehnt; `1 000` ergab still 0.
- Angezeigte Ziffern stimmen auch bei Auslöschung wie `√1000001 − 1000`, für riesige Winkel und dicht neben Polstellen. Lässt sich ein Wert nicht sicher bestimmen, steht das da.
- Zu große Werte gelten nicht mehr als „nicht definiert“, zu kleine nicht mehr als null. Hohe Potenzen wie `(1 + x/365)^365` und `1.01^3650` bleiben lesbar stehen, auch in Ableitungen, Nennern und Wurzeln und mit gerundetem `ANS`, statt Brüche mit tausenden Ziffern zu ergeben.
- Sehr große Exponenten, lange Produkte und verschachtelte Terme halten die Seite nicht mehr an.
- Lange Zahlen sind auch auf kleinen Bildschirmen, bei großer Schrift und in den breiteren Schriften anderer Betriebssysteme vollständig; sie rollen in ihrem Bereich.
- Schnelles Tippen mit zwei Daumen verliert keine Ziffern mehr.
- Nach dem Öffnen eines Modus über einen Link führt die Zurück-Taste des Browsers auch zum Startmodus zurück, und danach lässt sich sofort weitertippen. Ein Moduswechsel mischt keine Eingaben mehr.
- Kopierte Formeln und LaTeX behalten ihren Wert; Klammern stehen, wo sie nötig sind.
- Bei doppelter Schriftgröße, mit erzwungenen Farben und mit Vorleseprogrammen bleiben Beschriftung, Fokus, Fehler und Ergebnis erkennbar.
- Ohne JavaScript oder bei einem Ladefehler sagt die Seite, warum die Tasten nichts tun.

**STD**

- Trigonometrie in DEG ist für Vielfache von 30° exakt; `tan(3690)` ist undefiniert statt 1,3·10¹⁴.
- Gleichungen werden auf der ganzen Zahlengeraden gelöst. Lösungen weit draußen, dicht bei 0, am Rand oder neben einer Lücke des Definitionsbereichs und an einzelnen Punkten gehen nicht mehr verloren: `x·|x−3| = 2` nennt auch 2, `x^x = 1/4` auch −2.
- Gleichungen mit hohen Potenzen wie `(1 + x/365)^730 − (1 + x/365)^729 = 500` nennen auch weit entfernte Lösungen, und Exponenten wie 10⁸ halten die Seite nicht an.
- Ganze Exponenten werden auch in Formen wie `lg(2) + lg(5) + 4` erkannt. Lässt sich nicht entscheiden, ob ein Nenner null ist, sagt STD das, statt ihn wegzukürzen.
- Periodische Gleichungen nennen alle Lösungen mit ihrer Periode statt nur die einer Umdrehung.
- Polstellen und Stellen, an denen sich beide Seiten nur fast berühren, erscheinen nicht mehr als Lösungen.
- Große ganze Zahlen rechnen exakt: `2^100 mod 7` ist 2, `10^20 + 1 − 10^20` ist 1.

**MAT**

- Ergebnisse sind sofort sichtbar, und Fehler nennen ihren Grund; ungültige Zellen gelten nicht mehr als 0.
- Eigenwerte, Kondition und Diagonalisierbarkeit stimmen auch bei dicht benachbarten, sehr großen und sehr kleinen Werten.
- Gerundete Einträge rechnen mit Fehlerschranke; „singulär“ oder „nicht diagonalisierbar“ steht nur noch da, wenn es bewiesen ist.
- Winzige gerundete Ergebnisse wie `2^−1100` gehen nicht mehr als 0 an andere Modi weiter.

**ANA**

- Pole werden auch bei riesigen Winkeln erkannt; divergente Integrale wie das von `1/cos(x − 10^16)²` bekommen keinen Zahlenwert mehr.
- Integrale mit Sinus, Kosinus und Tangens weit weg von null zeigen richtige Ziffern und eine enge bewiesene Einschließung.
- Integrale mit sehr großen und sehr kleinen Zwischenwerten wie `e^x·sin(e^(−x))/(1 + x²)` oder schmalen Spitzen am Rand zeigen richtige Ziffern oder sagen, dass sich der Wert nicht genau genug berechnen lässt.
- Steile Stufen und schmale Glocken wie in `tanh(300(x − 32,2))·tanh(300(x − 32,4))` liest ANA am Term ab, statt sie zu suchen. Sie werden auch dicht nebeneinander und bis ∞ nicht mehr übersehen.
- Schwingungen, die spät, mehrmals oder nur teilweise abreißen, bekommen keinen falschen Wert mehr, etwa `cos(x)/(1 + x) + cos(x)/(1 + e^(x − 170))` von 0 bis ∞.
- Integrale mit `1 − tanh(x)`, mit Quotienten wie `x^1000/(1 + x^1000)` und an Singularitäten wie `x^(−0,99)·cos(x)` haben viel öfter einen Wert.
- Ein geschätzter Wert, der größer wäre als die Fläche zwischen Graph und x-Achse, wird nicht mehr genannt.
- Potenzen, deren Teile zu klein für eine Gleitkommazahl sind, stimmen: `(x/0,5)^2000` ist bei 0,5 gleich 1, nicht 0.
- Der geschätzte Fehler eines Integrals berücksichtigt auch fehlende und ungenaue Funktionswerte.
- Schranken einer bewiesenen Einschließung sind nach außen gerundet und stimmen damit bis zur letzten gezeigten Ziffer, auch bei vertauschten Grenzen.
- Die Fläche zwischen Graph und x-Achse stimmt auch bei sehr steilen Nullstellen wie in `tanh(100(x − 5))` und bei bis zu rund 2000 Schwingungen.
- Stammfunktionen mit hohen Potenzen wie `1/(1 + x²/365)^170` oder mit π und e in den Koeffizienten halten die Seite nicht mehr an. Reicht der Aufwand nicht, steht das nach wenigen Sekunden da.
- Tangenten und Normalen mit sehr langen Brüchen zeigen gerundete Koeffizienten und Berührpunkte mit `≈`.
- Scheitert eine Rechnung unerwartet, verschwindet das vorige Ergebnis, und eine Meldung erscheint.

**PLOT**

- `log` ist wie auf dem Tastenfeld dekadisch, `ln` funktioniert, Kurven behalten ihre Farbe, Polstellen sitzen an der richtigen Stelle, Zoomen und Verschieben funktionieren.
- Schnelle Schwingungen, schmale Spitzen und Sprünge werden richtig gezeichnet, ohne falsche Striche an Polen und Lücken.
- Die Kurvendiskussion kennzeichnet auch gerundete Werte, die glatt aussehen, und sagt, wenn sich Werte nicht genau genug berechnen lassen, statt „keine reellen Werte“ zu behaupten.
- Winzige Werte wie die von `1/(1 + x^365)` oder `(1 − erf(x))·max(x; 1)` gelten nicht mehr als Sprünge, Nullstellen oder Nullbereiche, `1/x^365` hat nur die eine Polstelle bei 0, und ein flaches Stück wie bei `max(x; 0)^300` endet dort, wo die Funktion wirklich steigt.
- Hebbare Lücken und Nullstellen, an denen der Graph die Achse nur berührt, werden meist auch bei Funktionen mit `floor` oder `max` gefunden.
- Werte an genau eingegebenen Stellen stimmen: `tan(π/2)` ist nicht definiert, `floor(100x)` ist bei 0,29 gleich 29.

**TRIG und CONV**

- TRIG zeigt auf dem Handy alle Tasten; `sinh`, `cosh` und `tanh` waren abgeschnitten.
- Der Einheitskreis zeigt auch sehr große Lösungen wie `x = 10^19` an der richtigen Stelle.
- Sehr schmale, riesige und winzige Dreiecke werden mit allen angezeigten Ziffern richtig berechnet.
- CONV liest gegliederte Zahlen wie `12 345 m` und `1.234,5 km`, statt sie still als Produkt zu rechnen, und unterscheidet Temperatur und Temperaturdifferenz. Ein gerundetes ANS gilt auch dort als gerundet.

**FRAC**

- Tiefe Zooms in Julia-Mengen zeigen keine falschen Flächen mehr, und das Innere der Menge wird auch in der Tiefe erkannt.
- Die Punktanalyse nennt nur noch bewiesene Ergebnisse, kennzeichnet gerundete Werte und rundet Schranken nach außen.
- Neuladen und Lesezeichen führen zu genau demselben Bild. Ausschalten bricht einen laufenden Bildexport ab.
- Der Burning Ship ist auch bei kleiner Vergrößerung nach Sekunden fertig.
