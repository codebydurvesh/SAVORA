@echo off
rem ===========================================================================
rem  SAVORA - Ethical Attack Simulator launcher
rem
rem    simulate-attack.bat            visual browser demo, then API attacks
rem    simulate-attack.bat visual     browser demo only
rem    simulate-attack.bat api        API attacks only (no browser needed)
rem    simulate-attack.bat all        same as no argument
rem    simulate-attack.bat api 3300   a bare number after the mode = port of the local app (default 3000)
rem    simulate-attack.bat api --only=injection --verbose   (extra options are passed on)
rem
rem  Safe by design: only localhost / 127.0.0.1 / ::1 (or ATTACK_SIM_ALLOWED_HOSTS),
rem  only throw-away *@savora.test accounts, hard request cap, everything cleaned up.
rem
rem  Environment switches: ATTACK_SIM_TARGET (full URL, default http://localhost:3000), SAVORA_PORT (port only),
rem  SAVORA_SIM_NOPAUSE=1 (never wait for a key), SAVORA_SIM_DRYRUN=1 (print, do not run).
rem  This file is pure ASCII with CRLF line endings on purpose.
rem ===========================================================================
setlocal EnableExtensions
title SAVORA - Ethical Attack Simulator

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
cd /d "%ROOT%"
if errorlevel 1 goto :bad_dir

set "DRY=%SAVORA_SIM_DRYRUN%"

rem --- arguments: [visual|api|all] [port] [options] (cmd splits arguments at = and , so the raw %* text is kept for the options) ---
set "MODE=all"
set "PORT=%SAVORA_PORT%"
set "EXTRA=%*"
set "TOK=%~1"
if /i "%TOK%"=="visual" goto :got_mode
if /i "%TOK%"=="api" goto :got_mode
if /i "%TOK%"=="all" goto :got_mode
goto :check_port
:got_mode
set "MODE=%TOK%"
call set "EXTRA=%%EXTRA:*%TOK%=%%"
shift
set "TOK=%~1"
:check_port
echo %TOK%| findstr /r "^[0-9][0-9]*$" >nul
if errorlevel 1 goto :no_port
set "PORT=%TOK%"
call set "EXTRA=%%EXTRA:*%TOK%=%%"
:no_port
if not "%EXTRA%"=="" set "EXTRA= %EXTRA%"

set "TARGET=%ATTACK_SIM_TARGET%"
if "%TARGET%"=="" set "TARGET=http://localhost:3000"
if defined PORT set "TARGET=http://localhost:%PORT%"
set "DEVARGS="
if defined PORT set "DEVARGS= -- -p %PORT%"

echo.
echo   ====================================================================
echo     S A V O R A   -   E T H I C A L   A T T A C K   S I M U L A T O R
echo   ====================================================================
echo     Mode   : %MODE%
echo     Target : %TARGET%
echo     Folder : %ROOT%
echo.
echo     A controlled test of YOUR OWN system with throw-away test accounts.
echo     Nothing outside localhost is ever contacted.
echo   --------------------------------------------------------------------
echo.

rem --- 1. Node.js and dependencies --------------------------------------------
where node >nul 2>nul
if errorlevel 1 goto :no_node
node -e "process.exit(parseInt(process.versions.node,10)>=18?0:1)"
if errorlevel 1 goto :old_node
for /f "delims=" %%V in ('node -v') do set "NODEV=%%V"
echo   [1/5] Node.js %NODEV% found.

if exist "node_modules\.bin\tsx.cmd" goto :deps_ok
echo         node_modules is missing - running "npm install" (one time, may take a few minutes)...
if defined DRY goto :deps_ok
call npm install
if errorlevel 1 goto :npm_failed
:deps_ok
echo   [2/5] Dependencies are installed.

rem --- 2. Playwright browser (visual mode only) ----------------------------------
if /i "%MODE%"=="api" goto :pw_skip
echo   [3/5] Making sure the Playwright Chromium browser is installed...
if defined DRY goto :pw_done
call npx playwright install chromium
if errorlevel 1 echo         WARNING: could not install Chromium. Visual mode will try Google Chrome / Edge instead.
:pw_done
goto :pw_end
:pw_skip
echo   [3/5] API mode needs no browser - skipping the Chromium check.
:pw_end

rem --- 3. Is the app running? ---------------------------------------------------------
echo   [4/5] Checking %TARGET%/api/health ...
node "security\attack-simulator\healthcheck.cjs" "%TARGET%/api/health"
if errorlevel 2 goto :remote_target
if not errorlevel 1 goto :server_up
echo         The app is not running. Starting it in a new window titled "SAVORA dev server"...
if defined DRY goto :server_up
set "STARTED=1"
start "SAVORA dev server" cmd /k "npm run dev%DEVARGS%"
echo         Waiting for the dev server to become healthy (the first compile can take a minute)...
node "security\attack-simulator\healthcheck.cjs" "%TARGET%/api/health" --wait=240
if errorlevel 1 goto :server_timeout
echo         Dev server is up. Give it a moment to warm up...
ping -n 4 127.0.0.1 >nul
:server_up
echo         App is healthy.

rem --- 4. Run the simulator ---------------------------------------------------------------
echo   [5/5] Running the attack simulator (mode: %MODE%)...
echo.
if defined DRY goto :dry_run
call npm run attack:sim -- --mode=%MODE% --target=%TARGET%%EXTRA%
set "RC=%ERRORLEVEL%"
goto :finished

:dry_run
echo   [dry run] would run: npm run attack:sim -- --mode=%MODE% --target=%TARGET%%EXTRA%
set "RC=0"

:finished
echo.
echo   --------------------------------------------------------------------
if exist "security\reports\latest.html" echo   Latest report : %ROOT%\security\reports\latest.html
if exist "security\reports\latest.json" echo   JSON version  : %ROOT%\security\reports\latest.json
echo   Reports folder: %ROOT%\security\reports
echo.
if "%RC%"=="0" echo   RESULT: no attack succeeded - the defences held and other users were not affected.
if "%RC%"=="1" echo   RESULT: at least one attack was VULNERABLE - open the report for details.
if not "%RC%"=="0" if not "%RC%"=="1" echo   RESULT: the simulator could not finish ^(exit code %RC%^) - see the messages above.
goto :end

:bad_dir
echo   ERROR: cannot change to the project folder "%ROOT%".
set "RC=3"
goto :end

:no_node
echo   ERROR: Node.js was not found. Install Node 18 or newer from https://nodejs.org and run this again.
set "RC=3"
goto :end

:old_node
echo   ERROR: Node.js 18 or newer is required.
set "RC=3"
goto :end

:npm_failed
echo   ERROR: "npm install" failed. Fix the problem shown above and run this again.
set "RC=3"
goto :end

:server_timeout
echo   ERROR: the dev server did not become healthy within 4 minutes. Look at the "SAVORA dev server" window.
set "RC=3"
goto :end

:remote_target
echo   ERROR: %TARGET% is not a local address. This launcher only starts and probes a LOCAL app.
echo          For an allow-listed remote deployment run:  npm run attack:sim -- --target=URL
set "RC=3"
goto :end

:end
echo.
if defined SAVORA_SIM_NOPAUSE goto :quit
echo %cmdcmdline% | find /i "/c" >nul
if errorlevel 1 goto :quit
pause
:quit
endlocal & exit /b %RC%
