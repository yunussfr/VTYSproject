"""PostgreSQL 3B müşteri uzayı yardımcı tablolarını sentetik verilerle doldurur."""
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from autokdd.uzay import main

if __name__ == "__main__":
    main()
