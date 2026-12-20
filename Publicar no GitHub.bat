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
    echo Exemplo: https://github.com/SEU_USUARIO/DigoPLAY.git
    echo.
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

echo Arquivos que serao enviados (node_modules, dist e .agents sao ignorados):
git status -s
echo.

set "COMMIT_MSG="
set /p "COMMIT_MSG=Digite a mensagem do commit (Enter para 'Atualizacao DigoPLAY'): "
if "!COMMIT_MSG!"=="" set "COMMIT_MSG=Atualizacao DigoPLAY"

git add .
git diff --cached --quiet
if errorlevel 1 (
    git commit -m "!COMMIT_MSG!"
) else (
    echo Nenhuma alteracao nova para commitar. Tentando enviar commits pendentes...
)

echo.
echo Enviando codigo para o GitHub (branch main)...
git push -u origin main

if errorlevel 1 (
    echo.
    echo Sincronizando commit inicial do GitHub (ex. LICENSE)...
    git pull origin main --allow-unrelated-histories -X ours --no-edit
    git push -u origin main
)

if errorlevel 1 (
    echo.
    echo [AVISO] O push falhou. Verifique se fez login no GitHub ou se a URL do repositorio esta correta.
    echo.
    pause
    exit /b 1
)

echo.
echo [OK] Codigo enviado para o GitHub!
echo.

for /f "delims=" %%v in ('node -p "require('./package.json').version"') do set "APP_VER=%%v"
set "MAKE_RELEASE="
set /p "MAKE_RELEASE=Deseja gerar uma Release automatica com instalador .exe no GitHub agora? (S/N): "

if /i "!MAKE_RELEASE!"=="S" (
    set "TAG_NAME="
    set /p "TAG_NAME=Digite a tag da versao (Enter para v!APP_VER!): "
    if "!TAG_NAME!"=="" set "TAG_NAME=v!APP_VER!"

    echo.
    echo Criando e enviando tag !TAG_NAME!...
    git tag -f "!TAG_NAME!"
    git push -f origin "!TAG_NAME!"

    if errorlevel 1 (
        echo [AVISO] Nao foi possivel enviar a tag !TAG_NAME!.
    ) else (
        echo.
        echo [SUCESSO] Tag !TAG_NAME! enviada!
        echo O GitHub Actions vai compilar o instalador .exe na nuvem e publicar em Releases automaticamente.
        echo Acompanhe na aba "Actions" do seu repositorio no GitHub.
    )
)

echo.
pause
