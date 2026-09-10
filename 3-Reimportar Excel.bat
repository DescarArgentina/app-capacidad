@echo off
rem Vuelve a leer el Excel de origen y reemplaza los datos de la base.
rem Primero muestra que se va a hacer, y recien despues pregunta.
call "%~dp0_entorno.bat" || (pause & exit /b 1)

echo.
echo Analizando el Excel. Todavia no se escribe nada.
echo.
call npm run importar
if errorlevel 2 goto :conErrores

echo.
echo ===============================================================
echo Esto REEMPLAZA todos los datos de la base con los del Excel.
echo El archivo Excel no se toca.
echo ===============================================================
set "RESP="
set /p RESP="Escribi SI y Enter para aplicar (cualquier otra cosa cancela): "
if /i not "%RESP%"=="SI" goto :cancelado

echo.
call npm run importar -- --confirmar
echo.
echo Listo. Corre "2-Verificar datos contra Excel.bat" para confirmar
echo que quedo sin diferencias.
goto :fin

:conErrores
echo.
echo El analisis encontro errores. No se escribio nada.
echo Corregi el Excel y volve a correr este archivo.
goto :fin

:cancelado
echo.
echo Cancelado. No se escribio nada.

:fin
echo.
pause
