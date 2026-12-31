# 3D-Ansicht

Zeigt jede Waffe, jedes Messer und jeden Handschuh aus Counter-Strike 2 drehbar im Browser, mit richtigem Muster und richtiger Abnutzung. Der Skinwatch-Server liefert die Dateien nur an angemeldete Geräte aus.

Modelle, Texturen, Töne und Shader gehören Valve und sind nur für den privaten Gebrauch. Sie kommen nie ins Repo.

| Ordner | Aufgabe |
|---|---|
| `viewer/` | die Ansicht selbst (TypeScript, three.js), läuft in einem iframe der App |
| `pipeline/` | holt die Spieldateien von Steam und macht daraus Webdateien |
| `build.sh` | führt alles in der richtigen Reihenfolge aus |

## Dateien bauen

Voraussetzung: macOS, 45 GB frei, `node` ab 24, `bun`, `git`, `curl`, `cwebp` und `ffmpeg` (`brew install webp ffmpeg`). Ein Steam-Konto oder das Spiel braucht es nicht.

1. `nice -n 15 viewer3d/build.sh`
2. Etwa drei Stunden warten. Beim ersten Mal lädt es rund 11 GB, danach macht es nur Neues.
3. Der fertige Ordner ist `viewer3d/work/delivery`.

Alles landet in `viewer3d/work`. Mit `CS2_DIR=/anderer/ordner` liegt es woanders. `EXTRACT_JOBS` und `PACK_JOBS` sagen, wie viele Prozesse gleichzeitig rechnen (sonst 3).

## Nur die Karten für Matches

1. `cd viewer3d/pipeline && node maps.mjs` lädt etwa 100 MB und schreibt Wände und Übersichtsbilder nach `delivery/maps`. Das dauert wenige Minuten und braucht nur `node` und `cwebp`.
2. `bun light.ts ../work/delivery/maps` rechnet Farben, Flächen und Licht jeder Karte vor und schreibt `<Karte>.v3.world`. Das dauert 1 bis 6 Minuten pro Karte. Einzelne Karten: `bun light.ts ../work/delivery/maps de_mirage de_nuke`. `WORKERS=3` begrenzt, wie viele Kerne rechnen.

Fehlt diese Datei, baut das Gerät die Karte aus den Wänden selbst, mit gröberem Licht. Nach Änderungen an `src/features/matches/replay/world` (Flächen, Licht, Farben, Dateiformat) läuft Schritt 2 neu. Vorher in `src/features/matches/replay/world/name.ts` die Nummer im Dateinamen um eins erhöhen. So laden alle Geräte die neuen Dateien, und ältere Apps behalten ihre. Texturen und Himmel der Match-Ansicht rechnet die App selbst aus, dafür gibt es keine Dateien.

## Figuren, Waffen und Bewegungen für Matches

`node build.mjs --categories replay` (läuft im ganzen Bau mit) schreibt nach `extracted/viewer/replay`:

| Datei | Inhalt |
|---|---|
| `gear.json` | Modelle für Messer, Granaten, Bombe und die zwei Grundfiguren |
| `hands/<Waffe>.bin` | Bewegungen für die Sicht aus den Augen |
| `body/rifle.bin`, `pistol.bin`, `knife.bin` | Stehen, Laufen, Gehen, Ducken, Springen und Leiter für die Sicht von außen, je Haltung |
| `body/<Waffe>.bin` | Ziehen, Halten, Nachladen, Schießen, Werfen und Legen von außen |
| `body/shared.bin` | Sterben, Zucken, Blenden, Entschärfen, Atmen |
| `fire.json` | Mündungsfeuer, Rauch, Licht und Hülsen je Waffe, dazu Flammen am Boden und die Explosion, umgerechnet aus den Partikel-Dateien des Spiels |

Zusammen sind das etwa 18 MB. Die App lädt je Runde nur die Dateien der Waffen, die jemand trägt. Das Mündungsfeuer spielt `src/features/matches/replay/original/fire.ts` ab, jeder Schuss sieht beim Zurückspulen wieder gleich aus. `pack.mjs` nimmt die Dateien samt Modellen und Texturen mit, Körper höchstens mit 1024 Punkten Kantenlänge. Jede Textur gibt es zusätzlich klein unter `extracted/1024` und `extracted/512`, zusammen etwa 0,8 GB. Die Match-Ansicht lädt damit andere Spieler sofort und schärft nur die eigene Waffe nach. Fehlen sie, zeigt die Match-Ansicht ihre selbst gebauten Figuren und Waffen.

## Töne für Matches

`node sounds.mjs` läuft im ganzen Bau nach `build.mjs` und braucht dessen `replay/hands`. Es lädt etwa 110 MB und schreibt nach `extracted/viewer/replay`:

