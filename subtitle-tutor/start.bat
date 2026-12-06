@echo off
rem ASCII only: cmd misparses UTF-8 text in .bat files. Messages and checks live in start.ps1.
title Subtitle Tutor server
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
