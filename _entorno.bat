@echo off
rem Prepara el entorno para los demas accesos directos.
rem Se llama con "call _entorno.bat". No lo ejecutes solo.
chcp 65001 >nul
cd /d "%~dp0"

rem Agrega Node.js al PATH de esta ventana, por si la consola quedo abierta
rem desde antes de instalarlo.
if exist "C:\Program Files\nodejs\node.exe" set "PATH=C:\Program Files\nodejs;%PATH%"
if exist "%ProgramFiles(x86)%\nodejs\node.exe" set "PATH=%ProgramFiles(x86)%\nodejs;%PATH%"

where node >nul 2>&1
if errorlevel 1 (
  echo.
  echo =====================================================================
  echo  No se encuentra Node.js.
  echo.
  echo  Deberia estar en "C:\Program Files\nodejs\node.exe".
  echo  Si lo instalaste en otra carpeta, corregi la ruta en _entorno.bat
  echo =====================================================================
  echo.
  exit /b 1
)

rem Agrega Git al PATH, por si la consola quedo abierta desde antes de instalarlo.
if exist "C:\Program Files\Git\cmd\git.exe" set "PATH=C:\Program Files\Git\cmd;%PATH%"

where git >nul 2>&1
if errorlevel 1 (
  echo.
  echo =====================================================================
  echo  No se encuentra Git. Los accesos directos de versiones ^(5 y 6^)
  echo  necesitan Git instalado. El resto de la aplicacion funciona igual.
  echo =====================================================================
  echo.
)
exit /b 0
