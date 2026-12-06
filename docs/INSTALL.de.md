# Demo Studio installieren

Demo Studio macht aus einem Produktvideo eine Klick-Demo. Die App ist für das Team gedacht und ist nicht signiert. Das Betriebssystem warnt deshalb beim ersten Start. Das ist erwartet und lässt sich einmalig bestätigen.

## Voraussetzung: Claude Code

Demo Studio nutzt Claude Code auf Ihrem Rechner. Bitte vorher installieren und anmelden:

1. Claude Code installieren: <https://code.claude.com/docs/en/setup>
2. Einmal im Terminal `claude` starten und die Anmeldung im Browser abschliessen.

Danach ist keine weitere Anmeldung nötig. Demo Studio selbst fragt nie nach Zugangsdaten.

## Herunterladen

Die Installationsdateien liegen auf GitHub unter [Neueste Version](https://github.com/guykru/Demo-Studio/releases/latest), dort im Abschnitt **Assets**:

- macOS mit Apple-Chip (M1 und neuer): `Demo.Studio-<Version>-arm64.dmg`
- macOS mit Intel-Prozessor: `Demo.Studio-<Version>-x64.dmg`
- Windows: `Demo.Studio.Setup.<Version>.exe`

Welchen Chip Ihr Mac hat, zeigt das Apple-Menü unter "Über diesen Mac".

## macOS

Die App ist nicht von Apple signiert. macOS blockiert deshalb den ersten Start, und Sie geben die App einmalig in den Systemeinstellungen frei. Ein Terminal-Befehl ist dafür nicht nötig.

1. Die `.dmg`-Datei öffnen und **Demo Studio** in den Ordner **Programme** ziehen.
2. Demo Studio per Doppelklick starten. macOS meldet, dass die App nicht geöffnet werden kann. Die Meldung mit **Fertig** schliessen.
3. **Systemeinstellungen → Datenschutz & Sicherheit** öffnen und nach unten zum Abschnitt "Sicherheit" scrollen.
4. Beim Hinweis zu "Demo Studio" auf **Dennoch öffnen** klicken und mit Ihrem Mac-Passwort oder Touch ID bestätigen.
5. Im folgenden Dialog nochmals **Dennoch öffnen** wählen.
6. Ab dem zweiten Start öffnet sich die App ganz normal. Nach einem Update auf eine neue Version sind die Schritte einmal zu wiederholen.

Auf macOS 14 und älter geht es auch kürzer: im Ordner Programme mit **Rechtsklick auf Demo Studio** das Menü öffnen, **Öffnen** wählen und im Dialog nochmals **Öffnen** bestätigen.

Ganz ohne Warnung startet eine Mac-App nur, wenn sie mit einem Apple-Entwicklerkonto signiert und von Apple notarisiert ist. Das ist für eine spätere Version vorgesehen.

### Nur im Ausnahmefall: "Demo Studio ist beschädigt"

Meldet macOS **"Demo Studio" ist beschädigt und kann nicht geöffnet werden** und bietet in Datenschutz & Sicherheit kein **Dennoch öffnen** an, hilft nur das Entfernen des Download-Kennzeichens. Dazu das Programm **Terminal** öffnen, diese Zeile einfügen und mit Enter bestätigen:

```
xattr -cr "/Applications/Demo Studio.app"
```

Danach Demo Studio normal starten.

## Windows

1. `Demo.Studio.Setup.<Version>.exe` ausführen.
2. Erscheint die blaue Meldung "Der Computer wurde durch Windows geschützt" (SmartScreen), auf **Weitere Informationen** klicken und dann auf **Trotzdem ausführen**.
3. Dem Installationsassistenten folgen. Demo Studio startet anschliessend und erscheint im Startmenü.

## Erster Start: Einrichtung

Beim ersten Start prüft Demo Studio Ihre Umgebung und führt Sie durch die Einrichtung:

1. **Claude Code**: ist es installiert? Wenn nicht, zeigt die App den Link zur Anleitung oben.
2. **Anmeldung**: ist Claude Code angemeldet? Wenn nicht, im Terminal `claude` starten und anmelden, dann in der App erneut prüfen.
3. **Browser**: Demo Studio lädt einmalig einen eigenen Chromium-Browser für die Aufnahme herunter. Das dauert einige Minuten und braucht Internet.
4. **Bibliothek**: Ordner wählen, in dem die fertigen Demos gespeichert werden.

Sind alle Schritte grün, zeigt die App die Bibliothek und Sie können den ersten Videolink einfügen.

## Probleme

- Die App öffnet sich nicht (macOS): die Schritte 3 bis 5 oben (Datenschutz & Sicherheit, **Dennoch öffnen**) durchgehen.
- "Demo Studio ist beschädigt" (macOS): Abschnitt "Nur im Ausnahmefall" oben.
- Einrichtung bleibt bei Claude Code hängen: Terminal öffnen, `claude --version` ausführen. Kommt eine Fehlermeldung, Claude Code neu installieren.
