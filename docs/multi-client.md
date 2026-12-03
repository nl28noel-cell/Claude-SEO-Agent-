# Multi-Client-Plattform (ab 03.12.2026)

Ein SEO Autopilot für alle SEMSHARKS-Kunden: **eine Engine, ein Dashboard, getrennte Kundendaten**. Jede Aktion arbeitet mit einer festen `client_id` (= Slug).

| client_id | Name | Modus | Website / WordPress |
|---|---|---|---|
| `spreewald-luftaufnahmen` | Spreewald Luftaufnahmen | `production` (Pilot) | www.spreewald-luftaufnahmen.de · Blog-ID 174454219 |
| `firo-bau` | FIRO-Bau | `onboarding` (read-only) | www.fensterbau-firo.de · Blog-ID 253885978 (nie 211229520 – getrennte Alt-Verbindung) |

Registry: `clients/index.json` · Werkzeug: `tools/clients.py` (`list`, `check <id>`, `doc-id <id> <OPP>`). Eine unbekannte `client_id` wird abgewiesen – es gibt keinen Standardkunden und nichts wird geraten.

## Was je Kunde getrennt liegt

| Bereich | Ort |
|---|---|
| Konfiguration (Domain, GSC/GA4-Property, Semrush-DB, Drive-Ordner, WordPress-Site, Elementor-Vorlage, Modus) | `clients/<id>/client.json` |
| Website-Inventar, GSC-/GA4-Rohdaten, Seitenprofile | `clients/<id>/data/…` |
| Keyword-Cache | `clients/<id>/data/keyword-cache.csv` (`keyword_cache.py --client <id>`) |
| SERP-Cache + Rohdaten bezahlter Abfragen | `clients/<id>/data/serp-cache/` |
| Opportunities, Findings, Changes, Monitoring, Agent-Tasks, Evidence, Research Log, Dossiers | `clients/<id>/state/…` |
| Workflow-Spiegel | `clients/<id>/state/workflow.json` (`workflow.py mirror` schreibt jeden Kunden in seinen eigenen Ordner) |
| Dashboard-Daten | `dashboard/public/data/<id>/dashboard.json` (Kunde im Onboarding: eigener, leerer Datenbereich mit Integrationsstatus) |

Gemeinsam (bewusst): Engine-Code, Semrush-Konto (Kontostand/Reserve global), Artifact-Datenbank – dort mit Namensraum.

## Artifact-Datenbank: Namensraum je Kunde

- Jedes Dokument in `workflow`, `decisions`, `research` trägt `client` **und** `client_id`.
- Dokument-IDs: Spreewald behält seine Bestands-IDs (`OPP-04`, Legacy-Namensraum); jeder weitere Kunde `<client_id>--<OPP>` (z. B. `firo-bau--OPP-04`). Gleiche OPP-Nummern kollidieren so nie.
- **Migration 03.12.2026:** Alle 16 Spreewald-Dokumente (5 workflow, 10 decisions, 1 research) erhielten additiv `client_id = spreewald-luftaufnahmen` (versionsgesichert, atomar). Vorher/Nachher-Vergleich: Inhalte identisch bis auf `client_id`; Runner-Queue unverändert; keine Freigabe, kein Status, keine Historie verändert.

## Runner

- `workflow.py queue/preflight`: gruppiert nach `client_id` des **gespeicherten** Dokuments (nie nach Dashboard-Auswahl). Jede Action trägt `client_id` + `opp_id`. Dokument-ID außerhalb des Kunden-Namensraums → `client_mismatch`; Kunde im Onboarding → `client_read_only` (keine Jobs).
- `workflow.py check-active <dir> <db-doc-id> --client <id>`: vor jeder schreibenden Aktion; Exit 3 bei ON HOLD/REJECT, Mandanten-Mismatch oder read-only-Kunde.
- `research.py export-db/import-db <id>`: Research nur des eigenen Kunden; Fremddokumente werden übersprungen.

## WordPress-Absicherung (`tools/wordpress.py guard`)

Vor jeder Schreiboperation zuerst die Mandantenprüfung (`clients.check_job`):

1. `Opportunity.client_id == Job.client_id` (und Dokument-ID im Namensraum des Kunden)
2. `Drive-Dokument.client_id == Job.client_id` (`--drive-client`)
3. `Ziel-WordPress-Site == konfigurierte Site für client_id` (`--target-blog-id`)

Abweichung → **BLOCKED – CLIENT / TARGET MISMATCH** (`code: client_mismatch`). Danach: Kunde read-only → `client_read_only`. Erst dann die bisherigen Regeln (Gates, ON HOLD, Firewall, Rollback …). Die CLI verlangt `--client` und `--target-blog-id`; `preflight` verlangt `--client` und schließt `excluded_blog_ids` aus.

## Semrush: ein Konto, getrennte Daten

- Kontostand + Reserve global (`config/semrush_budget.json`), zusätzlich `global_hold` und je Kunde `clients.<id>.hold` / `monthly_cap_units`.
- Verbrauch im Ledger `data/semrush-usage-ledger.csv` mit `client_id` und `run_id`; `python3 tools/serp.py usage [--client] [--run]` → global, je Kunde, je Research-Lauf.
- `serp.plan` liefert `budget_hold`, sobald global oder für den Kunden ein Hold gilt; Kunden im Onboarding sind automatisch im Hold.

## Google (GSC / GA4)

Ein Service Account, Properties strikt je Kunde aus `client.json`. Keine Zusammenführung verschiedener Properties – außer später in einer ausdrücklich gekennzeichneten Agentur-Gesamtansicht.

## Dashboard

- Account-Switcher oben links (Sidebar-Kopf, auch mobil). Auswahl bleibt über Navigation und Neuladen erhalten (`?client=` + lokaler Speicher); unbekannte IDs fallen sicher auf den ersten Kunden zurück.
- Beim Wechsel wird der komplette Datenbereich ersetzt (Ladeprüfung `meta.client_id == gewählter Kunde`), Live-Daten aus der Datenbank werden auf den Kunden gefiltert (`scopeWF`, `clientDecisions`, Live-Research), Schreibzugriffe gehen nur über `wfRef()` in den Kunden-Namensraum, Drive-Links stammen aus den Dokumenten des Kunden.
- Kunde im Onboarding: jede Ansicht zeigt den echten Integrationsstatus bzw. einen leeren Bereich – nie Daten eines anderen Kunden. Keine Freigabe-/Job-Aktionen (Trigger gesperrt).

## Neuen Kunden aufnehmen

1. `clients/<id>/client.json` mit `mode: "onboarding"` – nur verifizierte Werte, offene als `null` mit Nachweis/Notiz.
2. Eintrag in `clients/index.json`, Budget-Eintrag (Hold) in `config/semrush_budget.json`.
3. Read-only-Onboarding (Inventar, Geschäftskontext, Zugriffe). Erst nach Bestätigung von Drive-Ordner, Vorlage, GSC/GA4: `mode: "production"`.

Tests: `tests/test_dashboard.py::MultiClient`, Browser-QA `dashboard/qa/multiclient_qa.js`.
