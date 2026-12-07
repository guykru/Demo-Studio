# Demo Studio

Demo Studio macht aus einem Produktvideo eine interaktive Klick-Demo. Du fügst einen YouTube-Link ein oder ziehst eine Videodatei ins Fenster. Daraus entsteht eine präsentierbare HTML-Demo, deren Fakten gegen die offizielle Dokumentation des Herstellers geprüft sind.

Die App läuft auf **macOS** (Apple-Chip und Intel) und **Windows**. Die eigentliche Arbeit macht dein eigenes [Claude Code](https://code.claude.com/docs/en/setup) mit dem eingebauten Skill *demo-from-video*.

![Bibliothek](docs/images/bibliothek.png)

## So funktioniert es

### 1. Video einwerfen
Füge einen Link ein oder ziehe eine Datei hinein. Dann wählst du die Sprache der Demo (Deutsch, English, Français, Italiano) und die Zielgruppe (Kunde, Intern oder Schulung). Optional kannst du eine Notiz mitgeben.

Der Bau startet sofort. Es läuft immer nur ein Bau, weitere Aufträge warten in der Warteschlange. Der Fortschritt zeigt fünf Stufen: Video gelesen, Fakten geprüft, Bauen, Testen, Fertig.

![Warteschlange](docs/images/warteschlange.png)

### 2. Demo ansehen, präsentieren, teilen
Jede fertige Demo landet in der Bibliothek. Die Detailseite zeigt:
- eine Vorschau der Demo,
- den Prüfbericht mit Quellen und Testergebnissen,
- den Verlauf aller Änderungen.

Mit **Präsentieren** öffnest du die Demo im Vollbild. **Als HTML exportieren** erzeugt eine einzelne Datei, die du weitergeben kannst.

Mit **Nachbessern** beschreibst du in einem Satz, was sich ändern soll, zum Beispiel «Kapitel 3 kürzen». Die Demo wird dann überarbeitet.

![Demo-Detail](docs/images/detail.png)

### 3. Einrichtung beim ersten Start
Beim ersten Start prüft die App vier Dinge:
1. Ist Claude Code installiert?
2. Bist du in Claude Code angemeldet?
3. Ist die Browser-Komponente für die Tests geladen?
4. Wo soll die Bibliothek liegen?

Fehlt etwas, führt dich die App durch die Einrichtung. Du erreichst sie später jederzeit über «Einrichtung».

![Einrichtung](docs/images/einrichtung.png)

## Voraussetzungen
- [Claude Code](https://code.claude.com/docs/en/setup), installiert und angemeldet mit deinem Claude-Abo oder API-Schlüssel. Zum Anmelden öffnest du das Terminal, gibst `claude` ein und meldest dich an. **Demo Studio sieht deine Zugangsdaten nie.**
- Internetzugang, damit die App das Video lesen und die Herstellerquellen prüfen kann.

Python, ffmpeg und die Browser-Komponente bringt die App selbst mit.

## Herunterladen und installieren

### 1. Claude Code einrichten
Demo Studio braucht [Claude Code](https://code.claude.com/docs/en/setup) auf deinem Rechner. Installiere es nach der Anleitung dort, öffne danach einmal das Terminal, gib `claude` ein und melde dich an. Hast du das schon erledigt, weiter mit Schritt 2.

### 2. Die richtige Datei herunterladen
Öffne die Seite **[Neueste Version](../../releases/latest)** und klappe dort den Abschnitt **Assets** auf. Lade die Datei für deinen Rechner:

| Rechner | Datei |
|---|---|
| Mac mit Apple-Chip (M1 und neuer) | `Demo.Studio-<Version>-arm64.dmg` |
| Mac mit Intel-Prozessor | `Demo.Studio-<Version>-x64.dmg` |
| Windows | `Demo.Studio.Setup.<Version>.exe` |

Welchen Chip dein Mac hat, zeigt das Apple-Menü unter **Über diesen Mac**. Steht dort «Chip: Apple M…», nimm `arm64`, bei «Prozessor: Intel» nimm `x64`. Die beiden Einträge «Source code» brauchst du nicht.

### 3a. Auf dem Mac installieren
Die App ist nicht von Apple signiert, deshalb blockiert macOS den ersten Start. Du gibst sie einmalig in den Systemeinstellungen frei, ein Terminal-Befehl ist dafür nicht nötig:

1. Die heruntergeladene `.dmg` per Doppelklick öffnen und **Demo Studio** in den Ordner **Programme** ziehen.
2. Demo Studio im Ordner Programme per Doppelklick starten. macOS meldet, dass die App nicht geöffnet werden kann. Die Meldung mit **Fertig** schliessen.
3. **Systemeinstellungen → Datenschutz & Sicherheit** öffnen und nach unten zum Abschnitt «Sicherheit» scrollen.
4. Beim Hinweis zu «Demo Studio» auf **Dennoch öffnen** klicken und mit deinem Mac-Passwort oder Touch ID bestätigen.
5. Im folgenden Dialog nochmals **Dennoch öffnen** wählen.

Ab dem zweiten Start öffnet sich die App normal per Doppelklick. Nach einem Update auf eine neue Version sind die Schritte 2 bis 5 einmal zu wiederholen.

Ganz ohne Warnung startet eine Mac-App nur, wenn sie mit einem Apple-Entwicklerkonto signiert und von Apple notarisiert ist. Das ist für eine spätere Version vorgesehen.

### 3b. Unter Windows installieren
1. Die heruntergeladene `Demo.Studio.Setup.<Version>.exe` per Doppelklick starten.
2. Erscheint die blaue Meldung «Der Computer wurde durch Windows geschützt», auf **Weitere Informationen** und dann auf **Trotzdem ausführen** klicken.
3. Das Setup installiert die App und startet sie. Danach findest du Demo Studio im Startmenü.

### 4. Erster Start
Die App prüft deine Umgebung und führt dich durch die Einrichtung (siehe oben, «Einrichtung beim ersten Start»). Sie lädt dabei einmalig eine Browser-Komponente herunter, das dauert einige Minuten. Sind alle Punkte grün, kannst du den ersten Videolink einfügen.

Hilfe bei Problemen steht in [docs/INSTALL.de.md](docs/INSTALL.de.md).

## Updates
Die App prüft kurz nach dem Start, ob auf GitHub eine neuere Version veröffentlicht ist. Dann erscheint oben rechts der Knopf **Update auf x.y.z**. Ein Klick lädt das passende Installationsprogramm in den Ordner «Downloads», prüft es und öffnet es:

- **Windows:** Das Setup startet, Demo Studio schliesst sich und wird ersetzt.
- **macOS:** Das Disk-Image öffnet sich. Demo Studio beenden und die neue App in den Ordner **Programme** ziehen (ersetzen). Beim ersten Start der neuen Version ist die Freigabe unter «Datenschutz & Sicherheit» einmal zu wiederholen.

Unter «Einrichtung» steht die installierte Version, dort lässt sich die Prüfung auch von Hand starten. Während ein Bau läuft, startet kein Update. Bibliothek, Einstellungen und Warteschlange bleiben erhalten.

## Regeln, die immer gelten
- Alle Daten in den Demos sind fiktiv.
- Fakten stammen nur aus offiziellen Herstellerquellen.
- Logos von Drittanbietern werden nicht verwendet.
- Jede Demo zeigt einen sichtbaren Hinweis darauf.
- Videos werden angesehen, aber nicht heruntergeladen. Eine Anmeldung bei YouTube ist nicht nötig.
- Eine Demo gilt erst dann als **fertig**, wenn der Validator und der Durchklick-Test bestanden sind und kein Schritt widersprüchlich ist.

## Für Entwickler
```bash
npm ci
npm run dev          # App im Entwicklungsmodus
npm test             # Unit-Tests (Vitest)
npx playwright test  # E2E-Tests (Electron)
npm run dist:mac     # Pakete bauen (macOS); dist:win für Windows
```

Technik: Electron, React und TypeScript. Der Skill wird beim Build aus dem privaten Repository `guykru/demo-from-video` eingepackt. Zur Laufzeit liest die App von GitHub nur die öffentliche Release-Liste dieses Repositorys, um Updates zu finden.

### Neue Version veröffentlichen
Auf GitHub unter **Actions → Release → Run workflow** (Branch `main`) die neue Versionsnummer eingeben, zum Beispiel `0.1.2`, und starten. Der Ablauf

1. schreibt die Version in `package.json`,
2. legt den Tag `v0.1.2` und das GitHub-Release als Entwurf an,
3. startet den Paketbau, der die drei Installationsdateien an das Release hängt (etwa 15 Minuten).

Bis alle drei Dateien angehängt sind, ist das Release ein Entwurf (Draft): nur du siehst ihn, Nutzern wird noch nichts angeboten. Danach wird es automatisch veröffentlicht und ist die neueste Version. Bleibt es ein Entwurf, ist ein Paketbau fehlgeschlagen: unter **Actions → CI** den Lauf öffnen und **Re-run failed jobs** wählen. Hilft das nicht (zum Beispiel weil sich die Paketbau-Einstellungen inzwischen geändert haben), unter **Actions → CI → Run workflow** auf `main` im Feld «release_tag» den Tag eintragen, zum Beispiel `v0.1.5`: das baut den Stand dieses Tags neu und hängt die Pakete an den Entwurf. An ein veröffentlichtes Release wird nichts mehr angehängt; Releases bitte nur über diesen Ablauf anlegen, nicht von Hand auf der Release-Seite.

Bleibt das Feld leer, wird die Version aus `package.json` veröffentlicht. Eine Version, die schon existiert oder älter ist als die neueste, lehnt der Ablauf ab. Installierte Apps bieten das Update danach über den Update-Knopf an. Für den Paketbau braucht das Repository das Secret `SKILL_DEPLOY_KEY`.
