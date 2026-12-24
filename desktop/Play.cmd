@echo off
setlocal
cd /d "%~dp0"
set "game=%~dp0build"
if not exist "%game%\Irontide.exe" goto missing
if not exist "%game%\Irontide.pck" goto missing
set "renderer="
if /i "%~1"=="--compatibility" (
  set "renderer=--rendering-method gl_compatibility --rendering-driver opengl3"
  shift
)
if /i "%~1"=="--check" goto check
if /i "%~1"=="--capture" goto capture
start "" /D "%game%" "%game%\Irontide.exe" %renderer%
exit /b
:check
if not exist "captures" mkdir "captures"
start "" /wait /D "%game%" "%game%\Irontide.exe" %renderer% --headless --audio-driver Dummy --fixed-fps 60 --quit-after 30000 --log-file "%~dp0captures\Launch.log" -- --smoke
goto result
:capture
if not exist "captures" mkdir "captures"
start "" /wait /D "%game%" "%game%\Irontide.exe" %renderer% --no-focus --audio-driver Dummy --resolution 1440x810 --fixed-fps 60 --quit-after 480 --log-file "%~dp0captures\Launch.log" -- --capture
:result
if errorlevel 1 exit /b 1
findstr /C:"IRONTIDE CHECK PASSED" "captures\Launch.log"
exit /b %errorlevel%
:missing
echo Build Irontide with desktop\Build.ps1 first. See desktop\README.md.
pause
exit /b 1
