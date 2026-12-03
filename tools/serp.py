#!/usr/bin/env python3
"""Echte SERP für die Research Engine: Semrush Organic Results (phrase_organic) – budget- und cachebewusst.

Ablauf je Opportunity (docs/research-strategy.md):
  1. plan   → welche Keywords brauchen eine SERP? (Primary zuerst; Secondary nur bei möglicherweise anderem Intent;
              ähnliche Keywords zusammengefasst; frischer Cache = keine Abfrage) + Kosten + Budget-Urteil
  2. Abfrage über den Semrush-Konnektor (nur bei Urteil "run"): execute_report phrase_organic, database de, display_limit 10
  3. ingest → Ergebnis in den Cache des Kunden (clients/<client_id>/data/serp-cache/<db>/<key>.json), Units verbuchen
             (globaler Kontostand config/semrush_budget.json + Ledger data/semrush-usage-ledger.csv mit client_id und run_id)
  4. Ranking-URLs mit tools/page_profile.py abrufen → Dossier C/D/E/I aktualisieren (SERP competitors ≠ Research competitors)

    python3 tools/serp.py plan   <client> <OPP>                          -> Plan als JSON (führt NICHTS aus)
    python3 tools/serp.py ingest <keyword> <datei.csv|json> [--units N] [--db de] --client <c> --opp <OPP> [--run <run_id>]  -> Cache, Rohdaten, Budget, Research Log
    python3 tools/serp.py show   <keyword> --client <c> [--db de]        -> Cache-Eintrag des Kunden
    python3 tools/serp.py usage  [--client <c>] [--run <run_id>]         -> Verbrauch global / je Kunde / je Research-Lauf + Holds
    python3 tools/serp.py cost   <anzahl_keywords> [--lines 10]          -> Kostenrechnung
    python3 tools/serp.py set-balance <units>                            -> Kontostand nach Aufladung/Abgleich setzen
    python3 tools/serp.py no-units                                       -> Konnektor meldete no_api_units → Kontostand 0
    python3 tools/serp.py validate <client> <OPP>                        -> SERP Validation (Semrush × Independent Web Research)
Kontostand: Die Semrush-Anbindung liefert keinen Kontostand (siehe config/semrush_budget.json balance_tracking);
er wird per Verbrauchslog fortgeschrieben, Aufladungen werden mit set-balance eingetragen.
Dieses Skript ruft Semrush nie selbst auf.
"""
import csv, datetime as dt, json, os, re, sys, unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BUDGET = os.path.join(ROOT, "config", "semrush_budget.json")
LEDGER = os.path.join(ROOT, "data", "semrush-usage-ledger.csv")
LEDGER_FIELDS = ["date", "client_id", "run_id", "opp", "report", "database", "keyword", "lines", "units"]
sys.path.insert(0, os.path.join(ROOT, "tools"))
import clients  # noqa: E402


def cache_dir(client):
    """SERP-Cache strikt je Kunde – ein Kunde liest nie den Cache eines anderen."""
    return clients.path(client, "data", "serp-cache")
STOP = {"mit", "per", "fuer", "der", "die", "das", "und", "von", "in", "im", "zur", "zum", "einer", "eine", "ein"}


def budget():
    return json.load(open(BUDGET, encoding="utf-8"))


def norm(kw):
    """Ähnliche Keywords auf einen Schlüssel abbilden: Kleinschreibung, Umlaute, Stoppwörter, Plural, Wortreihenfolge."""
    k = kw.lower().replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
    k = unicodedata.normalize("NFKD", k).encode("ascii", "ignore").decode()
    toks = [t for t in re.split(r"[^a-z0-9]+", k) if t and t not in STOP]
    def stem(t):  # drohnen→drohne, aufnahmen→aufnahme, messungen→messung, flugs→flug
        if len(t) <= 4:
            return t
        if t.endswith("ungen"):
            return t[:-2]
        if t.endswith("en"):
            return t[:-1]
        if t.endswith("s") and not t.endswith("ss"):
            return t[:-1]
        return t
    toks = [stem(t) for t in toks]
    return " ".join(sorted(toks))


