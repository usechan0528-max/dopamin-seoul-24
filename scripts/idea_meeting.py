#!/usr/bin/env python3
"""
아이디어 회의 v2 진행 스크립트 (docs/idea-meeting/회의-규칙.md 0~1단계).

Usage:
    python3 scripts/idea_meeting.py anonymize docs/idea-meeting/발제-150개.md [--seed N] [--with-user]
    python3 scripts/idea_meeting.py tally [--top 9] [--out docs/idea-meeting/예선-결과.md]

비공개 파일(출처 매핑, 투표지, 점수표)은 기본적으로 프로젝트 밖
~/.dopamin-idea-meeting/ 에 둔다. 평가자 도구가 프로젝트 폴더를 읽어도 출처와
다른 평가자의 점수를 볼 수 없게 하기 위해서다.
"""

import argparse
import csv
import json
import random
import re
import sys
from collections import Counter
from pathlib import Path
from typing import Optional

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_PRIVATE = Path.home() / ".dopamin-idea-meeting"
DEFAULT_PUBLIC = ROOT / "docs" / "idea-meeting" / "v2"

# 평가자 → 자기 안 출처 접두어. user는 자기 안이 없어 전부 채점한다.
EVALUATORS = {"codex": "D", "claude": "C", "gemini": "G"}
OPTIONAL_EVALUATORS = {"user": None}

# PRD 배점. 동점 시 비교 순서도 PRD를 따른다.
CRITERIA = {"타당성": 20, "창의성": 25, "완성도": 25, "사업성": 30}
TIE_BREAK = ["사업성", "완성도", "창의성", "타당성"]
HEADER = ["id"] + [c for k in CRITERIA for c in (k, f"{k}_근거")]

TOPIC_ALIASES = {"골목": "골목", "골목 연결": "골목", "공공": "공공", "공공 상생": "공공",
                 "청년": "청년", "청년라이프홍보": "청년", "청년라이프&홍보": "청년"}

LINE_RE = re.compile(r"^- \*\*([DCG]\d{2}) (.+?)\*\* — (.+)$")
TAG_RE = re.compile(r"\[([^\]]+)\]\s*")


def _take_topic(text: str) -> tuple[str, Optional[str]]:
    topic = None
    m = TAG_RE.search(text)
    if m and m.group(1).strip() in TOPIC_ALIASES:
        topic = TOPIC_ALIASES[m.group(1).strip()]
        text = (text[:m.start()] + text[m.end():]).strip()
    return text, topic


def parse_proposals(text: str) -> list[dict]:
    """발제 원문에서 `- **D01 제목** — 본문` 줄을 읽는다. 주제 태그는 분리한다."""
    out = []
    for line in text.splitlines():
        m = LINE_RE.match(line.strip())
        if not m:
            continue
        orig_id, title, body = m.groups()
        title, t1 = _take_topic(title)
        body, t2 = _take_topic(body)
        out.append({"orig_id": orig_id, "source": orig_id[0],
                    "title": title, "body": body, "topic": t1 or t2})
    return out


def anonymize(proposals: list[dict], seed: int) -> tuple[list[dict], dict]:
    """무작위 순서로 X001부터 번호를 붙인다. 공개 목록에는 출처를 넣지 않는다."""
    shuffled = proposals[:]
    random.Random(seed).shuffle(shuffled)
    public, mapping = [], {}
    for n, p in enumerate(shuffled, 1):
        anon = f"X{n:03d}"
        # 주제 태그는 일부 출처에만 있어 출처를 드러낸다. 공개 목록에서는 빼고 매핑에만 둔다.
        public.append({"id": anon, "title": p["title"], "body": p["body"]})
        mapping[anon] = {"orig_id": p["orig_id"], "source": p["source"], "topic": p["topic"]}
    return public, mapping


def own_source(evaluator: str) -> Optional[str]:
    if evaluator in EVALUATORS:
        return EVALUATORS[evaluator]
    if evaluator in OPTIONAL_EVALUATORS:
        return None
    raise ValueError(f"알 수 없는 평가자: {evaluator}")


def make_ballot(mapping: dict, evaluator: str, seed: int) -> list[str]:
    """자기 안을 뺀 채점 대상 목록. 평가자마다 다른 순서로 섞는다."""
    own = own_source(evaluator)
    ids = sorted(i for i, m in mapping.items() if m["source"] != own)
    random.Random(seed).shuffle(ids)
    return ids


