@echo off
rem ===========================================================================
rem  SAVORA - Cross-Site Scripting (XSS) attack demo
rem
rem  Runs ONLY the six XSS attacks (AT-XSS-01 to AT-XSS-06) of the ethical attack simulator against
rem  YOUR OWN local app, by handing over to simulate-attack.bat with --only=xss.
rem
rem    simulate-xss.bat                visual browser demo, then the API attacks
rem    simulate-xss.bat visual         browser demo only (scenes V4, V10, V5, V9)
rem    simulate-xss.bat api            API attacks only (no browser needed)
rem    simulate-xss.bat all            same as no argument
rem    simulate-xss.bat visual 3300    a bare number after the mode = port of the local app (default 3000)
rem    simulate-xss.bat api --verbose  extra options are passed on to the simulator
rem
rem  Everything simulate-attack.bat does still applies: it checks Node and node_modules, starts the dev
rem  server if it is down, shows the 5 second consent countdown, creates only throw-away *@savora.test
rem  accounts, deletes them again and writes the HTML report to security\reports\latest.html.
rem
rem  Environment switches: ATTACK_SIM_TARGET, SAVORA_PORT, SAVORA_SIM_NOPAUSE=1 (never wait for a key),
rem  SAVORA_SIM_DRYRUN=1 (print what would run, run nothing).
rem  Exit code: 0 = every XSS attack was stopped, 1 = at least one was VULNERABLE, 3 = setup failed.
rem  This file is pure ASCII with CRLF line endings on purpose.
rem ===========================================================================
setlocal EnableExtensions
title SAVORA - XSS attack demo

set "ROOT=%~dp0"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
cd /d "%ROOT%"
if errorlevel 1 goto :bad_dir
if not exist "%ROOT%\simulate-attack.bat" goto :no_launcher

if "%~1"=="/?" goto :usage
if /i "%~1"=="-h" goto :usage
if /i "%~1"=="--help" goto :usage
if /i "%~1"=="help" goto :usage

echo.
echo   ====================================================================
echo     S A V O R A   -   X S S   A T T A C K   D E M O
echo   ====================================================================
echo     Six cross-site scripting attacks against YOUR OWN local app:
echo       AT-XSS-01  reflected XSS in the search URL            ^(browser scene V10^)
echo       AT-XSS-02  stored XSS through the sign-up name        ^(browser scene V4^)
echo       AT-XSS-03  stored XSS through a recipe comment
echo       AT-XSS-04  five encoded and obfuscated variants
echo       AT-XSS-05  escaping proof: markup in a comment stays inert text ^(scene V5^)
echo       AT-XSS-06  Security Center shows the attacks as inert text    ^(scene V9^)
echo.
echo     Expected: every attack is BLOCKED or shown as harmless text, and no
echo     JavaScript dialog ever opens. Details: docs\XSS-DEMO.md
echo   --------------------------------------------------------------------

rem The launcher below must not wait for a key itself: this file pauses once at the very end (double-click use).
set "WANT_PAUSE=1"
if defined SAVORA_SIM_NOPAUSE set "WANT_PAUSE="
set "SAVORA_SIM_NOPAUSE=1"

rem Every argument is passed on as typed; the launcher re-reads the raw text, so --only=xss survives cmd's splitting at "=".
call "%ROOT%\simulate-attack.bat" %* --only=xss
set "RC=%ERRORLEVEL%"

echo.
echo   --------------------------------------------------------------------
echo   XSS demo finished ^(exit code %RC%^). The HTML report lists the payload, the layer that
echo   answered and the evidence for each attack: security\reports\latest.html
goto :end

:usage
echo.
echo   SAVORA XSS attack demo
echo.
echo     simulate-xss.bat [visual^|api^|all] [port] [simulator options]
echo.
echo     visual   browser demo only ^(scenes V4, V10, V5, V9^)
echo     api      HTTP attacks only, no browser
echo     all      visual, then API ^(default^)
echo     port     a bare number, the port of the local app ^(default 3000^)
echo.
echo     Runs simulate-attack.bat with --only=xss. See docs\XSS-DEMO.md.
set "RC=0"
goto :end

:bad_dir
echo   ERROR: cannot change to the project folder "%ROOT%".
set "RC=3"
goto :end

:no_launcher
echo   ERROR: simulate-attack.bat was not found next to this file ^(%ROOT%^).
set "RC=3"
goto :end

:end
echo.
if not defined WANT_PAUSE goto :quit
echo %cmdcmdline% | find /i "/c" >nul
if errorlevel 1 goto :quit
pause
:quit
endlocal & exit /b %RC%