def cache_path(kw, db="de", client=None):
    return os.path.join(cache_dir(client), db, re.sub(r"[^a-z0-9]+", "-", norm(kw)).strip("-") + ".json")


def cached(kw, db="de", ttl_days=None, client=None):
    """Frischer Cache-Eintrag des Kunden oder None."""
    p = cache_path(kw, db, client)
    if not os.path.exists(p):
        return None
    c = json.load(open(p, encoding="utf-8"))
    ttl = ttl_days if ttl_days is not None else budget()["serp"]["cache_ttl_days"]
    age = (dt.date.today() - dt.date.fromisoformat(c["fetched"][:10])).days
    return {**c, "age_days": age} if age <= ttl else None


def db_of(client):
    return (clients.cfg(client).get("semrush") or {}).get("database") or budget()["serp"]["database"]


def ledger(client=None, run=None):
    if not os.path.exists(LEDGER):
        return []
    rows = list(csv.DictReader(open(LEDGER, encoding="utf-8")))
    return [r for r in rows if (client is None or r["client_id"] == client) and (run is None or r["run_id"] == run)]


def usage(client=None, run=None, month=None):
    """Verbrauch global, je Kunde und je Research-Lauf (aus dem Ledger – nie geschätzt)."""
    month = month or dt.date.today().strftime("%Y-%m")
    rows = ledger(client, run)
    by_client, by_run = {}, {}
    for r in rows:
        by_client[r["client_id"]] = by_client.get(r["client_id"], 0) + int(r["units"] or 0)
        by_run[r["run_id"] or "-"] = by_run.get(r["run_id"] or "-", 0) + int(r["units"] or 0)
    b = budget()
    return {"units_total": sum(by_client.values()), "units_month": sum(int(r["units"] or 0) for r in rows if r["date"].startswith(month)),
            "by_client": by_client, "by_run": by_run, "balance": b["units_balance"], "reserve": b["reserve_units"],
            "global_hold": b.get("global_hold") or None, "client_holds": {c: holds(c) for c in clients.ids()}}


def holds(client):
    """Budget Hold global bzw. je Kunde (Grund als Text) oder None."""
    b = budget()
    if b.get("global_hold"):
        return f"Globaler Budget Hold: {b.get('global_hold_reason') or 'gesetzt'}"
    c = (b.get("clients") or {}).get(client) or {}
    if c.get("hold"):
        return f"Budget Hold {client}: {c.get('hold_reason') or 'gesetzt'}"
    if clients.read_only(client):
        return f"{client} im Onboarding (read-only) – keine kostenpflichtigen Abfragen"
    cap = c.get("monthly_cap_units")
    if cap is not None:
        used = usage(client)["units_month"]
        if used >= cap:
            return f"Monatsbudget {client} ausgeschöpft ({used}/{cap} Units)"
    return None


def cost(n_keywords, lines=None):
    s = budget()["serp"]
    lines = s["display_limit"] if lines is None else lines
    return n_keywords * lines * s["cost_per_line"]


