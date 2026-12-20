FROM python:3.13-slim
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY panel/requirements.txt panel/requirements.txt
RUN python -m pip install --no-cache-dir --default-timeout=60 --retries=10 -r panel/requirements.txt
COPY panel panel
COPY autokdd autokdd
COPY vitrin vitrin
COPY contracts contracts
COPY examples examples
COPY sql sql
USER 65534:65534
CMD ["python", "-m", "panel"]
