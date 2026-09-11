@echo off
setlocal enabledelayedexpansion
rem Vuelve el CODIGO del programa al estado de una version anterior.
rem La version actual queda respaldada (con una etiqueta), no se pierde:
rem siempre se puede volver adelante otra vez.
rem
rem OJO: esto NO toca la base de datos (carpeta datos\). Tus colaboradores,
rem proyectos, ausencias, etc. quedan exactamente como estan.
call "%~dp0_entorno.bat"
where git >nul 2>&1
if errorlevel 1 (
  echo No se encuentra Git instalado. No se puede volver a una version anterior.
  pause
  exit /b 1
)
cd /d "%~dp0"

rem Si hay cambios sin guardar como version, no seguimos: se perderian.
git diff --quiet --exit-code
set SIN_GUARDAR_1=%errorlevel%
git diff --cached --quiet --exit-code
set SIN_GUARDAR_2=%errorlevel%
if not "%SIN_GUARDAR_1%%SIN_GUARDAR_2%"=="00" (
  echo.
  echo ===============================================================
  echo  Hay cambios en el codigo que todavia no se guardaron como
  echo  version. Si segui ahora, esos cambios se PIERDEN.
  echo.
  echo  Pedile a Claude que guarde el trabajo actual como una version
  echo  nueva antes de volver atras.
  echo ===============================================================
  echo.
  pause
  exit /b 1
)

echo.
echo ===============================================================
echo  HISTORIAL DE VERSIONES
echo  (la mas reciente aparece primero)
echo ===============================================================
echo.
git log --date=format:"%%d/%%m/%%Y %%H:%%M" --pretty=format:"%%h  -  %%ad  -  %%s" 2>nul
echo.
echo.
echo ===============================================================
echo  Copia el codigo de 7 caracteres de la version a la que queres
echo  volver (la columna de la izquierda de arriba), y pegalo aca.
echo  Dejar vacio y Enter para cancelar.
echo ===============================================================
set "DESTINO="
set /p DESTINO="Codigo de la version: "
if "%DESTINO%"=="" (
  echo Cancelado.
  pause
  exit /b 0
)

git cat-file -e %DESTINO%^{commit} 2>nul
if errorlevel 1 (
  echo.
  echo "%DESTINO%" no es un codigo de version valido. Nada se modifico.
  pause
  exit /b 1
)

for /f "delims=" %%h in ('git rev-parse --short HEAD') do set ACTUAL=%%h
for /f "delims=" %%s in ('git log -1 --pretty=format:"%%s" %DESTINO%') do set DESCRIPCION_DESTINO=%%s

echo.
echo ===============================================================
echo  Vas a volver el CODIGO del programa a:
echo    %DESTINO%  -  !DESCRIPCION_DESTINO!
echo.
echo  La version actual ^(%ACTUAL%^) queda guardada con una etiqueta,
echo  no se pierde. Se puede volver adelante despues si hace falta.
echo.
echo  La base de datos ^(carpeta datos\^) NO se toca.
echo ===============================================================
set "RESP="
set /p RESP="Escribi SI y Enter para confirmar (cualquier otra cosa cancela): "
if /i not "%RESP%"=="SI" (
  echo Cancelado. Nada se modifico.
  pause
  exit /b 0
)

for /f "delims=" %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set MARCA=%%t
set ETIQUETA=respaldo-%MARCA%
git tag "%ETIQUETA%" >nul
if errorlevel 1 (
  echo No se pudo crear el respaldo de la version actual. No se modifico nada.
  pause
  exit /b 1
)

git reset --hard %DESTINO% >nul
if errorlevel 1 (
  echo.
  echo Algo fallo al volver a la version anterior. La version actual
  echo sigue disponible con la etiqueta "%ETIQUETA%".
  pause
  exit /b 1
)

echo.
echo ===============================================================
echo  LISTO. El codigo volvio a la version %DESTINO%.
echo.
echo  La version en la que estabas antes quedo guardada como:
echo    %ETIQUETA%
echo  Para volver a ella mas adelante, pedile a Claude o corre:
echo    git reset --hard %ETIQUETA%
echo.
echo  Recorda instalar las dependencias si esta version es muy vieja:
echo    npm install
echo ===============================================================
echo.
pause
