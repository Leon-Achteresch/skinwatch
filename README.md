<img src="assets/icon.svg" width="64" height="64" alt="">

# Skinwatch

Vergleicht CS2-Skin-Preise auf vielen Marktplätzen nach allen Gebühren und rechnet aus: „Ich verkaufe X und kaufe Z. Wo mache ich was, damit ich am wenigsten zahle?“ Skinwatch handelt nie selbst.

## Aufbau

| Teil | Ordner | Aufgabe |
|---|---|---|
| Dienst | `crates/` | holt Preise, speichert sie in SQLite, rechnet den Plan |
| Mac- und Windows-App | `src-tauri/` | Fenster, Menüleiste, Mitteilungen, macOS-Widget (`widget/`) |
| iPhone-App | `mobile/` | zeigt dieselbe Oberfläche, holt alles vom Server |
| Oberfläche | `src/` | einmal für alle Geräte (React, TypeScript) |
| Server einrichten | `deploy/` | ein Skript für einen gemieteten Linux-Server |

Getestet ist nur auf dem Mac, das iPhone im Simulator. Windows und Linux sind vorbereitet, aber ungeprüft.

## Auf dem Mac starten

1. `bun install`
2. Entwickeln: `npx tauri dev`
3. App mit Widget bauen: `APPLE_SIGNING_IDENTITY="Apple Development" npx tauri build --bundles app`

Die App liegt danach in `target/release/bundle/macos/Skinwatch.app`. Ohne Server läuft der Dienst in der Mac-App selbst.

## Server einrichten

Voraussetzung: Ubuntu oder Debian, mindestens 2 GB RAM, Anmeldung per SSH-Schlüssel als `root`, Ports 80 und 443 offen.

1. `deploy/deploy.sh root@SERVER-IP`, mit eigener Domain `deploy/deploy.sh root@SERVER-IP skins.example.org`
2. In der Mac-App unter Einstellungen, Server auf „Anmelden“ klicken, dann „Mit Code koppeln“ und den Link vom Ende des Skripts einfügen.
3. Weitere Geräte fügst du in der App unter Einstellungen, Geräte per QR-Code hinzu.

Ohne Domain nutzt das Skript `1-2-3-4.sslip.io`, einen fremden DNS-Dienst. Dasselbe Skript spielt auch Updates ein, die Daten bleiben.

| Aufgabe auf dem Server | Befehl in `/opt/skinwatch` |
|---|---|
| neuer Kopplungslink | `docker compose exec server skinwatch-server pair` |
| Meldungen ansehen | `docker compose logs --tail 50 server` |
| Kopien ansehen | `docker compose run --rm backup restore` |
| Kopie 3 zurückholen | `docker compose stop server; docker compose run --rm backup restore 3; docker compose start server` |

Jeden Tag prüft der Server die Datenbank und legt eine Kopie an (1 = Montag bis 7 = Sonntag). Steht in `docker compose logs backup` ein `FEHLER`, ist die Datenbank beschädigt, und die alten Kopien bleiben erhalten. Der Stand vor dem Zurückholen bleibt als `skinwatch-vor-restore-….db` im Volume `data`.

- Sind deine Listen plötzlich leer, war die Datenbank beschädigt und der Server hat neu begonnen. Die letzte gute Kopie heißt dann `vor-schaden`: `docker compose run --rm backup restore vor-schaden`, davor den Server stoppen, danach starten.
- Die Kopien liegen auf derselben Festplatte und enthalten weder API-Schlüssel noch Geräte.

## Anmeldung und Preisdatenbank mit Supabase

Beides ist freiwillig. Ohne diese Angaben koppelst du Geräte wie bisher mit Code, und Preise liegen nur in SQLite.

| Variable | Inhalt |
|---|---|
| `SKINWATCH_SUPABASE_URL` | Adresse von Supabase, im selben Docker-Netz zum Beispiel `http://supabase-envoy:8000` |
| `SKINWATCH_SUPABASE_KEY` | der anon-Schlüssel |
| `SKINWATCH_OWNER` | E-Mail des einzigen Kontos, das hineindarf |
| `DATABASE_URL` | `postgres://skinwatch:PASSWORT@supabase-db:5432/postgres` |

