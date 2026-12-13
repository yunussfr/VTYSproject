"""Verify a local full run with the original notebook and archived weights."""

import argparse
import json
import os
import sys
from pathlib import Path


def main():
    project = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--root", type=Path, default=project / "artifacts" / "dmbgn")
    parser.add_argument("--run", required=True)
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


if __name__ == "__main__":
    main()
