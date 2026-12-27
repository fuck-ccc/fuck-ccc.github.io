@echo off
rem Blog publish tool. Usage: publish [article.md ^| directory] [options]
rem Run "publish --help" for details.
node "%~dp0tools\publish.mjs" %*
