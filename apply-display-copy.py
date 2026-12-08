"""Apply the reviewed four-language copy to the current Ezpz release."""
import argparse
import base64
import csv
import html
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent
LANGUAGES = ("zh", "en", "id", "hi")
MEDIA_TYPES = {".png": "image/png", ".svg": "image/svg+xml", ".ttf": "font/ttf"}
MARKERS = ("<aside class=\"support-tabs\"", "gamepad:", "home.browserTitle")


def read_object(page, name):
    start = page.index(f"const {name}=") + len(f"const {name}=")
    value, size = json.JSONDecoder().raw_decode(page[start:])
    return value, start, start + size


def assign_text(root, path, value):
    keys = [int(key) if key.isdecimal() else key for key in path]
    for key in keys[:-1]:
        root = root[key]
    previous = root[keys[-1]]
    assert isinstance(previous, str) and value, path
    markup = r"<[^>]+>|\$\{[^}]+\}|\{\{[^}]+\}\}"
    assert re.findall(markup, previous) == re.findall(markup, value), path
    root[keys[-1]] = value


def rewrite(page):
    assert all(marker in page for marker in MARKERS)
    content, _, _ = read_object(page, "CONTENT")
    outlines, _, _ = read_object(page, "OUTLINES")
    feedback, _, _ = read_object(page, "PRODUCT_COPY")
    download = {language: {} for language in LANGUAGES}
    with (ROOT / "display-copy.tsv").open(encoding="utf-8", newline="") as handle:
        rows = list(csv.DictReader(handle, delimiter="\t"))
    assert len({row["path"] for row in rows}) == len(rows)
    for row in rows:
        assert set(row) == {"path", *LANGUAGES}, row
        section, *path = row["path"].split("/")
        for language in LANGUAGES:
            value = row[language]
            if section == "outlines":
                assign_text(outlines[path[0]][language], path[1:], value)
            elif section == "feedback":
                assign_text(feedback[language], path, value)
            elif section == "downloadCopy":
                download[language][path[0]] = value
            else:
                assign_text(content[language], [section, *path], value)
    for name, value in (("CONTENT", content), ("OUTLINES", outlines), ("PRODUCT_COPY", feedback)):
        _, start, end = read_object(page, name)
        page = page[:start] + json.dumps(value, ensure_ascii=False, indent=2) + page[end:]
    line, = re.findall(r"^function downloadCopy\(\).*?$", page, flags=re.M)
    for language, entries in download.items():
        start = line.index(language + ":{") + len(language) + 2
        end = line.index("}", start)
        fragment = line[start:end]
        for key, value in entries.items():
            fragment, count = re.subn(
                rf'''\b{key}:(?:'[^']*'|"(?:[^"\\]|\\.)*")''',
                lambda _: key + ":" + json.dumps(value, ensure_ascii=False),
                fragment,
            )
            assert count == 1, (language, key)
        line = line[:start] + fragment + line[end:]
    page = re.sub(r"^function downloadCopy\(\).*?$", lambda _: line, page, flags=re.M)
    replacements = {
        r'(<meta name="description" content=")[^"]*(">)': html.escape(content["en"]["home"]["description"], quote=True),
        r"(<title>).*?(</title>)": html.escape("Ezpz | " + content["en"]["home"]["browserTitle"]),
    }
    for pattern, value in replacements.items():
        page, count = re.subn(pattern, lambda m: m[1] + value + m[2], page)
        assert count == 1, pattern
    return page


def standalone(page, dist):
    encoded = {}

    def embed(match):
        name = match[0]
        if name not in encoded:
            asset = dist / name
            payload = base64.b64encode(asset.read_bytes()).decode("ascii")
            encoded[name] = f"data:{MEDIA_TYPES[asset.suffix]};base64,{payload}"
        return encoded[name]

    return re.sub(r"assets/[\w.-]+\.(?:svg|png|ttf)\b", embed, page)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path)
    parser.add_argument("dist", type=Path)
    parser.add_argument("--standalone", type=Path)
    args = parser.parse_args()
    baseline = args.baseline.read_bytes()
    text = rewrite(baseline.decode("utf-8").replace("\r\n", "\n"))
    if args.standalone:
        args.standalone.write_bytes(standalone(text, args.dist).encode("utf-8"))
    line_ending = "\r\n" if baseline.count(b"\r\n") > baseline.count(b"\n") / 2 else "\n"
    for name in ("index.html", "404.html"):
        (args.dist / name).write_bytes(text.replace("\n", line_ending).encode("utf-8"))


if __name__ == "__main__":
    main()