def validate_sheet(evaluator: str, rows: list[dict], mapping: dict) -> tuple[list[dict], list[str]]:
    """점수표 검증. 유효한 행과 오류 메시지를 돌려준다. 오류가 있는 행은 집계하지 않는다."""
    own = own_source(evaluator)
    errors: list[str] = []
    bad: set[int] = set()

    ids = [(r.get("id") or "").strip() for r in rows]
    counts = Counter(ids)
    reason_owner: dict[str, set[int]] = {}

    for idx, r in enumerate(rows):
        rid = ids[idx]
        where = f"{evaluator} {rid or '(빈 id)'}"
        if rid not in mapping:
            errors.append(f"{where}: 목록에 없는 id")
            bad.add(idx)
            continue
        if counts[rid] > 1:
            errors.append(f"{where}: 중복 채점")
            bad.add(idx)
        if mapping[rid]["source"] == own:
            errors.append(f"{where}: 자기 안 채점은 무효")
            bad.add(idx)
        for crit, max_score in CRITERIA.items():
            try:
                v = float(r.get(crit, ""))
            except ValueError:
                errors.append(f"{where}: {crit} 점수가 숫자가 아님")
                bad.add(idx)
                continue
            if not 0 <= v <= max_score:
                errors.append(f"{where}: {crit} 점수 {v:g}가 0~{max_score} 범위 밖")
                bad.add(idx)
            reason = (r.get(f"{crit}_근거") or "").strip()
            if not reason:
                errors.append(f"{where}: {crit} 근거가 비어 있음")
                bad.add(idx)
            else:
                reason_owner.setdefault(reason, set()).add(idx)

    for reason, owners in reason_owner.items():
        if len({ids[i] for i in owners}) > 1:
            names = ", ".join(sorted({ids[i] for i in owners}))
            errors.append(f"{evaluator} {names}: 근거 문장 복사 \"{reason[:30]}\"")
            bad |= owners

    expected = {i for i, m in mapping.items() if m["source"] != own}
    missing = sorted(expected - set(ids))
    if missing:
        errors.append(f"{evaluator}: 누락 {len(missing)}건 ({', '.join(missing[:10])}"
                      f"{' …' if len(missing) > 10 else ''})")

    valid = [r for i, r in enumerate(rows) if i not in bad]
    return valid, errors


def tally(mapping: dict, sheets: dict[str, list[dict]]) -> list[dict]:
    """검증된 행만 평균한다. 평가자가 2명 미만인 안은 flag로 표시한다."""
    collected: dict[str, list[dict]] = {i: [] for i in mapping}
    for ev, rows in sheets.items():
        valid, _ = validate_sheet(ev, rows, mapping)
        for r in valid:
            collected[r["id"].strip()].append(r)

    ranking = []
    for anon, rows in collected.items():
        n = len(rows)
        avg = {k: (sum(float(r[k]) for r in rows) / n if n else 0.0) for k in CRITERIA}
        ranking.append({"id": anon, "topic": mapping[anon]["topic"], "evaluators": n,
                        "total": round(sum(avg.values()), 2),
                        **{k: round(v, 2) for k, v in avg.items()},
                        "flag": "평가자 부족" if n < 2 else ""})
    ranking.sort(key=lambda r: (-r["total"], *(-r[k] for k in TIE_BREAK), r["id"]))
    return ranking


def advance(ranking: list[dict], n: int = 9) -> list[dict]:
    """상위 n안 + 상위 n안에 없는 주제의 최고점 안. 주제 미상 안은 보장 대상이 아니다."""
    picked = {r["id"]: "상위" for r in ranking[:n]}
    covered = {r["topic"] for r in ranking[:n]}
    for r in ranking:
        if r["topic"] and r["topic"] not in covered:
            picked[r["id"]] = "주제 보장"
            covered.add(r["topic"])
    return [{**r, "reason": picked[r["id"]]} for r in ranking if r["id"] in picked]


# ---------------------------------------------------------------------------
# 파일 입출력
# ---------------------------------------------------------------------------

def _write_public(public: list[dict], path: Path, seed: int) -> None:
    lines = ["# 익명 발제 목록", "",
             f"출처와 주제 태그를 지우고 무작위로 섞었다(seed {seed}).", ""]
    for p in public:
        lines.append(f"- **{p['id']} {p['title']}** — {p['body']}")
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def _write_ballot(ids: list[str], path: Path) -> None:
    with path.open("w", encoding="utf-8", newline="") as f:
        w = csv.DictWriter(f, fieldnames=HEADER)
        w.writeheader()
        for i in ids:
            w.writerow({"id": i})


def _read_rows(path: Path) -> list[dict]:
    with path.open(encoding="utf-8-sig") as f:
        return list(csv.DictReader(f))