| Datei | Inhalt |
|---|---|
| `sounds.json` | je Ton-Ereignis des Spiels Lautstärke, Tonhöhe, Hörweite, Hall, Wände und Folge-Töne, dazu Schuss und Magazin je Waffe und die Töne je Bewegung mit ihrer Zeit |
| `sounds/world.bin` | Schritte, Treffer, Granaten, Bombe, Einschläge, Ansagen und alles, was mehrere Waffen teilen (etwa 10 MB) |
| `sounds/<Waffe>.bin` | die Töne, die nur diese Waffe braucht |

Eine `.bin` ist eine Reihe von MP3-Dateien, `packs` in `sounds.json` nennt Namen und Längen. Was im Spiel schon MP3 ist, bleibt unverändert, der Rest wird von `ffmpeg` mit bester Qualität umgewandelt. Wann welcher Ton kommt, steht in `src/features/matches/replay/original/score.ts`, das Abspielen in `voices.ts`. Den Untergrund für Schritte und Einschläge nimmt die App von der Fläche, die sie dort zeigt, weil sie die echten Karten nicht kennt.

Der Server gibt die Karten erst heraus, wenn im selben Ordner auch die `index.html` aus dem ganzen Bau liegt.

## Auf den Server bringen

1. Inhalt von `delivery` in das Volume `viewer` des Servers kopieren, zum Beispiel mit `rsync -a --delete-after --delay-updates viewer3d/work/delivery/ root@SERVER:/var/lib/docker/volumes/NAME/_data/`
2. `SKINWATCH_VIEWER_DIR` zeigt auf diesen Ordner. In `deploy/compose.yaml` und `deploy/coolify.yaml` steht das schon.
3. In der App einen Skin öffnen und auf das Bild tippen.

Ohne die Variable oder mit leerem Ordner zeigt die App weiter die Bilder von Steam.

Geräte merken sich die Dateien ein Jahr lang. `pack.mjs` schreibt deshalb eine Kennung in `index.html`, die an jeder Datenadresse hängt (`?v=…`). Ändern sich Daten, ändert sich die Kennung, und die Geräte laden neu.

## Neue Skins nach einem Spiel-Update

1. In `pipeline/lib/depot.mjs` die Zahl `MANIFEST` ersetzen: das neueste Manifest von Depot 2347770, zum Beispiel von SteamDB.
2. In `pipeline/lib/catalog.mjs` unter `PIN` den neuesten Commit von `ByMykel/CSGO-API` eintragen.
3. `build.sh` noch einmal ausführen und den Ordner wieder kopieren.

## Am Viewer arbeiten

1. `cd viewer3d/viewer && npm ci`
2. `CS2_WEB=/pfad/zu/delivery npm run dev`, dann `http://localhost:5173`
3. In der App mit Beispieldaten: `VITE_VIEWER_URL=http://localhost:5173 npx vite`
4. Prüfen: `npm test` und `npm run build`

App und Viewer reden über `postMessage`. Die App schickt:

| Nachricht | Inhalt |
|---|---|
| `cs3d:load` | `id`, `name` und `options`: `float`, `seed`, `stattrak` (Zählerstand), `nametag` (Text auf dem Namensschild), `stickers` (JSON-Liste aus `name`, `slot`, `x`, `y`, `rotation` in Grad und `wear` von 0 bis 1), `view: 'fpv'` für die Hand, `loadout_weapon`, `loadout_gloves`, `loadout_agent`. Statt des Namens gehen auch `def` und `paint` |
| `cs3d:inspect` | spielt die Inspektion ab |
| `cs3d:reset` | stellt die Ansicht zurück |
| `cs3d:capture` | macht mit dieser `id` ein Bild der Ansicht |

Stickerbilder lädt der Viewer von `sticker/<Name>` neben seiner `index.html`. In der App liefert sie der Server.

Der Viewer antwortet:

| Nachricht | Bedeutung |
|---|---|
| `cs3d:ready` | bereit für `cs3d:load` |
| `cs3d:loaded` | das Teil mit dieser `id` ist zu sehen |
| `cs3d:error` | `code` ist `unknown` (Name nicht gefunden), `files` (Datei fehlt) oder `webgl` (Gerät kann kein 3D) |
| `cs3d:lost` | das Gerät hat die Grafik beendet, der Viewer startet neu und meldet sich wieder mit `cs3d:ready` |
| `cs3d:picture` | das Bild zu `cs3d:capture` mit derselben `id`, `data` ist eine JPEG-Daten-URL |
| `cs3d:key` | Escape oder Pfeiltaste, damit die App reagieren kann |

Die Tasten A und D drehen das Modell nach links und rechts, außer in der Hand.

Zum Ausprobieren gehen dieselben Angaben auch in der Adresse: `?name=AK-47 | Case Hardened&float=0.1&seed=661`.
