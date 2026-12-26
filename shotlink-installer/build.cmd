@echo off
cd /d "%~dp0"
set P=..\shotlink
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /codepage:65001 /out:Shotlink-Setup.exe /win32icon:shotlink.ico /win32manifest:app.manifest /res:shotlink.png,shotlink.png /r:System.Web.Extensions.dll /res:%P%\plugin.json,plugin.json /res:%P%\backend\main.lua,main.lua /res:%P%\.millennium\Dist\index.js,index.js Setup.cs
