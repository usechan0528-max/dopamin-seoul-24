"""idea_meeting.py 테스트. 표준 라이브러리 unittest로 작성해 pytest 없이도 실행된다.

    python3 -m unittest scripts/test_idea_meeting.py
"""

import csv
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import idea_meeting as im

SAMPLE = """# 발제

## Codex

- **D01 퇴장 후 세 팀** — DDP 출구에서 점포가 받을 팀 수만 연다.
- **D02 막차 전 앙코르** — 공연장이 막차 카드를 준다.

## Claude Opus 5.5

- **C01 [골목] 막차 후 머물 곳** — 막차를 놓친 직장인에게 가게를 추천한다.
- **C02 [공공] 심야 소음 지도** — 소음 민원을 줄인다.

## Gemini 4 Neon

- **G01 막차전 골목분산 패스** — [골목 연결] 관객을 골목으로 보낸다.
- **G02 혼자밤 패스포트** — [청년라이프홍보] 1인 청년 도장깨기.
"""

HEADER = ["id", "타당성", "타당성_근거", "창의성", "창의성_근거",
          "완성도", "완성도_근거", "사업성", "사업성_근거"]


def row(anon_id, scores, tag):
    t, c, w, b = scores
    return {"id": anon_id,
            "타당성": t, "타당성_근거": f"{tag} 타당",
            "창의성": c, "창의성_근거": f"{tag} 창의",
            "완성도": w, "완성도_근거": f"{tag} 완성",
            "사업성": b, "사업성_근거": f"{tag} 사업"}


class ParseTest(unittest.TestCase):
    def test_parses_all_proposals_with_source_and_topic(self):
        props = im.parse_proposals(SAMPLE)
        self.assertEqual([p["orig_id"] for p in props],
                         ["D01", "D02", "C01", "C02", "G01", "G02"])
        by_id = {p["orig_id"]: p for p in props}
        self.assertEqual(by_id["D01"]["source"], "D")
        self.assertIsNone(by_id["D01"]["topic"])
        self.assertEqual(by_id["C01"]["topic"], "골목")
        self.assertEqual(by_id["C02"]["topic"], "공공")
        self.assertEqual(by_id["G01"]["topic"], "골목")
        self.assertEqual(by_id["G02"]["topic"], "청년")

    def test_strips_topic_tags_from_text(self):
        by_id = {p["orig_id"]: p for p in im.parse_proposals(SAMPLE)}
        self.assertEqual(by_id["C01"]["title"], "막차 후 머물 곳")
        self.assertNotIn("[", by_id["G01"]["body"])

    def test_parses_real_file_150(self):
        path = Path(__file__).resolve().parent.parent / "docs/idea-meeting/발제-150개.md"
        if not path.exists():
            self.skipTest("발제 원문 없음")
        props = im.parse_proposals(path.read_text(encoding="utf-8"))
        self.assertEqual(len(props), 150)
        self.assertEqual(len({p["orig_id"] for p in props}), 150)


class AnonymizeTest(unittest.TestCase):
    def setUp(self):
        self.props = im.parse_proposals(SAMPLE)

    def test_public_list_hides_source_and_is_deterministic(self):
        pub1, map1 = im.anonymize(self.props, seed=7)
        pub2, map2 = im.anonymize(self.props, seed=7)
        self.assertEqual(pub1, pub2)
        self.assertEqual(map1, map2)
        self.assertEqual(sorted(map1), ["X001", "X002", "X003", "X004", "X005", "X006"])
        for item in pub1:
            self.assertNotIn("source", item)
            self.assertNotIn("orig_id", item)
            self.assertNotRegex(item["title"] + item["body"], r"\b[DCG]\d{2}\b")

    def test_order_is_shuffled(self):
        pub, mapping = im.anonymize(self.props, seed=7)
        origs = [mapping[p["id"]]["orig_id"] for p in pub]
        self.assertNotEqual(origs, ["D01", "D02", "C01", "C02", "G01", "G02"])


