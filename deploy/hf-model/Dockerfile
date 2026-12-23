# Hugging Face Spaces (Docker) için DMBGN model servisi.
# deploy/hf_model_paketle.sh bu dosyayı model_worker/ ve model ağırlıklarıyla birlikte paketler.
FROM python:3.13-slim
WORKDIR /work
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 VTYS_DMBGN_ROOT=/model-data VTYS_MODEL_PORT=7860
RUN python -m pip install --no-cache-dir torch==2.11.0 --index-url https://download.pytorch.org/whl/cpu
RUN python -m pip install --no-cache-dir pandas==2.3.3 numpy==2.2.6 scikit-learn==1.7.2 torch-geometric==2.8.0 tqdm xxhash h5py
RUN python -m pip install --no-cache-dir --no-deps deepctr-torch==0.3.0
RUN python -m pip install --no-cache-dir "fastapi>=0.115,<1" "uvicorn>=0.30,<1" "pydantic>=2.7,<3"
COPY model_worker model_worker
COPY model-data /model-data
USER 1000
EXPOSE 7860
CMD ["python", "-m", "model_worker"]
