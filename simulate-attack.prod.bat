@echo off
rem ===========================================================================
rem  SAVORA - Ethical Attack Simulator  (PRODUCTION launcher)
rem
rem  Runs the SAME bounded, ethical self-test as simulate-attack.bat, but against
rem  your DEPLOYED Vercel site instead of a local dev server.
rem
rem    simulate-attack.prod.bat                       visual browser demo, then API attacks
rem    simulate-attack.prod.bat visual                browser demo only
rem    simulate-attack.prod.bat api                   API attacks only (no browser needed)
rem    simulate-attack.prod.bat all                   same as no argument
rem    simulate-attack.prod.bat api https://my-preview.vercel.app   test another URL YOU own
rem    simulate-attack.prod.bat api --only=injection --verbose      extra options pass through
rem
rem  Default target : https://savora-new.vercel.app
rem  Override it with a 2nd argument URL, or the ATTACK_SIM_TARGET environment variable.
rem
rem  Safe by design (enforced by the simulator itself, not just this launcher):
rem    - only the target host is ever contacted (ATTACK_SIM_ALLOWED_HOSTS); a remote
rem      target additionally requires an explicit "I own this" confirmation.
rem    - only throw-away  something-xxxxxxxx@savora.test  accounts are created, then
rem      deleted again through the app's own DELETE /api/auth/me endpoint.
rem    - at most 500 requests, one at a time, with pacing - it cannot flood the site.
rem    - real users, the seeded demo user and the admin are never attacked or modified.
rem
rem  Switches: ATTACK_SIM_TARGET (full URL), ATTACK_SIM_ALLOWED_HOSTS (host allow-list),
rem            SAVORA_SIM_NOPAUSE=1 (skip the confirm prompt), SAVORA_SIM_DRYRUN=1 (print only).
rem  This file is pure ASCII with CRLF line endings on purpose.
rem ===========================================================================
setlocal EnableExtensions
title SAVORA - Ethical Attack Simulator (PRODUCTION)

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
cd /d "%ROOT%"
if errorlevel 1 goto :bad_dir

set "DRY=%SAVORA_SIM_DRYRUN%"

rem --- arguments: [visual|api|all] [url] [options] (the raw %* text is kept for the options) ---
set "MODE=all"
set "EXTRA=%*"
set "URLARG="
set "TOK=%~1"
if /i "%TOK%"=="visual" goto :got_mode
if /i "%TOK%"=="api" goto :got_mode
if /i "%TOK%"=="all" goto :got_mode
goto :check_url
:got_mode
set "MODE=%TOK%"
call set "EXTRA=%%EXTRA:*%TOK%=%%"
shift
set "TOK=%~1"
:check_url
echo.%TOK%| findstr /i /b "http" >nul
if errorlevel 1 goto :no_url
set "URLARG=%TOK%"
call set "EXTRA=%%EXTRA:*%TOK%=%%"
:no_url
if not "%EXTRA%"=="" set "EXTRA= %EXTRA%"

rem --- resolve the target URL (argument > environment > built-in default) --------------
set "TARGET=%ATTACK_SIM_TARGET%"
if defined URLARG set "TARGET=%URLARG%"
if "%TARGET%"=="" set "TARGET=https://savora-new.vercel.app"
rem drop a single trailing slash for tidy display (the simulator uses the origin only)
if "%TARGET:~-1%"=="/" set "TARGET=%TARGET:~0,-1%"

echo.
echo   ====================================================================
echo     S A V O R A   -   A T T A C K   S I M U L A T O R   ^(PROD^)
echo   ====================================================================
echo     Mode   : %MODE%
echo     Target : %TARGET%   ^(LIVE DEPLOYMENT^)
echo     Folder : %ROOT%
echo.
echo     This is a controlled, bounded test of a system YOU OWN. It creates
echo     throw-away *@savora.test accounts, sends at most 500 paced requests,
echo     then deletes the test accounts. It does not flood the site and never
echo     touches real users.
echo   --------------------------------------------------------------------
echo.

rem --- 1. Node.js and dependencies --------------------------------------------
where node >nul 2>nul
if errorlevel 1 goto :no_node
node -e "process.exit(parseInt(process.versions.node,10)>=18?0:1)"
if errorlevel 1 goto :old_node
for /f "delims=" %%V in ('node -v') do set "NODEV=%%V"
echo   [1/4] Node.js %NODEV% found.

