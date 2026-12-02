@echo off
REM Creates the local git repo and a PRIVATE GitHub repo zomer-g/topo-il, then pushes.
cd /d "%~dp0"
git init -b main
git add -A
git commit -m "topo-il: viewer, server and DEM pipeline"
where gh >nul 2>nul
if %errorlevel%==0 (
  gh repo create zomer-g/topo-il --private --source . --remote origin --push
) else (
  echo.
  echo gh CLI not found. Create an empty PRIVATE repo named topo-il at https://github.com/new
  echo then run:
  echo   git remote add origin https://github.com/zomer-g/topo-il.git
  echo   git push -u origin main
)
