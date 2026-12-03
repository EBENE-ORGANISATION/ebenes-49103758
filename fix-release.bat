@echo off
:: ============================================================
:: fix-release.bat — Répare une release GitHub sans latest.yml
:: Lance ce script UNE FOIS pour corriger la release actuelle.
:: ============================================================
setlocal enabledelayedexpansion
cd /d C:\Users\Lenovo\Desktop\ebenes

:: Lire la version actuelle depuis package.json
for /f "tokens=*" %%i in ('powershell -Command "(Get-Content package.json -Raw | ConvertFrom-Json).version"') do set VERSION=%%i
echo Version actuelle : v%VERSION%
echo.

set "EXE=dist-electron\Ebene-Suite-Setup-%VERSION%.exe"
powershell -NoProfile -Command ^
    "$name = 'Ebene-Suite-Setup-' + $env:VERSION + '.exe';" ^
    "$exe = 'dist-electron\' + $name;" ^
    "$manifest = 'dist-electron\latest.yml';" ^
    "foreach ($file in @($exe, ($exe + '.blockmap'), $manifest)) {" ^
    "if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { Write-Host ('Fichier introuvable : ' + $file); exit 1 };" ^
    "};" ^
    "$raw = Get-Content -LiteralPath $manifest -Raw;" ^
    "if ($raw -cnotmatch ('(?m)^version: ' + [regex]::Escape($env:VERSION) + '[ \t]*\r?$')) {" ^
    "Write-Host ('Version attendue dans latest.yml : ' + $env:VERSION); exit 1;" ^
    "};" ^
    "$expected = [regex]::Escape($name) + '[ \t]*\r?$';" ^
    "if ($raw -cnotmatch ('(?m)^files:[ \t]*\r?\n[ \t]+- url: ' + $expected)) {" ^
    "Write-Host ('files[0].url attendu dans latest.yml : ' + $name); exit 1;" ^
    "};" ^
    "if ($raw -cnotmatch ('(?m)^path: ' + $expected)) {" ^
    "Write-Host ('path attendu dans latest.yml : ' + $name); exit 1;" ^
    "};" ^
    "$hex = (Get-FileHash -LiteralPath $exe -Algorithm SHA512).Hash;" ^
    "$bytes = [byte[]]([regex]::Matches($hex, '..') | ForEach-Object { [Convert]::ToByte($_.Value, 16) });" ^
    "$sha = [Convert]::ToBase64String($bytes);" ^
    "if ($raw -cnotmatch ('(?m)^sha512: ' + [regex]::Escape($sha) + '[ \t]*\r?$')) {" ^
    "Write-Host ('sha512 dans latest.yml ne correspond pas a ' + $name); exit 1;" ^
    "};"
if errorlevel 1 (
    pause
    exit /b 1
)

echo Upload de %EXE%, de son blockmap et de latest.yml dans la release v%VERSION%...
gh release upload v%VERSION% ^
    "%EXE%" ^
    "%EXE%.blockmap" ^
    "dist-electron\latest.yml" ^
    --repo EBENE-ORGANISATION/ebenes-49103758 ^
    --clobber

if %errorlevel% equ 0 (
    echo.
    echo OK - latest.yml, exe et blockmap uploades dans la release v%VERSION%
    echo Les utilisateurs recevront la notification dans ~1 minute.
) else (
    echo.
    echo ERREUR lors de l'upload. Verifiez :
    echo   gh auth status
    echo   Connexion internet
)

echo.
pause
