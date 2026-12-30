"""Validate the public lessons and make a small routing index. Python 3.10+."""
import argparse
import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from urllib.parse import urlparse
from zlib import crc32

DATA = Path(__file__).resolve().parents[1] / "site" / "data"
INFRA = "AI Infra"
HIDDEN_CATEGORIES = {"数学", "专业", "业务", "产品", "概率"}


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


def require(ok, message):
    if not ok:
        raise ValueError(message)


def validate_research(item, where):
    refs = item.get("references", [])
    require(refs and item.get("research_query", "").strip(), f"Missing question-specific research: {where}")
    for ref in refs:
        loc = urlparse(ref.get("url", ""))
        require(ref.get("title", "").strip() and loc.scheme == "https" and loc.hostname
                and not re.search(r"\s", ref["url"]), f"Invalid question source: {where}")
    for field in ("prompt", "spoken", "detail", "question", "answer"):
        require(not re.search(r"题库索引|【本章第|这道追问要检查|尚未确认|待复核|\ufffd", item.get(field, "")),
                f"Unedited text in {field}: {where}")


def validate_lesson(book, point, ids, used):
    key = point["id"]
    require((book["id"], book["title"]) == (key, point["title"]), f"Topic mismatch: {key}")
    require(book["references"], f"No references: {key}")
    for name, url in book["references"]:
        loc = urlparse(url)
        require(name.strip() and loc.scheme == "https" and loc.hostname
                and not re.search(r"\s", url), f"Invalid reference: {key} {url}")
    require(book["questions"], f"No questions: {key}")
    titles, linked = set(), set()

    def unique(text, field):
        label = re.sub(r"[\W_]+", "", text.casefold())
        prev = used[field].get(label)
        require(not prev, f"Repeated {field}: {prev} and {key} {text[:50]}")
        used[field][label] = key

    for num, section in enumerate(book["questions"], 1):
        where = f'{point["title"]} #{num}'
        origins = section["origins"]
        require(origins and len(set(origins)) == len(origins) and set(origins) <= ids,
                f"Invalid original question links: {where}, {origins}")
        linked.update(origins)
        title = section["title"].strip()
        require(title and title not in titles, f"Missing or duplicate title: {where}")
        titles.add(title)
        for field in ("prompt", "spoken", "detail"):
            value = section[field]
            require(value.strip(), f"Missing {field}: {where}")
            # Prompts identify distinct entries. Answers may intentionally explain
            # the same underlying mechanism in more than one chapter.
            if field == "prompt":
                unique(value, field)
        require(len(section["spoken"]) >= 35 and len(section["detail"]) >= 100,
                f"Incomplete explanation: {where}")
        researched = section.get("format") == "independent-v2"
        if researched:
            validate_research(section, where)
            require(len(section["probes"]) == 10, f"Expected ten follow-ups: {where}")
            require(len({s["research_query"] for s in [section, *section["probes"]]}) == 11,
                    f"Repeated search within question: {where}")
        else:
            standard = section.get("standard")
            require(standard and standard.get("version") == 1 and standard.get("order") == [
                "结论先说", "原理链路", "工程落地", "性能证据", "故障边界", "取舍判断"
            ], f"Missing AI Infra standard structure: {where}")
            require(len(standard.get("sections", [])) == 6, f"Incomplete AI Infra standard structure: {where}")
            for block in standard["sections"]:
                require(block.get("label", "").strip() and block.get("body", "").strip(),
                        f"Missing standard section: {where}")
        require(len(section["probes"]) >= 10, f"Too few follow-ups: {where}")
        for index, probe in enumerate(section["probes"], 1):
            if researched:
                validate_research(probe, f"{where} / {index}")
                prompt, answer = probe["question"], probe["answer"]
                require(len(answer.strip()) >= 100, f"Incomplete follow-up: {where} / {index}")
                unique(answer, "independent answer")
            elif isinstance(probe, dict):
                prompt, answer = probe.get("question", ""), probe.get("answer", "")
                require(probe.get("interviewer_checks", "").strip() and probe.get("answer_route", "").strip(),
                        f"Missing follow-up metadata: {where}")
            else:
                prompt, answer = probe
            require(prompt.strip() and answer.strip(), f"Missing follow-up content: {where}")
            unique(prompt, "follow-up")
    require(ids == linked, f"Unmapped questions in {key}: {ids - linked}")