if exist "node_modules\.bin\tsx.cmd" goto :deps_ok
echo         node_modules is missing - running "npm install" (one time, may take a few minutes)...
if defined DRY goto :deps_ok
call npm install
if errorlevel 1 goto :npm_failed
:deps_ok
echo   [2/4] Dependencies are installed.

rem --- 2. Playwright browser (visual mode only) ----------------------------------
if /i "%MODE%"=="api" goto :pw_skip
echo   [3/4] Making sure the Playwright Chromium browser is installed...
if defined DRY goto :pw_done
call npx playwright install chromium
if errorlevel 1 echo         WARNING: could not install Chromium. Visual mode will try Google Chrome / Edge instead.
:pw_done
goto :pw_end
:pw_skip
echo   [3/4] API mode needs no browser - skipping the Chromium check.
:pw_end

rem --- 3. Authorise the remote target --------------------------------------------
rem The simulator refuses any non-loopback host unless it is on the allow-list AND
rem ownership is confirmed. Derive the host from TARGET and set both, so this
rem launcher IS the "yes, I own this deployment" confirmation.
set "ALLOWEDHOST="
for /f "delims=" %%H in ('node -e "try{process.stdout.write(new URL(process.argv[1]).hostname)}catch(e){}" "%TARGET%"') do set "ALLOWEDHOST=%%H"
if not defined ALLOWEDHOST goto :bad_url
if not defined ATTACK_SIM_ALLOWED_HOSTS set "ATTACK_SIM_ALLOWED_HOSTS=%ALLOWEDHOST%"
set "ATTACK_SIM_CONFIRM_REMOTE=YES-I-OWN-THIS"
echo   [4/4] Target host authorised: %ALLOWEDHOST%
echo.

rem --- 4. Final human confirmation (skip with SAVORA_SIM_NOPAUSE=1) ---------------
if defined DRY goto :run
if defined SAVORA_SIM_NOPAUSE goto :run
echo   You are about to run a LIVE security self-test against the site above.
echo   Only continue if this deployment is yours. Press Ctrl+C now to cancel.
where choice >nul 2>nul
if errorlevel 1 goto :confirm_pause
choice /c YN /n /m "   Start the production self-test now? [Y/N] "
if errorlevel 2 goto :cancelled
goto :run
:confirm_pause
echo.
pause

rem --- 5. Run the simulator ---------------------------------------------------------------
:run
echo.
echo   Running the attack simulator against %TARGET% (mode: %MODE%)...
echo   (A 5-second abort countdown and a full disclaimer are shown before the first request.)
echo.
if defined DRY goto :dry_run
call npm run attack:sim -- --mode=%MODE% --target=%TARGET%%EXTRA%
set "RC=%ERRORLEVEL%"
goto :finished

:dry_run
echo   [dry run] ATTACK_SIM_ALLOWED_HOSTS=%ATTACK_SIM_ALLOWED_HOSTS%
echo   [dry run] ATTACK_SIM_CONFIRM_REMOTE=%ATTACK_SIM_CONFIRM_REMOTE%
echo   [dry run] would run: npm run attack:sim -- --mode=%MODE% --target=%TARGET%%EXTRA%
set "RC=0"

:finished
echo.
echo   --------------------------------------------------------------------
if exist "security\reports\latest.html" echo   Latest report : %ROOT%\security\reports\latest.html
if exist "security\reports\latest.json" echo   JSON version  : %ROOT%\security\reports\latest.json
echo   Reports folder: %ROOT%\security\reports
echo.
if "%RC%"=="0" echo   RESULT: no attack succeeded - the defences held. If Vercel's firewall refused any requests, those attacks are INCONCLUSIVE in the report.
if "%RC%"=="1" echo   RESULT: at least one attack was VULNERABLE - open the report for details.
if not "%RC%"=="0" if not "%RC%"=="1" echo   RESULT: the simulator could not finish ^(exit code %RC%^) - see the messages above.
goto :end

:bad_dir
echo   ERROR: cannot change to the project folder "%ROOT%".
set "RC=3"
goto :end

:bad_url
echo   ERROR: "%TARGET%" is not a valid URL. Pass a full https URL, e.g.
echo          simulate-attack.prod.bat api https://savora-new.vercel.app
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

:cancelled
echo.
echo   Cancelled - nothing was sent.
set "RC=0"
goto :end

:end
echo.
if defined SAVORA_SIM_NOPAUSE goto :quit
echo %cmdcmdline% | find /i "/c" >nul
if errorlevel 1 goto :quit
pause
:quit
endlocal & exit /b %RC%