def plan(client, opp):
    """Abfrageplan aus dem Dossier (B_demand). Secondary nur mit serp_check=true (möglicherweise anderer Intent)."""
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import research
    R = research.load(client, opp) or {}
    b, s = budget(), budget()["serp"]
    kws = (R.get("B_demand") or {}).get("keywords") or []
    cand = [k for k in kws if k.get("role") == "primary"] + [k for k in kws if k.get("role") != "primary" and k.get("serp_check")]
    seen, items = {}, []
    for k in cand:
        key = norm(k["keyword"])
        if key in seen:
            items.append({"keyword": k["keyword"], "action": "skip_similar", "same_as": seen[key], "units": 0})
            continue
        seen[key] = k["keyword"]
        c = cached(k["keyword"], db_of(client), client=client)
        if c:
            items.append({"keyword": k["keyword"], "action": "cache", "fetched": c["fetched"], "age_days": c["age_days"], "units": 0})
        else:
            items.append({"keyword": k["keyword"], "action": "query", "role": k.get("role"), "reason": k.get("serp_check_reason") or ("Primary Keyword" if k.get("role") == "primary" else "anderer Intent möglich"), "units": cost(1)})
    skipped = [k["keyword"] for k in kws if k not in cand and k.get("role") != "do_not_target"]
    need = sum(i["units"] for i in items)
    after = b["units_balance"] - need
    hold = holds(client)
    if need == 0:
        verdict, why = "none", "Alle benötigten SERPs im frischen Cache"
    elif hold:
        verdict, why = "budget_hold", hold
    elif need > b.get("max_units_per_opportunity", need):
        verdict, why = "budget_hold", f"{need} Units > Limit je Opportunity ({b['max_units_per_opportunity']})"
    elif after < b["reserve_units"]:
        verdict, why = "budget_hold", f"Kontostand {b['units_balance']} − {need} = {after} < Reserve {b['reserve_units']}"
    elif not b.get("auto_use"):
        verdict, why = "approval_required", "Automatische Nutzung ausgeschaltet"
    else:
        verdict, why = "run", f"Budget reicht: {b['units_balance']} − {need} = {after} ≥ Reserve {b['reserve_units']}"
    web = []
    done = {norm(k) for k in (((R.get("C_serp") or {}).get("validation") or {}).get("independent_web") or {}).get("keywords", [])}
    wseen = {}
    for k in cand:
        key = norm(k["keyword"])
        if key in wseen:
            web.append({"keyword": k["keyword"], "action": "skip_similar", "same_as": wseen[key]})
            continue
        wseen[key] = k["keyword"]
        web.append({"keyword": k["keyword"], "action": "done" if key in done else "research"})
    return {"opp": opp, "client_id": client, "report": s["report"], "web_research": web, "database": db_of(client), "display_limit": s["display_limit"],
            "items": items, "not_queried": skipped, "units_needed": need, "units_balance": b["units_balance"],
            "balance_checked_at": b.get("balance_checked_at"), "reserve_units": b["reserve_units"], "verdict": verdict, "why": why,
            "call": {"tool": "Semrush execute_report", "report": s["report"],
                     "params": {"phrase": "<keyword>", "database": db_of(client), "display_limit": s["display_limit"]},
                     "check_first": "get_report_schema('phrase_organic') → price prüfen (kostenlos)"}}


def _rows(path):
    t = open(path, encoding="utf-8").read().strip()
    if t.startswith("[") or t.startswith("{"):
        j = json.loads(t)
        rows = j.get("rows") or j.get("data") or j if isinstance(j, dict) else j
    else:
        rows = list(csv.DictReader(t.splitlines(), delimiter=";" if ";" in t.splitlines()[0] else ","))
    out = []
    for i, r in enumerate(rows, 1):
        g = lambda *ks: next((r[k] for k in ks if k in r and r[k] not in (None, "")), None)  # noqa: E731
        out.append({"position": int(g("Po", "Position", "position") or i), "domain": g("Dn", "Domain", "domain"),
                    "url": g("Ur", "Url", "URL", "url"), "serp_features": g("Fk", "SERP Features", "Fp")})
    return out


