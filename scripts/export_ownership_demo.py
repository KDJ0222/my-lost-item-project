"""Export the current ownership UI as one offline HTML file (no server needed)."""
from pathlib import Path
import re

BASE = Path(__file__).resolve().parents[1]


def main():
    html = (BASE / "templates/ownership-demo.html").read_text(encoding="utf-8")
    css = (BASE / "static/css/ownership-demo.css").read_text(encoding="utf-8")
    html = re.sub(r'<link rel="stylesheet" href="/assets/css/ownership-demo\.css[^\"]*">',
                  lambda _: "<style>\n" + css + "\n</style>", html)
    sources = re.findall(r'<script defer src="(/assets/[^\"]+)"></script>', html)
    scripts = []
    for source in sources:
        path = source.removeprefix("/assets/").split("?", 1)[0]
        script = (BASE / "static" / path).read_text(encoding="utf-8")
        script = re.sub(r"</script", lambda _: r"<\/script", script, flags=re.IGNORECASE)
        script = script.replace("href:'/'", "href:'http://127.0.0.1:8000/'")
        scripts.append("<script>\n" + script + "\n</script>")
    html = re.sub(r'<script defer src="/assets/[^\"]+"></script>', "", html)
    html = html.replace("</body>", "\n".join(scripts) + "\n</body>")
    target = BASE / "output/ownership-demo.html"
    target.parent.mkdir(exist_ok=True)
    target.write_text(html, encoding="utf-8")
    print("Exported output/ownership-demo.html")


if __name__ == "__main__":
    main()