class BallotTest(unittest.TestCase):
    def setUp(self):
        _, self.mapping = im.anonymize(im.parse_proposals(SAMPLE), seed=7)

    def test_excludes_own_proposals(self):
        ids = im.make_ballot(self.mapping, "gemini", seed=1)
        self.assertEqual(len(ids), 4)
        self.assertTrue(all(self.mapping[i]["source"] != "G" for i in ids))

    def test_user_scores_everything(self):
        self.assertEqual(len(im.make_ballot(self.mapping, "user", seed=1)), 6)

    def test_order_differs_by_evaluator(self):
        a = im.make_ballot(self.mapping, "user", seed=1)
        b = im.make_ballot(self.mapping, "user", seed=2)
        self.assertEqual(sorted(a), sorted(b))
        self.assertNotEqual(a, b)

    def test_unknown_evaluator_rejected(self):
        with self.assertRaises(ValueError):
            im.make_ballot(self.mapping, "gpt", seed=1)


class ValidateTest(unittest.TestCase):
    def setUp(self):
        _, self.mapping = im.anonymize(im.parse_proposals(SAMPLE), seed=7)
        self.ids = sorted(self.mapping)
        self.own_g = next(i for i in self.ids if self.mapping[i]["source"] == "G")
        self.other = [i for i in self.ids if self.mapping[i]["source"] != "G"]

    def test_valid_rows_pass(self):
        rows = [row(i, (15, 20, 20, 25), i) for i in self.other]
        valid, errors = im.validate_sheet("gemini", rows, self.mapping)
        self.assertEqual(errors, [])
        self.assertEqual(len(valid), 4)

    def test_self_score_is_rejected(self):
        rows = [row(self.own_g, (20, 25, 25, 30), "own")]
        valid, errors = im.validate_sheet("gemini", rows, self.mapping)
        self.assertEqual(valid, [])
        self.assertTrue(any("자기 안" in e for e in errors))

    def test_out_of_range_score_rejected(self):
        rows = [row(self.other[0], (21, 20, 20, 20), "a")]
        valid, errors = im.validate_sheet("gemini", rows, self.mapping)
        self.assertEqual(valid, [])
        self.assertTrue(any("타당성" in e for e in errors))

    def test_blank_reason_rejected(self):
        r = row(self.other[0], (10, 10, 10, 10), "a")
        r["사업성_근거"] = "  "
        valid, errors = im.validate_sheet("gemini", [r], self.mapping)
        self.assertEqual(valid, [])
        self.assertTrue(any("근거" in e for e in errors))

    def test_copied_reason_across_ids_rejected(self):
        a = row(self.other[0], (10, 10, 10, 10), "a")
        b = row(self.other[1], (10, 10, 10, 10), "b")
        b["사업성_근거"] = a["사업성_근거"]
        valid, errors = im.validate_sheet("gemini", [a, b], self.mapping)
        self.assertEqual(valid, [])
        self.assertTrue(any("복사" in e for e in errors))

    def test_unknown_and_duplicate_ids_rejected(self):
        a = row(self.other[0], (10, 10, 10, 10), "a")
        a2 = row(self.other[0], (11, 10, 10, 10), "a2")
        z = row("X999", (10, 10, 10, 10), "z")
        valid, errors = im.validate_sheet("gemini", [a, a2, z], self.mapping)
        self.assertEqual(valid, [])
        self.assertTrue(any("X999" in e for e in errors))
        self.assertTrue(any("중복" in e for e in errors))

    def test_missing_ballot_ids_reported(self):
        rows = [row(self.other[0], (10, 10, 10, 10), "a")]
        _, errors = im.validate_sheet("gemini", rows, self.mapping)
        self.assertTrue(any("누락" in e for e in errors))


