@echo off
REM Добивает старую пустую папку probes, когда её перестаёт держать рабочий каталог процесса.
REM Запускается заданием планировщика "cleanup-old-probes" каждые 5 минут; когда папки не станет —
REM задание снимает себя само. Файл лежит в репозитории, видно, что именно делается.
set P=%USERPROFILE%\OneDrive\Рабочий стол\AI\probes
if not exist "%P%" (
  schtasks /delete /tn "cleanup-old-probes" /f >nul 2>&1
  exit /b 0
)
rd /s /q "%P%" >nul 2>&1
if not exist "%P%" (
  schtasks /delete /tn "cleanup-old-probes" /f >nul 2>&1
)
exit /b 0
