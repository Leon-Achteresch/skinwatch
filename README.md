<img src="src-tauri/icons/icon.svg" width="96" height="96" alt="">

# Skinwatch

Vergleicht CS2-Skin-Preise auf vielen Marktplätzen nach allen Gebühren und rechnet aus: „Ich verkaufe X und kaufe Z. Wo mache ich was, damit ich am wenigsten zahle?“ Skinwatch handelt nie selbst.

![Das Dashboard mit Beispieldaten: Depotwert, Tipps, Positionen und lohnende Trade-Ups](public/landing/start.webp)

Ausprobieren: [skinwatch.leon-achteresch.de](https://skinwatch.leon-achteresch.de)

| Ansicht | Was sie zeigt |
|---|---|
| Dashboard | Depotwert mit Verlauf, deine Positionen, beobachtete Skins, lohnende Trade-Ups und was du als Nächstes tun kannst |
| Inventar | was dein Depot wert ist, was sich bewegt hat, was du bezahlt hast und dein Gewinn |
| Tauschplan | was du wo verkaufst und kaufst, was übrig bleibt und ob ein direkter Tausch billiger ist |
| Trade-Ups | Verträge durchrechnen und speichern, dazu welche, die sich gerade im Schnitt lohnen |
| Kisten | was jede Kiste mit Schlüssel im Schnitt zurückgibt, mit Rendite, Gewinnchance und Trend |
| Alarme | Wunschpreise, Schnäppchen und wann Handelssperren enden |
| Marktplätze | welche Seiten gerade Preise liefern und welche Gebühren gelten |
| Loadout, Anprobe | Ausrüstung für beide Seiten planen und in 3D ansehen, passende Farben zuerst |
| Vorschläge | deine KI zieht dir Looks an, du bewertest jedes Teil und sie bekommt deine Antwort |
| Matches | Demos deiner Spiele: Highlights und Fehler als Szenen in 3D, Noten, Trainingsplan, Vergleich mit Profis und Notizen deiner KI |
| Profil | Name, Bild, Lieblingsskin, Zahlen und Abzeichen |
| Einstellungen | Konto, Geräte, Sicherheit, KI-Zugang, Mitteilungen, hell oder dunkel, Datenexport |

## Aufbau

| Teil | Ordner | Aufgabe |
|---|---|---|
| Server | `crates/` | holt Preise, rechnet den Plan, speichert alles in Postgres |
| Mac- und Windows-App | `src-tauri/` | Fenster, Menüleiste, Mitteilungen, macOS-Widget (`widget/`), holt nebenbei Preise und liefert sie an den Server |
| iPhone-App | `mobile/` | zeigt dieselbe Oberfläche, holt alles vom Server |
| Oberfläche | `src/` | einmal für alle Geräte (React, TypeScript) |
| Server einrichten | `deploy/` | ein Skript für einen gemieteten Linux-Server |
| Demos auswerten | `demo/`, `crates/matches/` | liest CS2-Demos im Browser (als WebAssembly), in der Mac-App und auf dem Server, rechnet Werte und Trainingsplan |
| 3D-Ansicht | `viewer3d/` | baut aus den Spieldateien die drehbare Ansicht, siehe `viewer3d/README.md` |

Getestet ist nur auf dem Mac, das iPhone im Simulator. Windows und Linux sind vorbereitet, aber ungeprüft.

## Herunterladen

Die fertige App für Macs mit Apple-Chip ab macOS 14 liegt unter [Releases](https://github.com/Leon-Achteresch/skinwatch/releases/latest).

1. `.dmg` öffnen und Skinwatch in den Ordner „Programme“ ziehen.
2. Beim ersten Start meldet macOS, dass es die App nicht prüfen konnte, denn sie ist nicht von Apple beglaubigt. Öffne sie dann unter Systemeinstellungen, Datenschutz & Sicherheit, „Dennoch öffnen“.

Die App sucht beim Start und alle 6 Stunden bei GitHub nach einer neuen Version, lädt sie und prüft ihre Signatur. Danach zeigt sie „Neu starten“. Selbst gebaute Apps aktualisieren sich nicht. Die App aus den Releases meldet sich an `skinwatch.leon-achteresch.de` an. Für einen eigenen Server baust du sie selbst, siehe unten.

## Im Browser als App

Am Handy oder an anderen Rechnern reicht der Browser. Öffne die Adresse deines Servers und leg Skinwatch als App ab:

- **iPhone und iPad:** in Safari auf Teilen, dann „Zum Home-Bildschirm“
- **Android:** in Chrome im Menü „App installieren“
- **Rechner:** in Chrome oder Edge das Symbol zum Installieren in der Adresszeile

Danach schaltest du unter Einstellungen, Mitteilungen „Hier Bescheid geben“ ein, auf jedem Gerät einzeln. Sie kommen auch, wenn Skinwatch zu ist. Auf dem iPhone geht das nur in der abgelegten App, nicht in Safari selbst. Die Adresse muss mit https beginnen.

## Auf dem Mac starten

Die App braucht einen Server. Setz seine Adresse vor jeden Baubefehl, sonst fragt die App beim Anmelden danach.

1. `bun install`
2. `export VITE_SKINWATCH_SERVER=https://skins.example.org`
3. Entwickeln: `npx tauri dev`
4. App mit Widget bauen: `APPLE_SIGNING_IDENTITY="Apple Development" npx tauri build --bundles app`

Die App liegt danach in `target/release/bundle/macos/Skinwatch.app`. Beim ersten Start meldest du dich an. Listen, Alarme, Loadouts und Inventar, die schon auf diesem Mac liegen, kommen dabei in das Konto des Betreibers. Gelöscht wird nichts.

Solange die Mac-App läuft und der Betreiber angemeldet ist, holt sie selbst Preise und liefert sie an den Server. So kommen auch Seiten herein, die den Server abweisen. Pausieren kannst du das unter Einstellungen, App.

## Server einrichten

Voraussetzung: Ubuntu oder Debian, mindestens 2 GB RAM, Anmeldung per SSH-Schlüssel als `root`, Ports 80 und 443 offen.

1. Supabase vorbereiten, siehe unten, und die Werte auf dem Server in `/opt/skinwatch/.env` eintragen.
2. `deploy/deploy.sh root@SERVER-IP`, mit eigener Domain `deploy/deploy.sh root@SERVER-IP skins.example.org`
3. Die Adresse vom Ende des Skripts öffnen und mit E-Mail und Passwort anmelden. Das geht auf jedem Gerät, auch am Handy im Browser.

Ohne Domain nutzt das Skript `1-2-3-4.sslip.io`, einen fremden DNS-Dienst. Dasselbe Skript spielt auch Updates ein, die Daten bleiben.

| Aufgabe auf dem Server | Befehl in `/opt/skinwatch` |
|---|---|
| Meldungen ansehen | `docker compose logs --tail 50 server` |
| Kopien ansehen | `docker compose run --rm backup restore` |
| Kopie 3 zurückholen | `docker compose stop server; docker compose run --rm backup restore 3; docker compose start server` |

Jeden Tag prüft der Server die Datenbank und legt eine Kopie an (1 = Montag bis 7 = Sonntag). Steht in `docker compose logs backup` ein `FEHLER`, ist die Datenbank beschädigt, und die alten Kopien bleiben erhalten. Der Stand vor dem Zurückholen bleibt als `skinwatch-vor-restore-….db` im Volume `data`.

- Eine zurückgeholte Kopie ersetzt beim nächsten Start auch den Stand in Postgres.
- Ohne `DATABASE_URL` gilt: Sind deine Listen plötzlich leer, war die Datenbank beschädigt und der Server hat neu begonnen. Die letzte gute Kopie heißt dann `vor-schaden`: `docker compose run --rm backup restore vor-schaden`, davor den Server stoppen, danach starten. Mit Postgres kommen die Listen von selbst zurück.
- Die Kopien liegen auf derselben Festplatte und enthalten nur die Datenbank, nicht die Dateien aus der nächsten Tabelle.
- In den Kopien stehen nur die Listen des Betreibers. Die Listen aller anderen Konten sichert Postgres, ohne `DATABASE_URL` gibt es davon keine Kopie.

Neben der Datenbank liegen im Volume `data` diese Dateien. Nur der Server kann sie lesen:

| Datei | Inhalt | Wenn sie fehlt |
|---|---|---|
| `devices.json` | angemeldete Geräte und wohin ihre Mitteilungen gehen | alle melden sich neu an |
| `push.key` | Schlüssel für Mitteilungen im Browser, entsteht beim ersten Start | alle schalten Mitteilungen neu ein |
| `recovery.json` | Wiederherstellungscodes, nur als Prüfsumme | alle erstellen einen neuen Code |
| `legal.json` | Impressum und Hoster | du trägst beides neu ein |
| `keys.json` | API-Schlüssel der Marktplätze | du trägst sie neu ein |
| `steam-bot.json` | Anmeldung des zweiten Steam-Kontos, ohne Passwort | `steam-login` noch einmal ausführen |
| `match-loading.json`, auch in `accounts/ID` | Zugangscode für den Match-Verlauf, solange das Laden an ist | das Konto schaltet das Laden neu ein |

## Supabase vorbereiten

Supabase prüft die Anmeldung und speichert die Konten und die Preise.

| Variable | Inhalt |
|---|---|
| `SKINWATCH_SUPABASE_URL` | Adresse von Supabase, im selben Docker-Netz zum Beispiel `http://supabase-envoy:8000` |
| `SKINWATCH_SUPABASE_KEY` | der anon-Schlüssel |
| `SKINWATCH_OWNER` | E-Mail des Betreibers, dieses Konto verwaltet den Server |
| `DATABASE_URL` | `postgres://skinwatch:PASSWORT@supabase-db:5432/postgres` |
| `SKINWATCH_SUPABASE_ADMIN_KEY` | der service_role-Schlüssel |

Fehlt eine der ersten drei, startet der Server nicht und sagt warum. Die beiden anderen sind freiwillig:

- Ohne `DATABASE_URL` liegt alles nur in der SQLite-Datei des Servers.
- Ohne `SKINWATCH_SUPABASE_ADMIN_KEY` können Nutzer in der App nur ihr Passwort ändern. Mit ihm auch die E-Mail ändern, ein vergessenes Passwort zurücksetzen und ihr Konto löschen. Der Schlüssel darf in Supabase alles. Er gehört nur auf den Server, nie in die App und nie ins Repo.

1. In Supabase Studio dein Konto mit E-Mail und Passwort anlegen. Mach das vor Schritt 2: E-Mails werden nicht bestätigt, sonst könnte sich ein Fremder mit deiner Adresse zuerst registrieren.
2. Festlegen, wer hineindarf. `GOTRUE_MAILER_AUTOCONFIRM=true` muss in beiden Fällen gesetzt sein.
   - **Jeder darf sich registrieren:** `GOTRUE_DISABLE_SIGNUP=false`
   - **Niemand Neues:** `GOTRUE_DISABLE_SIGNUP=true`. Konten, die es schon gibt, bleiben.
3. Für die Datenbank eine eigene Rolle anlegen, das Schema `skinwatch` legt der Server selbst an:
   ```sql
   create role skinwatch login password 'PASSWORT';
   grant create on database postgres to skinwatch;
   ```
4. Den Server mit Supabase verbinden:
   - **Supabase läuft in Coolify:** das Image `skinwatch` auf dem Server bauen wie in `deploy/deploy.sh`, in Coolify einen Dienst aus `deploy/coolify.yaml` anlegen und die Variablen dort eintragen. `SUPABASE_NETWORK` ist das Docker-Netz von Supabase, es heißt wie die UUID des Dienstes. Die Adresse von Supabase steht schon in der Datei.
   - **Skinwatch kommt aus `deploy/deploy.sh`:** die Variablen in `/opt/skinwatch/.env` eintragen, eine pro Zeile als `NAME=WERT`. Skinwatch hat dort ein eigenes Netz. Nimm für `SKINWATCH_SUPABASE_URL` also die öffentliche https-Adresse. `DATABASE_URL` geht nur, wenn die Datenbank über ein privates Netz erreichbar ist.

- Die Verbindung zu Postgres ist nicht verschlüsselt. Sie gehört in ein privates Netz, direkt an Port 5432 der Datenbank und nicht an den Pooler.
- In Postgres stehen Listen, Alarme, Loadouts, Einstellungen, Inventar und Preise, jeweils in eigenen Tabellen. Die Tabelle `instances` zeigt, welcher Rechner wann welche Seiten geliefert hat. Sichern musst du das mit Supabase.
- Die SQLite-Datei des Servers ist dann nur ein Zwischenspeicher. Ist sie weg, holt der Server beim Start alles aus Postgres zurück.
- API-Schlüssel, die Steam-Sitzung und die Zugangsschlüssel der Geräte kommen nie nach Postgres.
- Die Preise brauchen rund 2 GB im Jahr. Ist Postgres weg, läuft Skinwatch weiter und trägt alles nach, sobald es wieder da ist.

## Konten

| | Betreiber | Alle anderen |
|---|---|---|
| Eigene Listen, Alarme, Loadouts, Inventar | ja | ja |
| Preise sehen, Seiten und Gebühren für sich einstellen | ja | ja |
| API-Schlüssel, Abstand beim Laden | ja | nein |
| Eigene Geräte liefern Preise | ja | nein, sonst könnte jeder falsche Preise einschleusen |

- Ein Konto sieht nie die Daten eines anderen. Fragt der Server eine Seite einzeln pro Skin, sieht ein Konto dort nur Preise ab dem Moment, in dem es sich den Skin gemerkt hat. Sonst würde es verraten, was andere beobachten.
- Grenzen: 100 Konten und 3 neue Konten pro Tag und Internetanschluss. Alle außer dem Betreiber haben höchstens 300 Einträge, 2.000 Einkäufe, 20 Geräte und ein Inventar bis 1,5 MB, das reicht für 1.000 Waffen mit Stickern.
- **Passwort vergessen:** Der Server verschickt keine E-Mails. Darum erstellt sich jeder vorher unter Einstellungen, Sicherheit einen Wiederherstellungscode. Mit E-Mail und Code setzt er beim Anmelden ein neues Passwort. Dabei werden alle Geräte abgemeldet, und der Code gilt nicht mehr. Ohne Code setzt du das Passwort in Supabase Studio neu.
- **Daten mitnehmen:** „Daten exportieren“ unter Einstellungen, Daten lädt alles aus dem eigenen Konto als JSON-Datei.
- **Konto löschen:** „Konto löschen“ unter Einstellungen, Daten entfernt das Konto in Supabase und alle Daten auf dem Server und in Postgres. In den Sicherungen von Postgres bleiben sie, bis du diese löschst. Das Konto des Betreibers lässt sich in der App weder löschen noch auf eine andere E-Mail umstellen, sie steht in `SKINWATCH_OWNER`.
- Ohne `SKINWATCH_SUPABASE_ADMIN_KEY` löschst du ein Konto von Hand:
  1. den Nutzer in Supabase Studio löschen, seine ID vorher merken
  2. den Server stoppen
  3. im Volume `data` den Ordner `accounts/ID` löschen und seine Geräte aus `devices.json` nehmen
  4. in Postgres im Schema `skinwatch` alle Zeilen löschen, bei denen `account` diese ID ist
  5. den Server starten

## Impressum und Datenschutz

Können andere deinen Server nutzen, brauchst du in Deutschland meist ein Impressum. Trag unter Einstellungen, Betreiber deinen Namen, deine Anschrift und deinen Hoster ein. Beides erscheint ohne Anmeldung unter `/impressum` und `/datenschutz`. Der Text ist eine Vorlage aus dem Verhalten von Skinwatch, keine Rechtsberatung.

## Mitteilungen

| Gerät | Weg |
|---|---|
| Mac- und Windows-App | die App meldet sich selbst, solange sie läuft |
| Browser und abgelegte App | über den Push-Dienst des Browsers: Google, Mozilla, Apple oder Microsoft |
| iPhone-App aus `mobile/` | noch keine, nimm dafür die abgelegte App aus Safari |

- Der Server verschlüsselt jede Mitteilung für das eine Gerät. Der Push-Dienst sieht nur, dass eine kommt, nicht was darin steht.
- Er schickt nur an diese vier Dienste. Braucht dein Server eine Freigabe für ausgehende Verbindungen: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, `*.notify.windows.com`, jeweils Port 443.
- Kommt eine Mitteilung nicht an, versucht der Server es nicht noch einmal. Der Alarm steht trotzdem in der App.

## KI-Zugang

Eine KI kann über das Model Context Protocol (MCP) dein Inventar, deine Listen und alle Preise lesen und dir Loadouts, Looks und Trade-Ups bauen. Kaufen, verkaufen oder dein Skinwatch-Konto ändern kann sie nicht.

1. Unter Einstellungen, KI-Zugang die KI auswählen: Claude Code, Codex, Cursor oder eine andere.
2. Den angezeigten Text kopieren und dort einfügen. Der Schlüssel darin steht nur einmal da.
3. Die KI fragen, zum Beispiel: „Such drei Trade-Ups bis 20 € und speicher den besten.“

- Adresse: `https://dein-server/mcp`, Streamable HTTP, der Schlüssel steht im Header `Authorization: Bearer …`. Ohne https gibt es einen Schlüssel nur am Computer selbst.
- Jeder Schlüssel gehört zu einem Konto und öffnet nur diese Adresse. Ein Konto hat höchstens 5. „Trennen“ macht einen Schlüssel sofort ungültig, sonst endet er 90 Tage nach der letzten Nutzung. „Überall sonst abmelden“ trennt auch die KIs.
- Unter „Vorschläge“ zeigt dir die KI ganze Looks aus Messer, Handschuhen und Waffen. Du gibst jedem Skin einen Daumen und einen Kommentar, die KI bekommt deine Antwort und bessert nach.
- Ist die App auf dem Computer offen, macht sie der KI dafür 3D-Bilder. Sonst sieht die KI nur die Bilder von Steam.
- Unter „Marktplätze“ kreuzt du an, wo du schon ein Konto hast. Die KI sieht das, kann es auf deinen Wunsch ändern und sucht zuerst dort. Mit „Alles auf einer Seite“ findet ihr einen Markt für Verkauf, Kauf und Auszahlung.
- Claude und ChatGPT im Browser und auf dem Handy gehen noch nicht, sie verlangen eine Anmeldung über OAuth.
- Trade-Ups und Kisten rechnet die KI zuerst mit Steam-Preisen, auf Wunsch mit allen Märkten.
- Vorschläge für Trade-Ups gibt es nur aus lauter gleichen Skins mit mittlerem Float. Gemischte Verträge rechnet die KI selbst mit `check_trade_up` durch.

## 3D-Ansicht

Die Dateien dafür baust du selbst, sie gehören Valve und liegen nicht im Repo. So geht es: `viewer3d/README.md`. Der fertige Ordner kommt in das Volume `viewer`, die Variable `SKINWATCH_VIEWER_DIR` zeigt darauf. Der Server gibt sie nur an angemeldete Geräte heraus, über Adressen, die beim Abmelden und spätestens nach 60 Tagen ablaufen. Fehlt der Ordner, zeigt die App weiter die Bilder von Steam.

## Matches auswerten

1. In der Mac-App unter „Matches“ auf „Von Steam holen“ klicken und einmal bei Steam anmelden, im Browser „Neue Matches von selbst laden“ einschalten, oder eine Demo (`.dem`, `.dem.bz2`) in das Fenster ziehen.
2. Auswählen, wer du bist. Mit verbundenem Steam-Konto weiß Skinwatch das selbst.
3. Oben im Match stehen deine Highlights und deine Fehler. Ein Klick spielt die Szenen in 3D hintereinander ab. „Üben“ hält vor jedem Fehler an und fragt, was besser wäre.

In der 3D-Ansicht siehst du das Match aus den Augen jedes Spielers, von hinten, im freien Flug oder von oben:

| Taste | Wirkung |
|---|---|
| `1` bis `0` | Spieler wählen |
| Leertaste, Pfeil links und rechts | anhalten, 3 Sekunden springen |
| Umschalt mit Pfeil links oder rechts | anhalten und ein Bild zurück oder vor |
| Mausrad, Kneifen, `+`, `-`, `Z` | zoomen in jeder Kamera, zurück auf 1× |
| Ziehen | Ausschnitt verschieben, im Stand umsehen |
| `W` `A` `S` `D` im Stand | von dieser Stelle losfliegen, im Flug dazu `Q` `E` für runter und hoch |
| `N`, `P` | nächste, vorige Runde |
| `V` | Kamera wechseln |
| `H`, `E` | nur Highlights, nur Fehler abspielen |
| `,` und `.` | vorige, nächste Szene |
| `I` | Skins des Spielers |
| `X`, `M`, `F` | Spieler durch Wände sehen, Ton, Vollbild |

Spielst du deine Highlights oder Fehler ab, steht unten, was gut oder schlecht war und wie viele Prozent Siegchance es gebracht oder gekostet hat. Der Gegner der Szene trägt einen roten Ring, der entscheidende Moment läuft in Zeitlupe. Die Kurve in der Zeitleiste zeigt die Siegchance deines Teams.

Fadenkreuz, Rückstoß, Skins mit Float und Muster, Messer und Handschuhe jedes Spielers stehen in der Demo. Ein Klick auf einen Skin öffnet ihn einzeln in 3D.

Waffen, Figuren, Hände, ihre Bewegungen, Mündungsfeuer, Flammen und Töne sind die Originale aus dem Spiel und kommen aus dem Volume `viewer`. Fehlen sie dort, nimmt die App eigene, einfachere Modelle und Töne. Oberflächen, Himmel, Rauch und Anzeige sind selbst gebaut und werden auf dem Gerät berechnet. Von den Karten stammen nur die Form der Wände und die Übersichtsbilder aus dem Spiel, deshalb sehen sie anders aus als dort.

- Eine Demo, die du selbst öffnest oder die Mac-App lädt, wird auf deinem Gerät ausgewertet. Zum Server gehen nur Werte und eine kleine Aufzeichnung, zusammen meist unter 3 MB. Darin stehen auch Namen und Steam-IDs der Mitspieler.
- Steam behält Demos etwa 30 Tage. Die Mac-App lädt fünf Demos gleichzeitig, pro Abruf höchstens 60 neue. Fertige Matches lassen sich sofort öffnen. Nach der ersten Anmeldung holt sie neue Matches beim Öffnen von „Matches“ selbst, höchstens alle 6 Stunden. Gelöschte Matches kommen nur mit „Von Steam holen“ wieder, solange Steam sie noch anbietet. Lernt der Demo-Leser etwas Neues, liest sie die zehn neuesten Matches einmal neu ein. Notizen und Titel bleiben.
- Gespeichert werden 300 Matches, für die 60 neuesten auch die 3D-Aufzeichnung. Weitere Konten haben 60 und 15.
- Matches liegen als Dateien im Ordner `matches` des Kontos im Volume `data`. Sie stehen nicht in der täglichen Kopie, nicht in Postgres und nicht im Datenexport.
- Karten und Wände für 3D und Sichtlinien holt `viewer3d/pipeline/maps.mjs`, Flächen und Licht rechnet `viewer3d/pipeline/light.ts` vor, siehe `viewer3d/README.md`. Ohne sie fehlen Karte und Wände, und die Sichtlinien kommen ungenauer aus der Demo selbst.
- Die Profiwerte in `crates/matches/src/pros.json` sind Durchschnitte aus 35 Karten. Neu bauen: Demos mit `cargo run --release -p skinwatch-demo --example read` lesen, dann `cargo run --release -p skinwatch-matches --example pros`.
- Deine KI kann alles davon lesen (`matches`, `match_report`, `match_round`, `match_kills`, `training`, `compare_with_pros`, `grenades`, `cs_knowledge` und mehr) und mit `save_match_review` Notizen an genaue Stellen im Match hängen.
- `bun run build` baut den Demo-Leser mit. Einmal vorher: `rustup target add wasm32-wasip1`.

### Neue Matches über den Server laden

Freiwillig. Jeder Nutzer schaltet es für sich ein und aus, unter „Matches“ im Browser oder unter Einstellungen, Steam. Er stimmt einem Hinweis zu und trägt seinen Zugangscode und einen Match-Code [von Steam](https://help.steampowered.com/de/wizard/HelpWithGameIssue/?appid=730&issueid=128) ein. Beim Ausschalten löscht der Server den Code sofort.

So richtest du es ein:

1. Einen Schlüssel auf https://steamcommunity.com/dev/apikey erstellen und als `SKINWATCH_STEAM_KEY` eintragen.
2. Ein zweites, leeres Steam-Konto anlegen. Es fragt Counter-Strike nach der Adresse der Demo. Nimm nie dein eigenes, Valve kann solche Konten sperren.
3. `docker compose exec server skinwatch-server steam-login` ausführen und das zweite Konto anmelden. Gespeichert wird nur ein Token, nie das Passwort.
4. Den Server neu starten. Nach etwa 200 Tagen läuft die Anmeldung ab, dann Schritt 3 und 4 wiederholen.

- **Speicherplatz:** Die Demo läuft nur durch den Arbeitsspeicher, nie auf die Festplatte. Pro Match bleiben rund 1,4 MB. Ist die Grenze von 60 Matches erreicht (Betreiber 300), ersetzt das neueste das älteste. Matches mit Notizen kommen zuletzt dran.
- **Arbeitsspeicher:** Der Server wertet eine Demo nach der anderen aus, in einem eigenen Prozess mit niedrigem Vorrang. Eine große braucht kurz etwa 1 GB, darum steht die Grenze des Containers auf 2 GB. Wird es eng, beendet Linux nur diesen Prozess.
- Der Server sieht alle 30 Minuten nach, solange ein Gerät des Kontos angemeldet ist. Klappt ein Match dreimal nicht, überspringt er es.

## API-Schlüssel

Die meisten Seiten brauchen keinen Schlüssel. Für echte Preise von CS.Money, BUFF Market, SkinLand, SkinFlow und SkinsMonkey braucht es einen kostenlosen Schlüssel von CSMarketAPI, einzutragen unter Marktplätze. Der Schlüssel liegt auf deinem Server.

## Grenzen

- Preise beim Verkaufen sind Schätzungen: eigener Angebotspreis, gedeckelt durch echte Verkäufe oder das billigste Angebot.
- Steam wird nur abgefragt, wenn du die App oder einen Skin öffnest oder selbst aktualisierst, dein Inventar und deine Matches beim Öffnen höchstens alle 6 Stunden. Automatische Abfragen verbieten die Steam-Regeln. Ausnahme ist „Neue Matches von selbst laden“: Den Match-Verlauf gibt Steam über den Zugangscode ausdrücklich für andere Programme frei. Die Adresse der Demo kommt dagegen über das zweite Steam-Konto aus dem Spiel, dafür gibt es keine offizielle Schnittstelle.
- Skins mit Handelssperre zeigt Steam nur dem angemeldeten Besitzer, ein Profil-Link reicht dafür nicht. „Gesperrte Skins holen“ im Inventar öffnet dafür in der Mac-App die Anmeldeseite von Steam. Die Anmeldung bleibt auf diesem Mac und lädt nur das Inventar und deine Matches. „Trennen“ löscht sie. Handy und Webseite sehen die Skins danach auch. Im Browser geht es ohne Mac-App: Dort führt derselbe Knopf durch zwei Steam-Seiten, deren Text du kopierst und einfügst. Direkt lesen darf eine Webseite dein Steam-Inventar nicht.
- Im Tauschplan zählt Steam-Guthaben nicht als Geld.
- Trade-Ups und Kisten rechnen zuerst mit Durchschnitten der Steam-Verkäufe. Sie kommen einmal am Tag von csgotrader.app, der Erlös wäre Steam-Guthaben. Liegt ein Durchschnitt mehr als doppelt so hoch wie das billigste Angebot anderswo, zählt der beste andere Marktplatz.
- Gebühren ohne offizielle Quelle sind in der App markiert und lassen sich dort ändern.
- Die Preisdaten mancher Seiten sind nur für private Nutzung gedacht. Vor einer Veröffentlichung der App die Nutzungsbedingungen klären.

## Neue Version veröffentlichen

1. Alles auf `main` committen. Hat sich der Server geändert, ihn zuerst aktualisieren.
2. `./release.sh 0.2.0 "Was ist neu"`

Das Skript setzt die Version, lässt alle Tests laufen, baut und signiert die App und legt den Release auf GitHub an. Es braucht `gh`, `gitleaks`, `cargo-nextest`, ein Zertifikat „Apple Development“ und den Update-Schlüssel `~/.tauri/skinwatch-updater.key` samt Passwort im Schlüsselbund (`skinwatch-updater`). Ohne diesen Schlüssel bekommt keine installierte App mehr ein Update, also gut sichern.

Wer einen Fork veröffentlicht, trägt vorher in `src-tauri/tauri.conf.json` einen eigenen Schlüssel und eine eigene Adresse ein und in `release.sh` das eigene Repo und den eigenen Server.

## Tests

- `cargo nextest run --workspace` und `cargo clippy --workspace --all-targets -- -D warnings`
- `npx tsc --noEmit` und `npx vitest run`
- `widget/test.sh`
- `cd viewer3d/viewer && npm test` und `node --test viewer3d/pipeline/lib/lib.test.mjs`

Oberfläche mit Beispieldaten: `npx vite`, dann `http://localhost:1420`. Schalter: `?login`, `?ios`, `?web`, `?windows`, `?offline`, `?empty`, `?onboarding`, `?gast`.

## Lizenz

Skinwatch steht unter der MIT-Lizenz, siehe `LICENSE`. Fremder Code steht in `THIRD-PARTY-NOTICES.md` und `viewer3d/THIRD_PARTY_NOTICES.md`, `viewer3d/pipeline/depotdownloader.patch` steht unter GPL-2.0. Logos und Namen der Marktplätze in `src/assets/markets` gehören den jeweiligen Seiten, Counter-Strike, Steam und die Skin-Bilder in `public/landing` gehören Valve. Skinwatch hat mit keinem davon etwas zu tun.
