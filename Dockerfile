FROM python:3.13-slim AS base
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY panel/requirements.txt panel/requirements.txt
RUN python -m pip install --no-cache-dir --default-timeout=60 --retries=10 -r panel/requirements.txt

FROM base AS web
COPY panel panel
COPY autokdd autokdd
COPY vitrin vitrin
COPY contracts contracts
COPY examples examples
COPY sql sql
USER 65534:65534
CMD ["python", "-m", "panel"]

FROM base AS uzay-egitim
RUN python -m pip install --no-cache-dir --default-timeout=60 --retries=10 "scikit-learn>=1.6,<2"
COPY --from=web /work /work
ENV OMP_NUM_THREADS=1 OPENBLAS_NUM_THREADS=1
USER 65534:65534
CMD ["python", "-m", "autokdd.uzay_egitim"]

FROM web AS runtime
