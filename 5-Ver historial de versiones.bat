@echo off
rem Muestra el historial de versiones del programa: cada cambio queda numerado,
rem con su fecha y una descripcion de que cambio. No modifica nada.
call "%~dp0_entorno.bat"
where git >nul 2>&1
if errorlevel 1 (
  echo No se encuentra Git instalado. No se puede mostrar el historial.
  pause
  exit /b 1
)

cd /d "%~dp0"
echo.
echo ===============================================================
echo  HISTORIAL DE VERSIONES
echo  (la mas reciente aparece primero)
echo ===============================================================
echo.
git log --date=format:"%%d/%%m/%%Y %%H:%%M" --pretty=format:"Version del %%ad  (codigo %%h)%%n  %%s%%n" 2>nul
if errorlevel 1 (
  echo Todavia no hay ninguna version guardada.
)
echo.
echo ===============================================================
echo Para ver el detalle completo de una version, corre en una consola:
echo    git show ^<codigo^>
echo Para volver a una version anterior, usa "6-Volver a una version anterior.bat"
echo ===============================================================
echo.
pause
