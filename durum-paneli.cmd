@echo off
setlocal
pushd "%~dp0" || exit /b 1
uv --no-cache run --offline --python 3.14 python -B scripts/durum_paneli.py
if errorlevel 1 (
  echo Panel yenilenemedi.
  pause
  exit /b 1
)
start "" "%CD%\durum.html"
popd
