@echo off
title O Brands Manager
cd /d "%~dp0"
echo Starting O Brands Manager...
echo Keep this window open while you use the app. Close it to stop.
set LOCAL_NO_LOGIN=1
start "" http://127.0.0.1:3000
node src\server.js
pause
