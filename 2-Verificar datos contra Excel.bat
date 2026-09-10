@echo off
rem Compara campo por campo lo que hay en la base contra el Excel de origen.
rem Solo lee: no modifica ni el Excel ni la base.
call "%~dp0_entorno.bat" || (pause & exit /b 1)
echo.
call npm run verificar
echo.
pause
