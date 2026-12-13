"""Build the local VTYS status page from project files. Requires only Python."""

import json
import re
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path
from string import Template
from tempfile import NamedTemporaryFile
from urllib.parse import quote


PROJECT = Path(__file__).resolve().parents[1]
ARTIFACTS = Path("artifacts/dmbgn")
ISTANBUL = timezone(timedelta(hours=3))


def read_json(path):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def link(label, relative_path):
    label = escape(label)
    if not (PROJECT / relative_path).is_file():
        return f"<span>{label} · Dosya bulunamadı</span>"
    return f'<a href="{quote(relative_path.as_posix())}">{label}</a>'


def links(entries):
    return '<div class="links">' + "".join(link(*entry) for entry in entries) + "</div>"


def files(entries):
    return '<ul class="files">' + "".join(f"<li>{link(*entry)}</li>" for entry in entries) + "</ul>"


def missing(message):
    return f'<p class="missing">{escape(message)}</p>'


def number(value, digits=0):
    return format(value, f",.{digits}f").translate(str.maketrans(",.", ".,"))


def latest_run():
    runs = []
    for path in (PROJECT / ARTIFACTS / "dmbgn_runs").glob("*/metrikler.json"):
        data = read_json(path)
        if not isinstance(data, dict) or data.get("mode") != "full" or data.get("run_id") != path.parent.name:
            continue
        try:
            scored_at = datetime.fromisoformat(data["scored_at"])
            if scored_at.tzinfo is None:
                continue
            exported = data["exported"]
            values = [("ROC-AUC", number(exported["roc_auc"], 4)),
                      ("Test oturumu", number(data["test_rows"])),
                      ("Log loss", number(exported["log_loss"], 4)),
                      ("Brier skoru", number(exported["brier"], 4))]
        except (KeyError, ValueError, TypeError):
            continue
        runs.append((scored_at, path.parent.relative_to(PROJECT), values))
    return max(runs, key=lambda run: (run[0], run[1].name), default=None)


def model_panel(run):
    if run is None:
        return {"run_info": "", "metrics": missing("Yerelde okunabilir bir tam koşu raporu bulunamadı."),
                "run_links": ""}
    scored_at, path, values = run
    info = f"<p><code>{escape(path.name)}</code> · {scored_at.astimezone(ISTANBUL):%d.%m.%Y %H:%M} TSİ</p>"
    cards = "".join(f'<div class="metric"><dt>{label}</dt><dd>{value}</dd></div>' for label, value in values)
    return {"run_info": info, "metrics": f'<dl class="metrics">{cards}</dl>',
            "run_links": links([("Metrik raporu", path / "metrikler.json"),
                                ("Test skorları", path / "test_skorlari.csv")])}


def candidate_panel(run_path):
    batch = read_json(PROJECT / run_path / "autokdd_demo_parti.json") if run_path else None
    rows = batch.get("satirlar", []) if isinstance(batch, dict) else []
    if not rows:
        return {"candidate_info": "", "candidates": missing("Bu koşu için yerel demo partisi bulunamadı."),
                "candidate_links": ""}

    try:
        rows = sorted(rows, key=lambda row: row["skor_bilgisi"]["skor"], reverse=True)
        body = []
        for row in rows:
            currency = escape(row["para_birimi"])
            discount = number(float(row["indirim_tutari"]), 2)
            minimum = number(float(row["minimum_sepet_tutari"]), 2)
            score = number(row["skor_bilgisi"]["skor"] * 100, 2)
            body.append(f'<tr><td>{escape(row["kupon_id"])}</td><td class="number">{discount} {currency}</td>'
                        f'<td class="number">{minimum} {currency}</td><td class="number">%{score}</td></tr>')
    except (KeyError, TypeError, ValueError):
        return {"candidate_info": "", "candidates": missing("Demo parti dosyası okunamadı."),
                "candidate_links": ""}

    table = ('<div class="table-scroll" tabindex="0" aria-label="Demo aday tablosu">'
             '<table><thead><tr><th scope="col">Kupon</th><th scope="col">İndirim</th>'
             '<th scope="col">Minimum sepet</th><th scope="col">Skor</th></tr></thead>'
             f'<tbody>{"".join(body)}</tbody></table></div>'
             '<p class="detail">Skor, kupon toplanırsa kullanım olasılığını gösterir.</p>')
    return {"candidate_info": f"<p>{len(rows)} aday</p>", "candidates": table,
            "candidate_links": links([("Aday skorları CSV", run_path / "aday_skorlari.csv"),
                                      ("AutoKDD parti JSON", run_path / "autokdd_demo_parti.json")])}


def task_panel():
    tally = PROJECT / "docs" / "tally.md"
    tasks = []
    next_task = ""
    for line in tally.read_text(encoding="utf-8-sig").splitlines():
        if not re.match(r"^\| Y\d{2} \|", line):
            continue
        task_id, title, _, status, note = [part.strip() for part in line.strip("|").split("|", 4)]
        status = status.replace("**", "").partition(" · ")[0]
        style = {"Tamamlandı": " done", "Sırada": " next"}.get(status, "")
        tasks.append(f'<li><span class="task-id">{task_id}</span><span>{escape(title)}</span>'
                     f'<span class="status{style}">{escape(status)}</span></li>')
        if not next_task and status == "Sırada":
            note = re.sub(r"\[([^\]]+)\]\([^)]+\)", r"\1", note)
            next_task = f'<p class="next-task">{escape(note)}</p>'
    content = f'<ul class="tasks">{"".join(tasks)}</ul>' if tasks else missing("Yunus Emre görevleri bulunamadı.")
    return {"tasks": content, "next_task": next_task + links([("İlerleme kaydı", Path("docs/tally.md"))])}


def main():
    run = latest_run()
    run_path = run[1] if run else None
    updated = datetime.now(ISTANBUL)
    repo_entries = [("Yerel model doğrulama kodu", Path("scripts/dmbgn_replay.py")),
                    ("Demo dışa aktarım kodu", Path("scripts/dmbgn_demo.py")),
                    ("DMBGN defteri", Path("notebooks/kupon_kullanim_skoru.ipynb")),
                    ("AutoKDD v1 JSON Schema", Path("contracts/autokdd-parti-v1.schema.json")),
                    ("Demo eşleme girdisi", Path("examples/dmbgn_demo_parti.json")),
                    ("Y01–Y02 skor ve veri sözleşmesi", Path("docs/y01-y02.md"))]
    local_entries = [("Dosya bütünlük listesi", ARTIFACTS / "SHA256SUMS.txt")]
    if run_path:
        local_entries[:0] = [("En iyi model ağırlığı", run_path / "dmbgn_best.pt"),
                             ("Son model kontrol noktası", run_path / "dmbgn_latest.pt"),
                             ("Ön işleme bilgisi", run_path / "on_isleme.json")]
    template = Template((PROJECT / "dashboard" / "index.html").read_text(encoding="utf-8"))
    page = template.substitute(updated=updated.strftime("%d.%m.%Y %H:%M TSİ"), updated_iso=updated.isoformat(),
                               repo_files=files(repo_entries), artifact_files=files(local_entries),
                               **model_panel(run), **candidate_panel(run_path), **task_panel())
    result = PROJECT / "durum.html"
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=PROJECT, delete=False) as file:
        file.write(page)
        staging = Path(file.name)
    try:
        staging.replace(result)
    finally:
        staging.unlink(missing_ok=True)
    print(result)


if __name__ == "__main__":
    main()
