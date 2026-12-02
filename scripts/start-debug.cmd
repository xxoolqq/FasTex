@echo off
rem Debug launch of the built app (dist\FasTex.exe) from the repository root.
rem It opens the WebView2 DevTools port and disables the Chromium sandbox for
rem that window only: the CodeBuddy command sandbox injects tsbx.dll into every
rem process it starts, which makes the Chromium sandbox fail and the page stay
rem white. Use it for testing, never as the way end users start FasTex.
set WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9334 --no-sandbox
start "" "%~dp0..\dist\FasTex.exe"
