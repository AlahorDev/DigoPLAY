@echo off
setlocal EnableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"

echo ============================================
echo    DigoPLAY - Publicar no GitHub + Release
echo ============================================
echo.

where git >nul 2>&1
if errorlevel 1 (
    echo [ERRO] Git nao encontrado neste computador!
    echo Baixe e instale em: https://git-scm.com/download/win
    echo.
    pause
    exit /b 1
)

if not exist ".git" (
    echo Inicializando repositorio Git...
    git init
    git branch -M main
    echo.
)

git remote get-url origin >nul 2>&1
if errorlevel 1 (
    echo Nenhum repositorio remoto configurado ainda.
    set "REPO_URL="
    set /p "REPO_URL=Cole a URL do repositorio GitHub: "
    if "!REPO_URL!"=="" (
        echo [CANCELADO] Nenhuma URL informada.
        pause
        exit /b 1
    )
    git remote add origin "!REPO_URL!"
    echo Repositorio remoto configurado: !REPO_URL!
    echo.
)

echo Arquivos pendentes:
git status -s
echo.

set "COMMIT_MSG="
set /p "COMMIT_MSG=Digite a mensagem do commit ou aperte Enter: "
if "!COMMIT_MSG!"=="" set "COMMIT_MSG=Atualizacao DigoPLAY"

git add .
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "!COMMIT_MSG!"
) else (
    echo Nenhuma alteracao nova para commitar. Enviando commits existentes...
)

echo.
echo Enviando codigo para o GitHub...
git push -u origin main

if errorlevel 1 (
    echo.
    echo Sincronizando commit inicial do GitHub...
    git pull origin main --allow-unrelated-histories -X ours --no-edit
    git push -u origin main
)

if errorlevel 1 (
    echo.
    echo [AVISO] O push falhou. Verifique o login do GitHub na janela acima.
    echo.
    pause
    exit /b 1
)

echo.
echo [OK] Codigo enviado para o GitHub com sucesso!
echo.

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "APP_VER=%%v"
set "MAKE_RELEASE="
set /p "MAKE_RELEASE=Gerar Release automatica com instalador .exe agora? S ou N: "

if /i "!MAKE_RELEASE!"=="S" (
    set "TAG_NAME="
    set /p "TAG_NAME=Tag da versao ou Enter para v!APP_VER!: "
    if "!TAG_NAME!"=="" set "TAG_NAME=v!APP_VER!"

    echo.
    echo Enviando tag !TAG_NAME!...
    git tag -f "!TAG_NAME!"
    git push -f origin "!TAG_NAME!"

    if errorlevel 1 (
        echo [AVISO] Nao foi possivel enviar a tag !TAG_NAME!.
    ) else (
        echo.
        echo [SUCESSO] Tag !TAG_NAME! enviada!
        echo O GitHub Actions vai gerar o instalador .exe automaticamente na aba Actions/Releases.
    )
)

echo.
pause
