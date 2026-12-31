@echo off
cd /d "%~dp0"
where py.exe >nul 2>&1
if errorlevel 1 goto python
for %%v in (3.12 3.11 3.13) do (
  py -%%v -V >nul 2>&1
  if not errorlevel 1 (
    py -%%v setup.py
    goto finish
  )
)
:python
python setup.py
:finish
if errorlevel 1 (
  echo Setup failed. Check the requirements in README.md and try again.
  pause
  exit /b 1
)
echo Open ReelForge.exe to start.
pause