def set_balance(units, source):
    b = budget()
    b["units_balance"] = int(units)
    b["balance_checked_at"] = dt.date.today().isoformat()
    b["balance_source"] = source
    json.dump(b, open(BUDGET, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    return b


AGREE = {"high": "Hoch", "medium": "Mittel", "low": "Niedrig", "n/a": "Nicht bewertbar"}


def cross_validate(C):
    """SERP Validation: Source A = Semrush (serp_competitors), Source B = Independent Web Research (research_competitors).
    Vergleicht Domains, nie Positionen (Web Research hat keine). Ergebnis: Übereinstimmung + Auffälligkeiten."""
    dom = lambda x: (x.get("domain") or "").lower().replace("www.", "").split(" ")[0]  # noqa: E731
    a = [x for x in C.get("serp_competitors") or [] if x.get("relevance") != "own"]
    bl = [x for x in C.get("research_competitors") or [] if x.get("relevance") not in ("own",)]
    A, B = {dom(x) for x in a}, {dom(x) for x in bl}
    out = {"both": sorted(A & B), "semrush_only": sorted(A - B), "web_only": sorted(B - A), "flags": []}
    if not A:
        out.update(agreement="n/a", reason="Semrush-SERP liegt noch nicht vor – keine Übereinstimmung bewertbar. Independent Web Research dient bis dahin als Discovery-Quelle.")
        return out
    biz_a = {dom(x) for x in a if x.get("relevance") == "business_competitor"}
    share = len(A & B) / len(A)
    level = "high" if share >= 0.5 else "medium" if share >= 0.25 else "low"
    ia = {x.get("relevance") for x in a}
    ib = {x.get("relevance") for x in bl}
    major = lambda s, rel: max(rel, key=lambda r: sum(1 for x in s if x.get("relevance") == r)) if rel else None  # noqa: E731
    intent_a, intent_b = major(a, ia), major(bl, ib)
    if intent_a != intent_b:
        level = {"high": "medium", "medium": "low", "low": "low"}[level]
        out["flags"].append(f"Unterschiedlicher dominanter Seitentyp: Semrush {intent_a} vs. Web Research {intent_b} → Intent manuell prüfen")
    if biz_a - B:
        out["flags"].append(f"Rankende Business-Wettbewerber, die die Web Research nicht gefunden hat: {', '.join(sorted(biz_a - B))} → profilieren")
    if len(B - A) > len(A):
        out["flags"].append("Viele Web-Research-Anbieter ranken nicht in den Semrush-Top-10 → Wettbewerbsbild nicht auf sie stützen")
    out.update(agreement=level, share=round(share, 2), intent_semrush=intent_a, intent_web=intent_b,
               reason=f"{len(A & B)} von {len(A)} Semrush-Domains auch in der Web Research gefunden ({round(share * 100)} %)" + ("; Seitentyp-Mix weicht ab" if intent_a != intent_b else "; gleicher dominanter Seitentyp"))
    return out


def validation(client, opp):
    """Statuszeile „SERP Validation“ für das Dossier/Artifact."""
    sys.path.insert(0, os.path.join(ROOT, "tools"))
    import research
    R = research.load(client, opp) or {}
    C = R.get("C_serp") or {}
    v = C.get("validation") or {}
    p = plan(client, opp)
    if C.get("serp_competitors"):
        sem = {"status": "confirmed", "label": "Confirmed"}
    elif p["verdict"] == "budget_hold":
        sem = {"status": "pending_budget_hold", "label": "Pending – budget hold"}
    elif p["verdict"] == "run":
        sem = {"status": "pending_run", "label": "Pending – wird beim nächsten Lauf abgefragt"}
    else:
        sem = {"status": "pending", "label": "Pending"}
    web = v.get("independent_web") or {}
    web_label = "Completed" if web.get("status") == "completed" else "Pending"
    return {"semrush": {**sem, "plan_units": p["units_needed"], "why": p["why"]},
            "independent_web": {**web, "label": web_label},
            "cross": cross_validate(C)}


def ingest(kw, path, units=None, db="de", client=None, opp=None, run=None):
    """Bezahlte SERP-Abfrage persistieren: Cache des Kunden (aktuell), unveränderliche Rohdaten (SERP-…), Budget-Ledger, Research Log + Evidence."""
    clients.require(client)
    res = _rows(path)
    b = budget()
    spent = units if units is not None else len(res) * b["serp"]["cost_per_line"]
    now = dt.datetime.now(dt.timezone.utc)
    raw_id = f"SERP-{now.date().isoformat()}-{re.sub(r'[^a-z0-9]+', '-', norm(kw)).strip('-')}-{db.upper()}"
    entry = {"keyword": kw, "key": norm(kw), "database": db, "fetched": now.date().isoformat(), "fetched_at": now.isoformat(timespec="seconds").replace("+00:00", "Z"),
             "source": "semrush " + b["serp"]["report"], "report": b["serp"]["report"], "display_limit": b["serp"]["display_limit"],
             "lines": len(res), "units_spent": spent, "raw_id": raw_id, "results": res}
    entry["client_id"] = client
    os.makedirs(os.path.join(cache_dir(client), db), exist_ok=True)
    json.dump(entry, open(cache_path(kw, db, client), "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    raw = os.path.join(cache_dir(client), "raw", raw_id + ".json")      # nie überschreiben: Historie bleibt nutzbar ohne erneute Units
    os.makedirs(os.path.dirname(raw), exist_ok=True)
    if not os.path.exists(raw):
        json.dump(entry, open(raw, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    b["units_balance"] = b["units_balance"] - spent
    b["balance_checked_at"] = dt.date.today().isoformat()
    b["balance_source"] = "berechnet nach Abfrage (tools/serp.py ingest)"
    json.dump(b, open(BUDGET, "w", encoding="utf-8"), ensure_ascii=False, indent=2)
    new = not os.path.exists(LEDGER)
    os.makedirs(os.path.dirname(LEDGER), exist_ok=True)
    with open(LEDGER, "a", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        if new:
            w.writerow(LEDGER_FIELDS)
        w.writerow([entry["fetched"], client, run or "", opp or "", b["serp"]["report"], db, kw, len(res), spent])
    if client:
        sys.path.insert(0, os.path.join(ROOT, "tools"))
        import research_log
        research_log.log_serp(client, opp, entry, raw)
    print(f"✓ {kw}: {len(res)} Ergebnisse gecacht ({raw_id}) · {spent} Units verbucht · Kontostand {b['units_balance']}")
    return entry


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    db = a[a.index("--db") + 1] if "--db" in a else "de"
    if a[0] == "plan":
        print(json.dumps(plan(a[1], a[2]), ensure_ascii=False, indent=2))
    elif a[0] == "ingest":
        if "--client" not in a:
            sys.exit("--client <client_id> fehlt")
        ingest(a[1], a[2], int(a[a.index("--units") + 1]) if "--units" in a else None, db,
               a[a.index("--client") + 1], a[a.index("--opp") + 1] if "--opp" in a else None, a[a.index("--run") + 1] if "--run" in a else None)
    elif a[0] == "show":
        print(json.dumps(cached(a[1], db, ttl_days=10**6, client=clients.require(a[a.index("--client") + 1])), ensure_ascii=False, indent=2))
    elif a[0] == "usage":
        print(json.dumps(usage(a[a.index("--client") + 1] if "--client" in a else None, a[a.index("--run") + 1] if "--run" in a else None), ensure_ascii=False, indent=2))
    elif a[0] == "set-balance":
        b = set_balance(a[1], "manuell (Aufladung/Abgleich Subscription info)"); print(f"✓ Kontostand {b['units_balance']}")
    elif a[0] == "no-units":
        b = set_balance(0, "Konnektor meldete no_api_units"); print("✓ Kontostand 0 – keine weiteren Abfragen")
    elif a[0] == "validate":
        print(json.dumps(validation(a[1], a[2]), ensure_ascii=False, indent=2))
    elif a[0] == "cost":
        n = int(a[1]); lines = int(a[a.index("--lines") + 1]) if "--lines" in a else None
        print(f"{n} Keyword(s) × {lines or budget()['serp']['display_limit']} Zeilen × {budget()['serp']['cost_per_line']} Units = {cost(n, lines)} Units")
    else:
        sys.exit(__doc__)
