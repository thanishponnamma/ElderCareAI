@echo off
title ElderCareAI Server
cd /d "%~dp0"
call venv\Scripts\activate
start "" cmd /c "timeout /t 4 /nobreak >nul & start msedge http://127.0.0.1:5000"
python app.py
pause