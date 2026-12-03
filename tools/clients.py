#!/usr/bin/env python3
"""Mandanten-Registry der SEMSHARKS-Plattform: eine Engine, strikt getrennte Kundendaten.

Jede Aktion arbeitet mit einer festen `client_id` (= Slug, z. B. `spreewald-luftaufnahmen`, `firo-bau`).
Alles Kundenspezifische liegt unter clients/<client_id>/ (Konfiguration, State, Daten, Keyword-Cache, SERP-Cache).

Datenbank des Artifacts (gemeinsam, daher Namensraum je Kunde):
  * jedes Dokument trägt `client` und `client_id` (identisch)
  * Dokument-IDs: Bestandskunde Spreewald behält seine alten IDs (`OPP-04`, Legacy-Namensraum, Historie unverändert);
    jeder weitere Kunde: `<client_id>--<OPP-ID>` (z. B. `firo-bau--OPP-01`) → keine Kollision gleicher OPP-Nummern.

    python3 tools/clients.py list                       -> Kunden mit Status/Modus
    python3 tools/clients.py check <client_id>          -> Konfiguration validieren (offene Integrationen, read-only?)
    python3 tools/clients.py doc-id <client_id> <OPP>   -> Datenbank-ID im Namensraum des Kunden
"""
import json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LEGACY_CLIENT = "spreewald-luftaufnahmen"   # Pilotkunde: Dokument-IDs ohne Präfix (Bestand, nie umbenennen)
SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,62}$")
MISMATCH = "BLOCKED – CLIENT / TARGET MISMATCH"


def index():
    return json.load(open(os.path.join(ROOT, "clients", "index.json"), encoding="utf-8"))["clients"]


def ids(active_only=True):
    return [c["slug"] for c in index() if c.get("active") or not active_only]


def exists(client_id):
    return bool(client_id) and SLUG_RE.match(str(client_id)) is not None and client_id in ids(active_only=False)


def require(client_id):
    """Harte Prüfung: nur registrierte client_ids – nie raten, nie auf einen Standardkunden ausweichen."""
    if not exists(client_id):
        raise ValueError(f"Unbekannte client_id „{client_id}“ – nicht in clients/index.json")
    return client_id


def path(client_id, *parts):
    return os.path.join(ROOT, "clients", require(client_id), *parts)


def cfg(client_id):
    return json.load(open(path(client_id, "client.json"), encoding="utf-8"))


def mode(client_id):
    """production | onboarding (read-only: keine WordPress-/Drive-Schreibvorgänge, keine Produktion)."""
    c = cfg(client_id)
    return c.get("mode") or ("production" if client_id == LEGACY_CLIENT else "onboarding")


def read_only(client_id):
    return mode(client_id) != "production"


def doc_id(client_id, opp):
    """Datenbank-ID für Workflow/Research/Entscheidungen im Namensraum des Kunden."""
    require(client_id)
    return opp if client_id == LEGACY_CLIENT else f"{client_id}--{opp}"


def client_of_doc(doc, did=None):
    """client_id eines Datenbank-Dokuments. Bestandsdokumente ohne Feld gehören nur dann zu Spreewald, wenn die ID kein Präfix hat."""
    c = (doc or {}).get("client_id") or (doc or {}).get("client")
    if c:
        return c
    if did and "--" in str(did):
        return str(did).split("--", 1)[0]
    return LEGACY_CLIENT


def opp_of_doc(doc, did):
    return (doc or {}).get("opp_id") or (str(did).split("--", 1)[1] if "--" in str(did) else did)


def check_job(job_client, doc=None, did=None, drive_client=None, target_blog_id=None, target_domain=None):
    """Mandanten-Prüfung vor jeder schreibenden Aktion (WordPress, Drive, db):
    Opportunity.client_id == Job.client_id · Drive-Dokument.client_id == Job.client_id · Ziel-Website == konfigurierte Website."""
    issues = []
    if not exists(job_client):
        issues.append(f"Job ohne gültige client_id ({job_client!r})")
        return {"ok": False, "code": "client_mismatch", "label": MISMATCH, "issues": issues}
    if doc is not None:
        dc = client_of_doc(doc, did)
        if dc != job_client:
            issues.append(f"Opportunity gehört zu {dc}, Job zu {job_client}")
        if did and doc_id(job_client, opp_of_doc(doc, did)) != did:
            issues.append(f"Dokument-ID {did} liegt nicht im Namensraum von {job_client}")
    if drive_client is not None and drive_client != job_client:
        issues.append(f"Drive-Dokument gehört zu {drive_client}, Job zu {job_client}")
    wp = cfg(job_client).get("wordpress") or {}
    if target_blog_id is not None and str(target_blog_id) != str(wp.get("blog_id")):
        issues.append(f"Ziel-Website {target_blog_id} ≠ konfigurierte Website {wp.get('blog_id')} für {job_client}")
    if target_domain is not None and (wp.get("domain") or "").lower().removeprefix("www.") != str(target_domain).lower().removeprefix("www."):
        issues.append(f"Ziel-Domain {target_domain} ≠ {wp.get('domain')}")
    return {"ok": not issues, "code": None if not issues else "client_mismatch", "label": None if not issues else MISMATCH, "issues": issues}


def validate(client_id):
    """Offene Punkte der Konfiguration – unbestätigte Werte stehen als null und werden nie geraten."""
    c, out = cfg(client_id), []
    for k in ("slug", "name", "domain", "website", "mode"):
        if not c.get(k):
            out.append(f"{k} fehlt")
    if c.get("slug") != client_id:
        out.append("slug ≠ Ordnername")
    for k, label in (("gsc", "GSC-Property"), ("ga4", "GA4-Property"), ("semrush", "Semrush-Datenbank"), ("workflow", "Drive-Zielordner"), ("wordpress", "WordPress-Site")):
        sec = c.get(k) or {}
        if not sec or any(sec.get(f) in (None, "") for f in {"gsc": ["property"], "ga4": ["property_id"], "semrush": ["database"],
                                                                "workflow": ["drive_folder_id"], "wordpress": ["blog_id", "domain"]}[k]):
            out.append(f"{label}: offen / nicht bestätigt")
    return out


if __name__ == "__main__":
    a = sys.argv[1:]
    if not a:
        sys.exit(__doc__)
    if a[0] == "list":
        for c in index():
            print(f"{c['slug']:28} {c['name']:28} active={c.get('active')} mode={mode(c['slug'])}")
    elif a[0] == "check":
        r = validate(a[1]); print(json.dumps({"client_id": a[1], "mode": mode(a[1]), "open": r}, ensure_ascii=False, indent=2))
    elif a[0] == "doc-id":
        print(doc_id(a[1], a[2]))
    else:
        sys.exit(__doc__)
