@echo off
rem Muestra el informe de capacidad calculado por el motor unico.
call "%~dp0_entorno.bat" || (pause & exit /b 1)
echo.
call npm run informe
echo.
echo ---------------------------------------------------------------
echo La salida es larga. Para guardarla en un archivo, abri una
echo consola en esta carpeta y corre:
echo    npm run informe ^> informe.txt
echo ---------------------------------------------------------------
pause