def _write_result(ranking: list[dict], adv: list[dict], errors: list[str], path: Path) -> None:
    lines = ["# 예선 결과", "", "## 진출", "",
             "| 순위 | id | 주제 | 총점 | 사유 |", "|---|---|---|---|---|"]
    pos = {r["id"]: n for n, r in enumerate(ranking, 1)}
    for r in adv:
        lines.append(f"| {pos[r['id']]} | {r['id']} | {r['topic'] or '-'} | {r['total']} | {r['reason']} |")
    lines += ["", "## 전체 순위", "",
              "| 순위 | id | 주제 | 총점 | 타당성 | 창의성 | 완성도 | 사업성 | 평가자 | 비고 |",
              "|---|---|---|---|---|---|---|---|---|---|"]
    for n, r in enumerate(ranking, 1):
        lines.append(f"| {n} | {r['id']} | {r['topic'] or '-'} | {r['total']} | {r['타당성']} | "
                     f"{r['창의성']} | {r['완성도']} | {r['사업성']} | {r['evaluators']} | {r['flag']} |")
    lines += ["", "## 검증 오류", ""]
    lines += [f"- {e}" for e in errors] or ["- 없음"]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")


def cmd_anonymize(args) -> int:
    props = parse_proposals(Path(args.source).read_text(encoding="utf-8"))
    if not props:
        print("발제 줄을 찾지 못했습니다.", file=sys.stderr)
        return 1
    public, mapping = anonymize(props, args.seed)
    pub, priv = Path(args.public_dir), Path(args.private_dir)
    pub.mkdir(parents=True, exist_ok=True)
    (priv / "ballots").mkdir(parents=True, exist_ok=True)
    (priv / "scores").mkdir(exist_ok=True)

    _write_public(public, pub / "익명-목록.md", args.seed)
    (priv / "mapping.json").write_text(json.dumps(mapping, ensure_ascii=False, indent=2), encoding="utf-8")
    evaluators = list(EVALUATORS) + (["user"] if args.with_user else [])
    for n, ev in enumerate(evaluators, 1):
        _write_ballot(make_ballot(mapping, ev, args.seed * 100 + n), priv / "ballots" / f"{ev}.csv")
    print(f"{len(props)}개 익명화 → {pub / '익명-목록.md'}")
    print(f"투표지·매핑 → {priv} (평가자에게 매핑과 다른 투표지를 보여주지 마세요)")
    return 0


def cmd_tally(args) -> int:
    priv = Path(args.private_dir)
    mapping = json.loads((priv / "mapping.json").read_text(encoding="utf-8"))
    known = set(EVALUATORS) | set(OPTIONAL_EVALUATORS)
    sheets, errors = {}, []
    for path in sorted((priv / "scores").glob("*.csv")):
        if path.stem not in known:
            errors.append(f"{path.name}: 알 수 없는 평가자 파일, 무시")
            continue
        sheets[path.stem] = _read_rows(path)
    if not sheets:
        print(f"{priv / 'scores'}에 점수표가 없어 집계하지 않습니다.", file=sys.stderr)
        return 1
    for ev in EVALUATORS:
        if ev not in sheets:
            errors.append(f"{ev}: 점수표 없음(결석)")
    for ev, rows in sheets.items():
        errors += validate_sheet(ev, rows, mapping)[1]

    ranking = tally(mapping, sheets)
    adv = advance(ranking, args.top)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    _write_result(ranking, adv, errors, out)
    print(f"진출 {len(adv)}안, 검증 오류 {len(errors)}건 → {out}")
    return 0


def main(argv: Optional[list[str]] = None) -> int:
    ap = argparse.ArgumentParser(description="아이디어 회의 v2 익명화·투표지·집계")
    sub = ap.add_subparsers(dest="cmd", required=True)

    a = sub.add_parser("anonymize", help="발제 원문 익명화와 평가자별 투표지 생성")
    a.add_argument("source")
    a.add_argument("--seed", type=int, default=20261126)
    a.add_argument("--public-dir", default=str(DEFAULT_PUBLIC))
    a.add_argument("--private-dir", default=str(DEFAULT_PRIVATE))
    a.add_argument("--with-user", action="store_true", help="사용자용 투표지도 만든다")
    a.set_defaults(func=cmd_anonymize)

    t = sub.add_parser("tally", help="scores/*.csv 검증과 집계, 진출안 선정")
    t.add_argument("--private-dir", default=str(DEFAULT_PRIVATE))
    t.add_argument("--top", type=int, default=9)
    t.add_argument("--out", default=str(DEFAULT_PUBLIC / "예선-결과.md"))
    t.set_defaults(func=cmd_tally)

    args = ap.parse_args(argv)
    return args.func(args)


if __name__ == "__main__":
    sys.exit(main())