class TallyTest(unittest.TestCase):
    def setUp(self):
        _, self.mapping = im.anonymize(im.parse_proposals(SAMPLE), seed=7)
        self.src = {i: self.mapping[i]["source"] for i in self.mapping}

    def sheets(self, score_fn):
        out = {}
        for ev, own in im.EVALUATORS.items():
            out[ev] = [row(i, score_fn(ev, i), f"{ev}{i}")
                       for i in sorted(self.mapping) if self.src[i] != own]
        return out

    def test_average_excludes_nothing_but_self_and_counts_evaluators(self):
        ranking = im.tally(self.mapping, self.sheets(lambda ev, i: (10, 10, 10, 10)))
        self.assertEqual(len(ranking), 6)
        for r in ranking:
            self.assertEqual(r["evaluators"], 2)
            self.assertEqual(r["total"], 40)

    def test_tie_broken_by_business_then_completeness(self):
        ids = sorted(self.mapping)
        a, b = ids[0], ids[1]

        def fn(ev, i):
            if i == a:
                return (10, 10, 10, 20)
            if i == b:
                return (20, 10, 10, 10)
            return (5, 5, 5, 5)

        ranking = im.tally(self.mapping, self.sheets(fn))
        order = [r["id"] for r in ranking]
        self.assertLess(order.index(a), order.index(b))

    def test_thin_coverage_flagged(self):
        sheets = self.sheets(lambda ev, i: (10, 10, 10, 10))
        sheets["codex"] = []
        ranking = im.tally(self.mapping, sheets)
        thin = [r for r in ranking if r["evaluators"] < 2]
        self.assertTrue(thin)
        self.assertTrue(all(r["flag"] for r in thin))


class AdvanceTest(unittest.TestCase):
    def test_top_n_plus_topic_best(self):
        ranking = [
            {"id": "X1", "topic": "골목"}, {"id": "X2", "topic": "골목"},
            {"id": "X3", "topic": "공공"}, {"id": "X4", "topic": "골목"},
            {"id": "X5", "topic": "청년"}, {"id": "X6", "topic": "청년"},
        ]
        adv = im.advance(ranking, n=2)
        self.assertEqual([r["id"] for r in adv], ["X1", "X2", "X3", "X5"])
        self.assertEqual([r["reason"] for r in adv], ["상위", "상위", "주제 보장", "주제 보장"])

    def test_unknown_topic_not_guaranteed(self):
        ranking = [{"id": "X1", "topic": "골목"}, {"id": "X2", "topic": None}]
        self.assertEqual([r["id"] for r in im.advance(ranking, n=1)], ["X1"])


class CliTest(unittest.TestCase):
    def test_end_to_end(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            src = d / "발제.md"
            src.write_text(SAMPLE, encoding="utf-8")
            pub = d / "public"
            priv = d / "private"
            im.main(["anonymize", str(src), "--public-dir", str(pub),
                     "--private-dir", str(priv), "--seed", "7"])
            self.assertTrue((pub / "익명-목록.md").exists())
            public_text = (pub / "익명-목록.md").read_text(encoding="utf-8")
            self.assertNotIn("D01", public_text)
            # 주제 태그는 일부 출처에만 있어 출처를 드러내므로 공개 목록에 싣지 않는다.
            for topic in ("골목", "공공", "청년"):
                self.assertNotIn(f"`{topic}`", public_text)
            mapping = json.loads((priv / "mapping.json").read_text(encoding="utf-8"))
            self.assertEqual(len(mapping), 6)

            for ev in im.EVALUATORS:
                path = priv / "ballots" / f"{ev}.csv"
                self.assertTrue(path.exists())
                with path.open(encoding="utf-8") as f:
                    rows = list(csv.DictReader(f))
                self.assertEqual(list(rows[0].keys()), HEADER)
                filled = [row(r["id"], (12, 15, 15, 18), f"{ev}{r['id']}") for r in rows]
                scores = priv / "scores"
                scores.mkdir(exist_ok=True)
                with (scores / f"{ev}.csv").open("w", encoding="utf-8", newline="") as f:
                    w = csv.DictWriter(f, fieldnames=HEADER)
                    w.writeheader()
                    w.writerows(filled)

            out = d / "예선-결과.md"
            empty = d / "empty"
            (empty / "scores").mkdir(parents=True)
            (empty / "mapping.json").write_text(json.dumps(mapping), encoding="utf-8")
            self.assertEqual(im.main(["tally", "--private-dir", str(empty), "--out", str(out)]), 1)
            self.assertFalse(out.exists())

            code = im.main(["tally", "--private-dir", str(priv), "--out", str(out), "--top", "2"])
            self.assertEqual(code, 0)
            text = out.read_text(encoding="utf-8")
            self.assertIn("진출", text)
            self.assertIn("X00", text)


if __name__ == "__main__":
    unittest.main()
