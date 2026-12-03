import json
import tempfile
import unittest
from pathlib import Path

import numpy as np
from PIL import Image

import data as D
import factory as F
import planner as Pl
from registry import Registry
from synth import make_pool
from train import train

SPEC = {"id": "t-seg", "classes": ["background", "hair", "face-skin", "body-skin", "clothes", "accessory"], "size": 32, "min_samples": 10}
GOOD_RIGHTS = {"rightsBasis": "isibuko-owned", "rightsHolder": "ISIBUKO", "agreementReference": "A-1", "agreementScope": "ai-training", "commercialTraining": True,
               "allowsTraining": True, "consentId": "C-1", "source": "studio", "acquired": "2026-12-01", "method": "photoshoot"}


class Gate(unittest.TestCase):
    def test_rights_gate(self):
        ok = {"recordKind": "real", "containsPeople": True, "rights": GOOD_RIGHTS, "annotator": "a", "reviewer": "b"}
        self.assertEqual(D.rights_problems(ok), [])
        self.assertTrue(D.rights_problems({**ok, "reviewer": "a"}))                       # self-review
        self.assertTrue(D.rights_problems({**ok, "rights": {**GOOD_RIGHTS, "agreementScope": "product-use"}}))
        self.assertTrue(D.rights_problems({**ok, "rights": {**GOOD_RIGHTS, "consentId": ""}}))  # people without consent
        self.assertTrue(D.rights_problems({**ok, "containsPeople": None, "rights": {**GOOD_RIGHTS, "consentId": None}}))  # unknown = people
        self.assertTrue(D.rights_problems({**ok, "recordKind": "synthetic"}))              # synthetic needs smoke mode
        view_only = {"recordKind": "real", "rights": {"rightsBasis": None, "source": "youtube", "acquired": "x", "method": "connector:youtube-liked"}}
        self.assertTrue(D.rights_problems(view_only))


class Pipeline(unittest.TestCase):
    def setUp(self):
        self.home = Path(tempfile.mkdtemp())
        make_pool(self.home / "pools" / "t-seg", n=40, seed=1)

    def test_split_by_subject_and_manifest_hash(self):
        m = D.build_manifest(self.home / "pools" / "t-seg", SPEC, allow_synthetic=True)
        tr = {a["subject"] for a in m["admitted"] if a["split"] == "train"}
        va = {a["subject"] for a in m["admitted"] if a["split"] == "val"}
        self.assertTrue(tr and va and not (tr & va))
        self.assertEqual(m["hash"], D.build_manifest(self.home / "pools" / "t-seg", SPEC, allow_synthetic=True)["hash"])
        self.assertEqual(len(D.build_manifest(self.home / "pools" / "t-seg", SPEC)["admitted"]), 0)  # synthetic refused by default

    def test_learns_from_zero_and_registry_never_ships_synthetic(self):
        m = D.build_manifest(self.home / "pools" / "t-seg", SPEC, allow_synthetic=True)
        rec = train(m, self.home / "runs" / "a", {"width": 6, "epochs": 12, "batch": 8, "lr": 4e-3, "minutes": 2}, log=lambda s: None)
        self.assertLess(rec["loss"][-1], rec["loss"][0] * 0.6, rec["loss"])
        self.assertGreater(rec["metrics"]["miou"], 0.35)  # far above chance (~0.17) after a few seconds
        self.assertIn("hair_texture", rec["metrics"]["per_group"])
        reg = Registry(self.home / "registry")
        e = reg.add(rec)
        self.assertFalse(e["gate"]["eligible"])
        with self.assertRaises(ValueError):
            reg.promote("t-seg", e["version"], "someone")

    def test_gate_blocks_group_regressions(self):
        reg = Registry(self.home / "registry")
        base = {"spec": "t-seg", "model": {}, "config_hash": "x", "weights_hash": "w", "data_hash": "d", "train_cfg": {}, "seconds": 1, "synthetic_data": False}
        w = self.home / "w.npz"
        np.savez(w, a=np.zeros(1))
        champ = reg.add({**base, "weights": str(w), "metrics": {"samples": 50, "miou": 0.80, "per_group": {"hair_texture": {"coily": {"samples": 30, "miou": 0.78}, "straight": {"samples": 30, "miou": 0.82}}}}})
        reg.promote("t-seg", champ["version"], "Ntuthuko")
        worse_for_coily = reg.add({**base, "weights": str(w), "metrics": {"samples": 50, "miou": 0.83, "per_group": {"hair_texture": {"coily": {"samples": 30, "miou": 0.70}, "straight": {"samples": 30, "miou": 0.90}}}}})
        self.assertFalse(worse_for_coily["gate"]["eligible"])
        self.assertTrue(any("coily" in r for r in worse_for_coily["gate"]["reasons"]))
        better = reg.add({**base, "weights": str(w), "metrics": {"samples": 50, "miou": 0.84, "per_group": {"hair_texture": {"coily": {"samples": 30, "miou": 0.80}, "straight": {"samples": 30, "miou": 0.86}}}}})
        self.assertTrue(better["gate"]["eligible"])

    def test_planner_targets_weaknesses_and_asks_for_data(self):
        m = D.build_manifest(self.home / "pools" / "t-seg", SPEC, allow_synthetic=True)
        first = Pl.propose(SPEC, [], m)
        self.assertEqual(first["experiments"][0]["why"], "first baseline")
        last = {"train_cfg": dict(Pl.BASE), "metrics": {"miou": 0.6, "per_class": {"background": 0.9, "hair": 0.3, "face-skin": 0.7},
                "per_group": {"lighting": {"low": {"samples": 5, "miou": 0.4}, "bright": {"samples": 40, "miou": 0.7}}}}}
        plan = Pl.propose(SPEC, [last], m)
        self.assertIn("hair", plan["experiments"][0]["why"])
        self.assertEqual(plan["experiments"][0]["cfg"]["boost"], {"1": 1.6})
        self.assertTrue(any("lighting=low" in r for r in plan["data_requests"]))

    def test_intake_makes_untrainable_drafts(self):
        rec_dir = self.home / "intake"
        (rec_dir / "media").mkdir(parents=True)
        Image.new("RGB", (40, 40), (120, 80, 60)).save(rec_dir / "media" / "ig1.jpg")
        (rec_dir / "records.jsonl").write_text(json.dumps({"id": "instagram:ig1", "use": "owned-needs-consent-check", "file": str(rec_dir / "media" / "ig1.jpg"),
                                                          "rights": {"rightsBasis": "isibuko-owned", "source": "instagram", "acquired": "2026-12-03", "method": "connector:instagram-own-image"}}) + "\n")
        spec = {**SPEC, "id": "drafts"}
        self.assertEqual(F.intake(self.home, rec_dir, spec, log=lambda s: None), 1)
        m = D.build_manifest(self.home / "pools" / "drafts", spec)
        self.assertEqual(len(m["admitted"]), 0)
        self.assertTrue(any("consent" in r for r in m["rejected"][0]["reasons"]))


if __name__ == "__main__":
    unittest.main()
