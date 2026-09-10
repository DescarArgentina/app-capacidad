@echo off
rem Levanta la aplicacion y abre el navegador.
rem Mientras esta ventana siga abierta, la aplicacion funciona.
rem Para cerrarla, cerra esta ventana.
call "%~dp0_entorno.bat" || (pause & exit /b 1)

echo.
echo ===============================================================
echo  Iniciando la aplicacion de Capacidad y Cotizaciones.
echo.
echo  El navegador se abre solo en unos segundos.
echo  Si no se abre, entra a:  http://localhost:5173
echo.
echo  NO CIERRES ESTA VENTANA mientras uses la aplicacion.
echo ===============================================================
echo.

rem Abre el navegador una vez que el servidor tuvo tiempo de arrancar.
start "" /min cmd /c "timeout /t 8 /nobreak >nul && explorer http://localhost:5173"

call npm run dev

echo.
echo La aplicacion se detuvo.
pause
