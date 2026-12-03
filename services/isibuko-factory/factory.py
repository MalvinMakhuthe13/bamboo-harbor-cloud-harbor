"""
ISIBUKO training factory: builds ISIBUKO's own models, from zero, on authorised data.

    python factory.py status
    python factory.py manifest  --spec appearance-seg --pool data/appearance-seg
    python factory.py nightly   [--minutes 90]          # plan -> train -> evaluate -> gate -> report, every spec
    python factory.py promote   --spec appearance-seg --version v3 --by "Ntuthuko"
    python factory.py export    --spec appearance-seg --version v3 --out ../../public/models/appearance-seg
    python factory.py smoke                              # synthetic end-to-end check (never ships)

Layout (all under --home, default ./factory-home):
    pools/<spec>/<sample>/          samples (image, labels, meta) — fed by connectors/annotation
    manifests/<spec>.json           what was admitted / refused and why
    queue/*.json                    experiments the planner wrote itself
    runs/<spec>/<run>/              one folder per experiment
    registry/                       versions, champion, gate decisions
    reports/YYYY-MM-DD.md           what it did and what it needs

Knowledge (services/isibuko-research) and training (here) are separate on purpose:
reading about a method never puts anyone's content into a dataset.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import shutil
import sys
import time
from pathlib import Path

import data as D
import planner as Pl
from registry import Registry
from train import train

HERE = Path(__file__).resolve().parent


def specs(spec_dir: Path) -> dict[str, dict]:
    return {s["id"]: s for s in (json.loads(p.read_text()) for p in sorted(spec_dir.glob("*.json")))}


def manifest_for(home: Path, spec: dict, allow_synthetic=False) -> dict:
    m = D.build_manifest(home / "pools" / spec["id"], spec, allow_synthetic=allow_synthetic)
    (home / "manifests").mkdir(parents=True, exist_ok=True)
    (home / "manifests" / f"{spec['id']}.json").write_text(json.dumps(m, indent=1))
    return m


def run_queue(home: Path, all_specs: dict, reg: Registry, minutes: float, allow_synthetic=False, log=print) -> list[dict]:
    done = []
    deadline = time.time() + minutes * 60
    queue = sorted((home / "queue").glob("*.json")) if (home / "queue").exists() else []
    manifests: dict[str, dict] = {}
    for job_path in queue:
        if time.time() > deadline:
            log("factory time budget used; remaining experiments wait for the next run")
            break
        job = json.loads(job_path.read_text())
        spec = all_specs.get(job["spec"])
        if not spec:
            job_path.unlink()
            continue
        m = manifests.get(spec["id"]) or manifest_for(home, spec, allow_synthetic)
        manifests[spec["id"]] = m
        if not any(a["split"] == "train" for a in m["admitted"]):
            log(f"{spec['id']}: no admitted training data; experiment kept in the queue")
            continue
        run_dir = home / "runs" / spec["id"] / job_path.stem
        cfg = {**job["cfg"], "minutes": min(float(job["cfg"].get("minutes", 60)), max(1.0, (deadline - time.time()) / 60))}
        log(f"{spec['id']}: {job['why']}")
        rec = train(m, run_dir, cfg, log=lambda s: None)
        entry = reg.add(rec)
        entry["train_loss"] = rec["loss"]
        entry["why"] = job["why"]
        reg.save()
        done.append(entry)
        shutil.move(str(job_path), str(run_dir / "job.json"))
    return done


def nightly(home: Path, spec_dir: Path, minutes: float, allow_synthetic=False, log=print) -> Path:
    all_specs = specs(spec_dir)
    reg = Registry(home / "registry")
    lines = [f"# ISIBUKO training factory — {dt.date.today().isoformat()}", ""]
    requests: list[str] = []
    for sid, spec in all_specs.items():
        m = manifest_for(home, spec, allow_synthetic)
        versions = reg.spec(sid)["versions"]
        queued = [p for p in (home / "queue").glob(f"*-{sid}.json")] if (home / "queue").exists() else []
        plan = Pl.propose(spec, versions, m)
        requests += plan["data_requests"]
        if not queued and any(a["split"] == "train" for a in m["admitted"]):
            Pl.write_queue(home / "queue", sid, plan)
    done = run_queue(home, all_specs, reg, minutes, allow_synthetic, log)
    lines.append("## Trained tonight")
    for e in done:
        m = e["metrics"]
        lines.append(f"- **{e['model']['arch']} {e.get('spec', '')} {e['version']}** — {e['why']}: mean IoU {m['miou'] if m['miou'] is None else round(m['miou'], 3)} on {m['samples']} validation samples. Gate: {'ELIGIBLE' if e['gate']['eligible'] else 'not eligible'} — {'; '.join(e['gate']['reasons'])}")
        for g, vals in m.get("per_group", {}).items():
            lines.append("  - " + g + ": " + ", ".join(f"{v} {x['miou']:.3f} (n={x['samples']})" for v, x in vals.items() if x["miou"] is not None))
    if not done:
        lines.append("- nothing (no admitted training data yet, or the queue was empty)")
    lines += ["", "## Champions"]
    for sid in all_specs:
        c = reg.champion(sid)
        lines.append(f"- {sid}: {c['version'] + ' (mean IoU ' + str(round(c['metrics']['miou'], 3)) + ')' if c else 'none yet'}")
    briefs_path = Path(os.environ.get("ISIBUKO_RESEARCH_DATA", "research-data")) / "factory_briefs.json"
    if briefs_path.exists():
        # What platform research says ISIBUKO should learn next, turned into consented capture briefs.
        for b in json.loads(briefs_path.read_text()).get("briefs", [])[-8:]:
            requests.append(f"From research ({b['capability']}): collect with consent — {b['collect']} (learned from {b['learned_from']})")
    lines += ["", "## What the factory needs from you", *([f"- {r}" for r in requests] or ["- nothing"])]
    lines += ["", "Promotion is always a person's decision: `python factory.py promote --spec … --version … --by …`."]
    out = home / "reports" / f"{dt.date.today().isoformat()}.md"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines) + "\n")
    return out


def intake(home: Path, records: Path, spec: dict, every_s: float = 2.0, log=print) -> int:
    """Turn owned media from the account connectors into draft samples for labelling.
    Labels start as the current champion's guess (or blank); the rights gate keeps every
    draft out of training until consent, AI-training scope and an independent review are
    recorded in its meta.json."""
    import numpy as np
    from PIL import Image

    reg = Registry(home / "registry")
    champ = reg.champion(spec["id"])
    model = None
    if champ:
        from models import build

        model = build(champ["model"])
        model.load(dict(np.load(champ["weights"])))
    pool = home / "pools" / spec["id"]
    made = 0
    for line in (records / "records.jsonl").read_text().splitlines() if (records / "records.jsonl").exists() else []:
        r = json.loads(line)
        if r.get("use") != "owned-needs-consent-check" or not r.get("file"):
            continue
        frames = []
        f = Path(r["file"])
        if f.suffix.lower() in (".mp4", ".mov", ".webm"):
            import cv2

            cap = cv2.VideoCapture(str(f))
            fps = cap.get(cv2.CAP_PROP_FPS) or 30
            i = 0
            while True:
                ok, bgr = cap.read()
                if not ok:
                    break
                if i % max(1, int(fps * every_s)) == 0:
                    frames.append((f"{i:06d}", Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB))))
                i += 1
        else:
            frames.append(("img", Image.open(f).convert("RGB")))
        for tag, im in frames:
            sid = (r["id"].replace(":", "_") + "_" + tag)[:120]
            d = pool / sid
            if d.exists():
                continue
            d.mkdir(parents=True)
            im.save(d / "image.jpg", quality=95)
            size = spec["size"]
            if model is not None:
                guess = model.predict(np.asarray(im.resize((size, size)))[None])[0]
                Image.fromarray(guess).resize(im.size, Image.NEAREST).save(d / "labels.png")
            else:
                Image.new("L", im.size, 255).save(d / "labels.png")
            (d / "meta.json").write_text(json.dumps({
                "subject": r["id"],
                "recordKind": "real",
                "containsPeople": None,
                "groups": {},
                "labelSource": f"draft:{champ['version'] if champ else 'blank'}",
                "rights": {**r.get("rights", {}), "rightsHolder": None, "agreementReference": None, "consentId": None, "allowsTraining": None},
                "provenance": {"url": r.get("url"), "synced": r.get("synced")},
                "annotator": None,
                "reviewer": None,
            }, indent=1))
            made += 1
    log(f"{made} draft samples for {spec['id']} (not trainable until consent, scope and review are recorded)")
    return made


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--home", default="factory-home")
    ap.add_argument("--specs", default=str(HERE / "specs"))
    sub = ap.add_subparsers(dest="cmd", required=True)
    sub.add_parser("status")
    m = sub.add_parser("manifest")
    m.add_argument("--spec", required=True)
    n = sub.add_parser("nightly")
    n.add_argument("--minutes", type=float, default=90)
    n.add_argument("--allow-synthetic", action="store_true", help="smoke tests only; such models can never be promoted")
    p = sub.add_parser("promote")
    p.add_argument("--spec", required=True)
    p.add_argument("--version", required=True)
    p.add_argument("--by", required=True)
    e = sub.add_parser("export")
    e.add_argument("--spec", required=True)
    e.add_argument("--version", required=True)
    e.add_argument("--out", required=True)
    i = sub.add_parser("intake")
    i.add_argument("--spec", required=True)
    i.add_argument("--records", required=True, help="folder written by services/isibuko-connect sync")
    s = sub.add_parser("smoke")
    s.add_argument("--minutes", type=float, default=3)
    a = ap.parse_args(argv)
    home = Path(a.home)
    all_specs = specs(Path(a.specs))
    reg = Registry(home / "registry")
    if a.cmd == "status":
        for sid, spec in all_specs.items():
            pool = home / "pools" / sid
            n_s = len(D.scan(pool))
            c = reg.champion(sid)
            print(f"{sid}: {n_s} samples in pool, {len(reg.spec(sid)['versions'])} versions, champion {c['version'] if c else '—'}")
    elif a.cmd == "manifest":
        mf = manifest_for(home, all_specs[a.spec])
        print(f"{len(mf['admitted'])} admitted, {len(mf['rejected'])} refused")
        for r in mf["rejected"][:20]:
            print(" -", r["id"], ":", "; ".join(r["reasons"]))
    elif a.cmd == "nightly":
        print(nightly(home, Path(a.specs), a.minutes, allow_synthetic=a.allow_synthetic))
    elif a.cmd == "promote":
        v = reg.promote(a.spec, a.version, a.by)
        print(f"{a.spec} champion is now {v['version']}")
    elif a.cmd == "export":
        from export import export

        v = next(x for x in reg.spec(a.spec)["versions"] if x["version"] == a.version)
        if reg.spec(a.spec)["champion"] != a.version:
            sys.exit("Only the promoted champion is exported for the app.")
        print(export(Path(v["weights"]), v["model"], all_specs[a.spec]["classes"], Path(a.out), a.version))
    elif a.cmd == "intake":
        intake(home, Path(a.records), all_specs[a.spec])
    elif a.cmd == "smoke":
        from synth import make_pool

        spec = {**all_specs["appearance-seg"], "id": "smoke-seg", "size": 64, "min_samples": 10}
        sd = home / "smoke-specs"
        sd.mkdir(parents=True, exist_ok=True)
        (sd / "smoke-seg.json").write_text(json.dumps(spec))
        make_pool(home / "pools" / "smoke-seg")
        print(nightly(home, sd, a.minutes, allow_synthetic=True))


if __name__ == "__main__":
    main()
