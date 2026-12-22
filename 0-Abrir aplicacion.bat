@echo off
rem Levanta la aplicacion y abre el navegador.
rem Mientras esta ventana siga abierta, la aplicacion funciona.
rem Para cerrarla, cerra esta ventana.
call "%~dp0_entorno.bat" || (pause & exit /b 1)

echo.
echo ===============================================================
echo  Iniciando la aplicacion de Capacidad y Cotizaciones.
echo.
echo  El navegador se abre solo cuando la aplicacion esta lista
echo  (la primera vez del dia puede tardar un minuto o mas).
echo  Si no se abre, entra a:  http://localhost:5173
echo.
echo  NO CIERRES ESTA VENTANA mientras uses la aplicacion.
echo ===============================================================
echo.

rem Abre el navegador recien cuando el servidor de datos (3001) y la pantalla (5173) responden. Antes esperaba 8
rem segundos fijos y, como arrancar desde el disco de red tarda mas, el navegador se abria antes de tiempo.
rem Si en 5 minutos no responden, lo abre igual para que se vea el error.
start "" /min powershell -NoProfile -Command "$t=0; while($t -lt 300){ try { Invoke-WebRequest -UseBasicParsing http://localhost:3001/api/salud -TimeoutSec 2 | Out-Null; Invoke-WebRequest -UseBasicParsing http://localhost:5173/ -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Seconds 2; $t+=2 } }; Start-Process 'http://localhost:5173'"

call npm run dev

echo.
echo La aplicacion se detuvo.
pause
