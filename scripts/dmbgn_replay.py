"""Reproduce an archived DMBGN run and optionally export its demo candidates."""

import argparse
import json
import os
import sys
from pathlib import Path


def export_batch(project, root, namespace, output):
    from dmbgn_demo import build_batch, source_data, validate_schema, write_output

    template = project / "examples" / "dmbgn_demo_parti.json"
    schema = project / "contracts" / "autokdd-parti-v1.schema.json"
    batch = json.loads(template.read_text(encoding="utf-8"))
    metrics = namespace["recorded"]
    batch["parti_id"] = f"demo-dmbgn-{metrics['run_id']}-agirlik"
    sessions = {row["dmbgn_esleme"]["kaynak_oturum_id"] for row in batch["satirlar"]}
    table = namespace["score_table"]
    selected = table.loc[table["session_id"].isin(sessions)].copy()
    # Replay the archived snapshot and keep its original as-of time.
    selected["skor_zamani"] = metrics["scored_at"]
    selected["skor"] = selected["skor"].round(6)
    keys = ("session_id", "user_id", "promotion_id")
    scores = {tuple(row[key] for key in keys): row for row in selected.astype(str).to_dict("records")}

    source = source_data(root / "kdd_data.pkl.zip", sessions)
    batch, _ = build_batch(batch, metrics, scores, source)
    validate_schema(batch, schema)
    write_output(output, lambda file: file.write(json.dumps(batch, ensure_ascii=False, indent=2) + "\n"))
    print(f"Ağırlıklardan üretilen {len(batch['satirlar'])} aday skoru: {output}")


def main():
    project = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=project / "artifacts" / "dmbgn")
    parser.add_argument("--run", required=True)
    parser.add_argument("--export-batch", type=Path, metavar="JSON")
    args = parser.parse_args()
    root = args.root.resolve()
    dependencies = root / "python-deps"
    if dependencies.is_dir():
        sys.path.insert(0, str(dependencies))
    os.environ["VTYS_SCORE_DIR"] = str(root)
    os.environ["VTYS_DMBGN_REPLAY_RUN"] = args.run
    os.environ.pop("VTYS_DMBGN_SMOKE", None)

    notebook = project / "notebooks" / "kupon_kullanim_skoru.ipynb"
    namespace = {"__name__": "__main__"}
    for cell in json.loads(notebook.read_text(encoding="utf-8"))["cells"]:
        if cell["cell_type"] == "code":
            code = compile("".join(cell["source"]), f"{notebook}#{cell['id']}", "exec")
            exec(code, namespace)
    if args.export_batch:
        export_batch(project, root, namespace, args.export_batch)


if __name__ == "__main__":
    main()
