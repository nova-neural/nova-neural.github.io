@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title MAVYREN AI

echo.
echo  =========================================
echo            MAVYREN AI  -  ЗАПУСК
echo  =========================================
echo.

if not exist package.json (
  echo ОШИБКА: Не найден package.json.
  echo Распакуй архив в папку проекта MAVYREN AI.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Устанавливаю зависимости. Это нужно только при первом запуске...
  call npm install
  if errorlevel 1 (
    echo Не удалось установить зависимости.
    pause
    exit /b 1
  )
)

if not exist node_modules\electron\dist\electron.exe goto repair_electron
goto launch_mavyren

:repair_electron
echo Восстанавливаю исполняемый файл Electron...
if not exist node_modules\electron\dist mkdir node_modules\electron\dist
set "ZIP="
if exist "%LOCALAPPDATA%\electron\Cache" for /r "%LOCALAPPDATA%\electron\Cache" %%F in (electron-v35.7.5-win32-x64.zip) do set "ZIP=%%F"
if defined ZIP goto unpack_electron

echo Локальный архив Electron не найден. Запрашиваю его у официального установщика...
set force_no_cache=true
node node_modules\electron\install.js
set force_no_cache=
set "ZIP="
if exist "%LOCALAPPDATA%\electron\Cache" for /r "%LOCALAPPDATA%\electron\Cache" %%F in (electron-v35.7.5-win32-x64.zip) do set "ZIP=%%F"
if not defined ZIP goto electron_failed

:unpack_electron
echo Распаковываю Electron из локального архива...
tar -xf "%ZIP%" -C "node_modules\electron\dist"
if errorlevel 1 goto electron_failed
node -e "require('fs').writeFileSync('node_modules/electron/path.txt','electron.exe')"
if not exist node_modules\electron\dist\electron.exe goto electron_failed

echo Electron восстановлен.
goto launch_mavyren

:electron_failed
echo.
echo Не удалось восстановить Electron автоматически.
echo Проверь подключение к интернету и наличие архива Electron в кэше npm/Electron.
pause
exit /b 1

:launch_mavyren
echo Запускаю MAVYREN AI...
call npm start
if errorlevel 1 (
  echo.
  echo Приложение завершилось с ошибкой. Скопируй текст выше и отправь его в чат.
  pause
)