Die ersten drei gehören zusammen. Fehlt eine davon, startet der Server nicht und sagt warum.

1. In Supabase Studio dein Konto mit E-Mail und Passwort anlegen.
2. Danach neue Anmeldungen sperren: `GOTRUE_DISABLE_SIGNUP=true`. Beides muss fertig sein, bevor du `SKINWATCH_OWNER` setzt. E-Mails werden nicht bestätigt, sonst könnte sich ein Fremder mit deiner Adresse zuerst anmelden.
3. Für die Preise eine eigene Rolle anlegen, das Schema `skinwatch` legt der Server selbst an:
   ```sql
   create role skinwatch login password 'PASSWORT';
   grant create on database postgres to skinwatch;
   ```
4. Den Server mit Supabase verbinden:
   - **Supabase läuft in Coolify:** das Image `skinwatch` auf dem Server bauen wie in `deploy/deploy.sh`, in Coolify einen Dienst aus `deploy/coolify.yaml` anlegen und die Variablen dort eintragen. `SUPABASE_NETWORK` ist das Docker-Netz von Supabase, es heißt wie die UUID des Dienstes. Die Adresse von Supabase steht schon in der Datei.
   - **Skinwatch kommt aus `deploy/deploy.sh`:** die Variablen in `/opt/skinwatch/.env` eintragen und das Skript noch einmal starten. Skinwatch hat dort ein eigenes Netz. Nimm für `SKINWATCH_SUPABASE_URL` also die öffentliche https-Adresse. `DATABASE_URL` geht nur, wenn die Datenbank über ein privates Netz erreichbar ist.
5. Mac- und iPhone-App mit deiner Adresse bauen, dann musst du sie nicht eintippen: `VITE_SKINWATCH_SERVER=https://skins.example.org` vor den Baubefehl setzen.

- Die Verbindung zu Postgres ist nicht verschlüsselt. Sie gehört in ein privates Netz, direkt an Port 5432 der Datenbank und nicht an den Pooler.
- Die Preise brauchen rund 2 GB im Jahr. Ist Postgres weg, läuft Skinwatch weiter und trägt die Preise beim nächsten Abruf nach.
- Listen, Alarme, Inventar und Loadouts bleiben in SQLite und damit in den täglichen Kopien. Die Preise in Postgres sicherst du mit Supabase.

## API-Schlüssel

Die meisten Seiten brauchen keinen Schlüssel. Für echte Preise von CS.Money, BUFF Market, SkinLand und SkinFlow braucht es einen kostenlosen Schlüssel von CSMarketAPI, einzutragen unter Marktplätze. Der Schlüssel liegt im Schlüsselbund des Macs oder auf deinem Server.

## Grenzen

- Preise beim Verkaufen sind Schätzungen: eigener Angebotspreis, gedeckelt durch echte Verkäufe oder das billigste Angebot.
- Steam wird nur abgefragt, wenn du einen Skin öffnest oder selbst aktualisierst. Automatische Abfragen verbieten die Steam-Regeln.
- Steam-Guthaben zählt nicht als Geld.
- Gebühren ohne offizielle Quelle sind in der App markiert und lassen sich dort ändern.
- Die Preisdaten mancher Seiten sind nur für private Nutzung gedacht. Vor einer Veröffentlichung der App die Nutzungsbedingungen klären.

## Tests

- `cargo nextest run --workspace` und `cargo clippy --workspace --all-targets -- -D warnings`
- `npx tsc --noEmit` und `npx vitest run`
- `widget/test.sh`

Oberfläche mit Beispieldaten: `npx vite`, dann `http://localhost:1420`. Schalter: `?ios`, `?remote`, `?offline`, `?empty`, `?onboarding`, `?web&unpaired`.
