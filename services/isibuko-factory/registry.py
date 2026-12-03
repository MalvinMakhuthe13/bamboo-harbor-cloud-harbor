"""
Model registry: every trained version, what data and code made it, how it scored, and
which version is the champion. A candidate becomes *eligible* only if it beats the champion
overall and does not get worse for any group; becoming champion (and therefore shipping)
is always a separate, human step.
"""
from __future__ import annotations

import datetime as dt
import json
import shutil
from pathlib import Path

GROUP_TOLERANCE = 0.01  # a candidate may not lose more than 1 IoU point for any group
MIN_GAIN = 0.005


class Registry:
    def __init__(self, root: Path):
        self.root = root
        self.path = root / "registry.json"
        root.mkdir(parents=True, exist_ok=True)
        self.db = json.loads(self.path.read_text()) if self.path.exists() else {"models": {}}

    def save(self):
        self.path.write_text(json.dumps(self.db, indent=1))

    def spec(self, spec_id: str) -> dict:
        return self.db["models"].setdefault(spec_id, {"versions": [], "champion": None})

    def add(self, record: dict) -> dict:
        s = self.spec(record["spec"])
        version = f"v{len(s['versions']) + 1}"
        dest = self.root / record["spec"] / version
        dest.mkdir(parents=True, exist_ok=True)
        shutil.copy(record["weights"], dest / "weights.npz")
        entry = {
            "version": version,
            "spec": record["spec"],
            "created": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
            **{k: record[k] for k in ("model", "config_hash", "weights_hash", "data_hash", "train_cfg", "metrics", "seconds", "synthetic_data")},
            "weights": str(dest / "weights.npz"),
        }
        entry["gate"] = self.gate(record["spec"], entry)
        s["versions"].append(entry)
        self.save()
        return entry

    def champion(self, spec_id: str) -> dict | None:
        s = self.spec(spec_id)
        return next((v for v in s["versions"] if v["version"] == s["champion"]), None)

    def gate(self, spec_id: str, cand: dict) -> dict:
        m = cand["metrics"]
        if cand.get("synthetic_data"):
            return {"eligible": False, "reasons": ["Trained on synthetic smoke-test data: proves the pipeline, never ships."]}
        if not m.get("samples"):
            return {"eligible": False, "reasons": ["No validation samples."]}
        champ = self.champion(spec_id)
        if champ is None:
            return {"eligible": True, "reasons": ["First model for this task: eligible for human review."]}
        reasons = []
        if (m["miou"] or 0) < (champ["metrics"]["miou"] or 0) + MIN_GAIN:
            reasons.append(f"Overall {m['miou']:.3f} does not beat the champion's {champ['metrics']['miou']:.3f}.")
        for g, vals in champ["metrics"].get("per_group", {}).items():
            for v, old in vals.items():
                new = m.get("per_group", {}).get(g, {}).get(v)
                if new is None or new.get("miou") is None:
                    reasons.append(f"Not measured for {g}={v}.")
                elif old.get("miou") is not None and new["miou"] < old["miou"] - GROUP_TOLERANCE:
                    reasons.append(f"Worse for {g}={v}: {new['miou']:.3f} vs {old['miou']:.3f}.")
        return {"eligible": not reasons, "reasons": reasons or ["Beats the champion overall and for every group."]}

    def promote(self, spec_id: str, version: str, who: str) -> dict:
        """The human step. Refuses versions that failed the gate."""
        s = self.spec(spec_id)
        v = next((x for x in s["versions"] if x["version"] == version), None)
        if not v:
            raise ValueError(f"No {spec_id} {version}.")
        if not v["gate"]["eligible"]:
            raise ValueError("Not eligible: " + "; ".join(v["gate"]["reasons"]))
        if not who.strip():
            raise ValueError("Say who approved the promotion.")
        s["champion"] = version
        v["promoted"] = {"by": who, "at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")}
        self.save()
        return v
