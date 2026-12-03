#!/usr/bin/env python3
"""Keyword-Cache für Semrush-Abfragen (stdlib).

Ziel: Kein Keyword wird doppelt bezahlt. Vor jeder Semrush-Abfrage werden die
Kandidaten gegen den Cache geprüft; nur fehlende oder veraltete Keywords gehen
an die API. Auch "keine Daten"-Antworten werden gespeichert (kosten 0 Units,
müssen aber nicht erneut geprüft werden).

Cache-Datei je Kunde: clients/<client_id>/data/keyword-cache.csv  (eine Zeile pro keyword+database+quelle).
Mandantentrennung: jede Funktion braucht die client_id – es gibt keinen Standardkunden.

CLI:
  python3 tools/keyword_cache.py --client <id> missing de 90 "kw1;kw2;kw3"   -> gibt nur ungecachte/alte Keywords aus
  python3 tools/keyword_cache.py --client <id> import de semrush_phrase_these 2026-11-23 file.csv
  python3 tools/keyword_cache.py --client <id> nodata de 2026-11-23 "kw1;kw2"
  python3 tools/keyword_cache.py --client <id> stats
"""
import csv, datetime as dt, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import clients  # noqa: E402


def cache_file(client):
    return clients.path(client, "data", "keyword-cache.csv")
FIELDS = ["keyword", "database", "source", "fetched", "volume", "cpc", "competition", "kd", "intent", "status"]


def norm(k):
    return " ".join(k.strip().lower().split())


def load(client):
    f_ = cache_file(client)
    if not os.path.exists(f_):
        return {}
    with open(f_, newline="") as f:
        return {(r["keyword"], r["database"], r["source"]): r for r in csv.DictReader(f)}


def save(client, rows):
    f_ = cache_file(client)
    os.makedirs(os.path.dirname(f_), exist_ok=True)
    with open(f_, "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=FIELDS)
        w.writeheader()
        for k in sorted(rows):
            w.writerow(rows[k])


def missing(client, db, max_age_days, keywords, source="semrush_phrase_these"):
    c, today = load(client), dt.date.today()
    out = []
    for k in keywords:
        r = c.get((norm(k), db, source))
        if not r or (today - dt.date.fromisoformat(r["fetched"])).days > max_age_days:
            out.append(norm(k))
    return sorted(set(out))


def import_semrush(client, db, source, fetched, path):
    c = load(client)
    with open(path, newline="") as f:
        for r in csv.DictReader(f, delimiter=";"):
            k = norm(r["Keyword"])
            c[(k, db, source)] = {
                "keyword": k, "database": db, "source": source, "fetched": fetched,
                "volume": r.get("Search Volume", ""), "cpc": r.get("CPC", ""),
                "competition": r.get("Competition", ""),
                "kd": r.get("KD", r.get("Keyword Difficulty", r.get("Keyword Difficulty Index", ""))),
                "intent": r.get("Intent", r.get("Intents", "")), "status": "ok",
            }
    save(client, c)


def mark_nodata(client, db, fetched, keywords, source="semrush_phrase_these"):
    c = load(client)
    for k in keywords:
        k = norm(k)
        c[(k, db, source)] = dict.fromkeys(FIELDS, "") | {"keyword": k, "database": db, "source": source, "fetched": fetched, "status": "no_data"}
    save(client, c)


if __name__ == "__main__":
    a = sys.argv[1:]
    if "--client" not in a:
        sys.exit("--client <client_id> fehlt – kein Standardkunde (Mandantentrennung)")
    client = clients.require(a[a.index("--client") + 1]); del a[a.index("--client"):a.index("--client") + 2]
    cmd = a[0]
    if cmd == "missing":
        print(";".join(missing(client, a[1], int(a[2]), a[3].split(";"))))
    elif cmd == "import":
        import_semrush(client, a[1], a[2], a[3], a[4])
    elif cmd == "nodata":
        mark_nodata(client, a[1], a[2], a[3].split(";"))
    elif cmd == "stats":
        c = load(client)
        print(f"{client}: {len(c)} Einträge, davon no_data: {sum(1 for r in c.values() if r['status']=='no_data')}")
