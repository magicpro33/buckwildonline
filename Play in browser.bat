@echo off
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Setting up, this happens once and needs the internet...
  python -m venv .venv || goto fail
  ".venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check -r requirements.txt || goto fail
)
".venv\Scripts\python.exe" -m streamlit run app.py --server.address localhost
goto :eof
:fail
echo Setup failed. Check that Python 3.10 or newer is installed and that you are online.
if exist .venv rmdir /s /q .venv
pause
