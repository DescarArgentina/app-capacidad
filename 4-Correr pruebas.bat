@echo off
rem Corre las pruebas automatizadas del motor de calculo, incluida la prueba
rem de consistencia obligatoria de la seccion 24.3 del documento.
call "%~dp0_entorno.bat" || (pause & exit /b 1)
echo.
call npm test
echo.
pause
