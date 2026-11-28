"""Build the self-contained PGR-Warzone.html from the web sources and current data."""

import hashlib
import json
from pathlib import Path


def inline_asset(template: str, tag: str, replacement: str) -> str:
    if template.count(tag) != 1:
        raise ValueError(f"Expected exactly one {tag} in web/index.html")
    return template.replace(tag, replacement)


def build_page(root: Path) -> str:
    web = root / "web"
    page = (web / "index.html").read_text(encoding="utf-8")
    license_text = (root / "LICENSE").read_text(encoding="utf-8").strip()
    page = inline_asset(page, "<head>", f"<head>\n    <!--\n{license_text}\n    -->")
    styles = (web / "styles.css").read_text(encoding="utf-8")
    scripts = "\n\n".join(
        (web / name).read_text(encoding="utf-8")
        for name in ("validate.js", "offline.js", "app.js")
    )
    if "</style" in styles.lower() or "</script" in scripts.lower() or "<!--" in scripts:
        raise ValueError("Inline CSS/JS contains an HTML raw-text delimiter")

    dataset = json.loads((root / "data" / "warzone.json").read_text(encoding="utf-8"))
    # HTML parses script end tags even inside JSON strings.
    data = json.dumps(dataset, ensure_ascii=False, allow_nan=False, separators=(",", ":"))
    data = data.replace("<", r"\u003c")
    snapshot = hashlib.sha256(data.encode("utf-8")).hexdigest()
    bundle = (
        f'<script id="offline-data" type="application/json" data-snapshot="{snapshot}">'
        f'{data}</script>\n    <script type="module">\n{scripts}\n</script>'
    )
    page = inline_asset(page, '<link rel="stylesheet" href="/styles.css" />', f"<style>\n{styles}\n</style>")
    return inline_asset(page, '<script type="module" src="/app.js"></script>', bundle)


if __name__ == "__main__":
    project = Path(__file__).resolve().parents[1]
    output = project / "PGR-Warzone.html"
    output.write_bytes(build_page(project).encode("utf-8"))
    print(output)
