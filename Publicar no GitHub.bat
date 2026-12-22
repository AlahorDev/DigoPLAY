@echo off
setlocal
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo    DigoPLAY - Publicar no GitHub + Release
echo ============================================
echo.

where git >nul 2>&1 || (echo [ERRO] Git nao encontrado. Instale em https://git-scm.com/download/win & goto :fim)
where node >nul 2>&1 || (echo [ERRO] Node.js nao encontrado. Instale em https://nodejs.org & goto :fim)

if not exist ".git" (
    git init
    git branch -M main
)

git remote get-url origin >nul 2>&1
if errorlevel 1 git remote add origin https://github.com/AlahorDev/DigoPLAY.git

rem ---------- 1. Commit das alteracoes ----------
echo Arquivos alterados:
git status -s
echo.
set "COMMIT_MSG="
set /p "COMMIT_MSG=Mensagem do commit (Enter = Atualizacao DigoPLAY): "
if "%COMMIT_MSG%"=="" set "COMMIT_MSG=Atualizacao DigoPLAY"

git add -A
git diff --cached --quiet
if errorlevel 1 git commit -m "%COMMIT_MSG%"

rem ---------- 2. Nova versao (opcional) ----------
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "APP_VER=%%v"
echo.
echo Versao atual: v%APP_VER%
set "MAKE_RELEASE="
set /p "MAKE_RELEASE=Lancar nova versao com instalador .exe? (S/N, Enter = S): "
if "%MAKE_RELEASE%"=="" set "MAKE_RELEASE=S"
if /i not "%MAKE_RELEASE%"=="S" goto :enviar

rem Versao atual ainda nao lancada: Enter lanca ela mesma; senao sobe automatico
set "DEFAULT_VER=patch"
git rev-parse -q --verify "refs/tags/v%APP_VER%" >nul 2>&1 || set "DEFAULT_VER=%APP_VER%"
set "NEW_VER="
set /p "NEW_VER=Nova versao (ex: 2.0.1) ou Enter para automatico [%DEFAULT_VER%]: "
if "%NEW_VER%"=="" set "NEW_VER=%DEFAULT_VER%"

call npm version %NEW_VER% --no-git-tag-version --allow-same-version >nul
if errorlevel 1 (echo [ERRO] Versao invalida: %NEW_VER% & goto :fim)
for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "APP_VER=%%v"

rem Notas da versao: aparecem na Release do GitHub e no aviso de atualizacao do app
if not exist "NOTAS.md" echo Melhorias e correcoes.> "NOTAS.md"
echo.
echo Abrindo NOTAS.md: revise as notas desta versao, salve e feche o Bloco de Notas.
start /wait notepad "NOTAS.md"

git add package.json package-lock.json NOTAS.md
git commit -m "Versao v%APP_VER%"
git tag "v%APP_VER%"
if errorlevel 1 (echo [ERRO] A tag v%APP_VER% ja existe. Escolha outra versao. & goto :fim)
set "TAG_NAME=v%APP_VER%"

rem ---------- 3. Enviar ----------
:enviar
echo.
echo Enviando para o GitHub...
git pull --no-rebase --no-edit origin main
git push -u origin main
if errorlevel 1 (echo [ERRO] Falha ao enviar. Verifique o login do GitHub. & goto :fim)

if not defined TAG_NAME goto :ok
git push origin "%TAG_NAME%"
if errorlevel 1 (echo [ERRO] Falha ao enviar a tag %TAG_NAME%. & goto :fim)
echo.
echo [OK] Versao %TAG_NAME% enviada. O GitHub Actions vai gerar o instalador
echo      em alguns minutos: https://github.com/AlahorDev/DigoPLAY/releases
echo      Quem ja tem o app instalado recebe a atualizacao automaticamente.

:ok
echo.
echo [OK] Codigo enviado para o GitHub.

:fim
echo.
pause