def validate_general_standards(visible_points):
    root = DATA / "standards"
    if not root.exists():
        return
    index_path = root / "index.json"
    require(index_path.exists(), "Missing general standards index")
    index = read(index_path)
    expected = {}
    for point in visible_points:
        category = point["category"].split("/", 1)[0]
        if category != INFRA:
            expected.setdefault(category, set()).add(point["id"])
    require(set(index) == set(expected), f"General standards categories mismatch: {set(expected) ^ set(index)}")
    order = ["结论先说", "原理链路", "工程落地", "性能证据", "故障边界", "取舍判断"]
    for category, point_ids in expected.items():
        path = root / index[category]
        require(path.exists(), f"Missing general standards file: {category}")
        bundle = read(path)
        require(set(bundle.get("points", {})) == point_ids, f"General standards points mismatch: {category}")
        for point_id, entry in bundle["points"].items():
            chapter = entry.get("chapter", {})
            standard = chapter.get("standard")
            require(standard and standard.get("version") == 1 and standard.get("order") == order,
                    f"Missing general standard structure: {point_id}")
            require(len(standard.get("sections", [])) == 6, f"Incomplete general standard: {point_id}")
            for block in standard["sections"]:
                require(block.get("label", "").strip() and block.get("body", "").strip(),
                        f"Empty general standard section: {point_id}")
            probes = chapter.get("probes", [])
            require(len(probes) >= 10, f"Too few general follow-ups: {point_id}")
            for probe in probes:
                require(isinstance(probe, dict) and probe.get("question", "").strip()
                        and probe.get("answer", "").strip()
                        and probe.get("interviewer_checks", "").strip()
                        and probe.get("answer_route", "").strip(),
                        f"Invalid general follow-up: {point_id}")


def validate_merged_questions(data, visible_points):
    path = DATA / "merged_questions.json"
    require(path.exists(), "Missing merged question index")
    payload = read(path)
    expected = {p["id"] for p in visible_points}
    merged = payload.get("points", {})
    require(set(merged) == expected, "Merged question points mismatch")
    source_ids = {q["id"] for q in data["questions"]}
    for point_id, rows in merged.items():
        require(isinstance(rows, list) and len(rows) <= 20, f"Too many merged questions: {point_id}")
        for row in rows:
            require(row.get("question", "").strip() and row.get("sourceIds"),
                    f"Invalid merged question: {point_id}")
            require(set(row["sourceIds"]) <= source_ids, f"Unknown merged source: {point_id}")


def build(preview=False):
    data = read(DATA / "corpus.json")
    visible_points = [p for p in data["points"] if p["category"].split("/", 1)[0] not in HIDDEN_CATEGORIES]
    validate_general_standards(visible_points)
    validate_merged_questions(data, visible_points)
    point_ids = {p["id"] for p in visible_points if p["category"].startswith(INFRA + "/")}
    expected = {key.split(":")[1] for key in point_ids}
    files = {f.stem: f for f in (DATA / "infra").glob("*.json")}
    require(not files.keys() - expected, f"Orphan lessons: {files.keys() - expected}")
    if not preview:
        require(files.keys() == expected, f"Missing {len(expected - files.keys())} lessons")
    source_ids, counts = defaultdict(set), Counter()
    for q in data["questions"]:
        for pid in q["pointIds"]:
            source_ids[pid].add(q["id"])
    topics, used = [], defaultdict(dict)
    merged_payload = read(DATA / "merged_questions.json").get("points", {})
    linked_ids, totals = set(), Counter()
    for p in visible_points:
        key, title = p["id"], p["title"]
        category, group = p["category"].split("/")[:2]
        raw_count = len(source_ids[key])
        display_count = raw_count if key in point_ids else len(merged_payload.get(key, []))
        topic = dict(id=key, title=title, category=category, group=group,
                     frequency=p["frequency"], count=display_count, sourceCount=raw_count)
        if key in point_ids and key.split(":")[1] in files:
            path = files[key.split(":")[1]]
            book = read(path)
            validate_lesson(book, p, source_ids[key], used)
            chapters = book["questions"]
            topic.update(
                version=f"{crc32(path.read_text(encoding='utf-8').encode()):08x}",
                count=len(chapters),
                chapters=[{k: q[k] for k in ("title", "prompt", "origins")} for q in chapters],
            )
            totals.update(points=1, associations=len(source_ids[key]), questions=len(chapters),
                          followups=sum(len(q["probes"]) for q in chapters))
            linked_ids.update(source_ids[key])
        counts[category] += topic["count"]
        topics.append(topic)
    totals["uniqueSources"] = len(linked_ids)
    totals["withOriginalAnswers"] = sum(bool(q["answer"]) and q["id"] in linked_ids
                                       for q in data["questions"])
    categories = sorted((c for c in data["categories"] if c["name"] not in HIDDEN_CATEGORIES), key=lambda c: -c["frequency"])
    meta = dict(data["meta"], categoryCount=len(categories), pointCount=len(visible_points))
    return dict(meta=meta, study=totals, points=topics, categories=[
        dict(name=c["name"], count=counts[c["name"]],
             children=[sub["name"] for sub in c["children"]]) for c in categories
    ])


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--check", action="store_true", help="check the committed index without writing")
    mode.add_argument("--preview", action="store_true", help="local only: allow missing lessons")
    args = parser.parse_args()
    catalog = build(args.preview)
    out = DATA / "catalog.json"
    payload = json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n"
    if args.check:
        require(out.read_text(encoding="utf-8") == payload, "Stale catalog: run python scripts/catalog.py")
    else:
        out.write_text(payload, encoding="utf-8", newline="\n")
    print("AI Infra:", dict(catalog["study"]))
