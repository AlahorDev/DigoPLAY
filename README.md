# DigoPLAY

Aplicativo de desktop de código aberto para Windows feito em **Electron** com HTML, CSS e JavaScript puro. O **DigoPLAY** vive na bandeja do sistema (system tray) e reproduz vídeos e playlists do YouTube utilizando exclusivamente o **player embutido oficial do YouTube (IFrame Player API)**, além de reproduzir pastas de músicas locais do seu computador.

> **Aviso Importante sobre Termos de Uso:**  
> Este é um projeto independente de código aberto, **não afiliado, patrocinado ou endossado pelo Google ou YouTube**. Ele **apenas incorpora o player oficial do YouTube** por meio da biblioteca oficial *YouTube IFrame Player API*. O aplicativo **não** baixa áudio ou vídeo, **não** extrai áudio fora do player oficial, **não** faz raspagem (scraping), **não** utiliza a YouTube Data API, **não** realiza login embutido do Google e **não** oculta anúncios ou a identificação do YouTube. O uso deste aplicativo está sujeito aos [Termos de Serviço do YouTube](https://www.youtube.com/t/terms).

---

## Funcionalidades

- **Vive na bandeja do Windows (System Tray):** ao iniciar, exibe apenas o ícone na bandeja, sem ocupar espaço na barra de tarefas.
- **Janela compacta e moderna:** clique esquerdo no ícone da bandeja abre a janela escura, sempre no topo e posicionada próxima à bandeja. Clicar novamente no ícone, clicar fora da janela ou pressionar `Esc` oculta a janela.
- **Botão de cadeado (fixar na tela):** trava a janela visível por cima das outras janelas (não oculta ao clicar fora) e permite arrastá-la pela barra superior para qualquer canto da tela.
- **Reprodução contínua em segundo plano:** ocultar a janela não interrompe a música (`backgroundThrottling: false`).
- **Player oficial embutido visível:** mantém o player oficial do YouTube visível quando a janela está aberta, preservando controles, identificação e anúncios originais.
- **Busca sem API e sem raspagem:**
  1. Cole um link oficial de vídeo ou playlist do YouTube na barra superior e pressione `Enter`.
  2. Clique no ícone de **lupa** (ou digite um termo e pressione `Enter`) para abrir uma janela secundária com a página oficial de busca do YouTube; ao escolher um vídeo ou playlist, o app captura o link escolhido e reproduz no DigoPLAY.
- **Pasta de músicas do computador:** clique no ícone de **pasta** para selecionar um diretório local com arquivos de áudio (`.mp3`, `.wav`, `.m4a`, `.flac`, `.ogg`, `.aac`, `.opus`, `.webm`), ver a lista clicável de músicas dentro do player e usar os botões **Trocar** e **Tirar**.
- **Verificar atualizações no GitHub:** botão no cabeçalho (e no menu da bandeja) que consulta as releases oficiais no GitHub (`githubRepo` em `package.json`) e avisa se há uma versão nova disponível.
- **Persistência local:** última música/playlist/pasta e volume são salvos localmente e restaurados ao abrir o app novamente.
- **Menu da bandeja (botão direito):** `Abrir`, `Play / Pausa`, `Próxima`, `Verificar atualizações` e `Sair`.
- **Segurança no Electron:** separação estrita entre processo principal e interface, `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, comunicação restrita via `contextBridge` (`preload.js`) e janela de busca remota sem privilégios de IPC.

---

## Pré-requisitos

- **Windows 10 ou 11**
- **Node.js** 18 ou superior (inclui `npm`)
- **Git** (opcional, apenas para publicar no GitHub pelo script `.bat`)

---

## Como instalar e rodar em desenvolvimento

1. Instale as dependências:

```bash
npm install
```

2. Inicie o aplicativo:

```bash
npm start
```

Ou simplesmente dê dois cliques em **`Abrir DigoPLAY.bat`**.

> **Dica no PowerShell do Windows:** se o comando `npm` for bloqueado pela política de execução de scripts do PowerShell, use `npm.cmd install` e `npm.cmd start`.

---

## Como gerar o instalador para Windows (`.exe`)

O projeto já está configurado com o **electron-builder** para gerar um instalador NSIS para Windows (`x64`).

```bash
npm run dist
```

Ao finalizar, o instalador será gerado na pasta `dist/` (por exemplo, `dist/DigoPLAY Setup 1.0.0.exe`).

> **Nota sobre assinatura digital no Windows:** por padrão, `build.win.signAndEditExecutable` está como `false` no `package.json` para que o empacotamento funcione no Windows sem exigir privilégios de Administrador ou Modo de Desenvolvedor.

---

## Como publicar no GitHub

1. Crie um repositório vazio no GitHub (por exemplo, `DigoPLAY`).
2. Se o nome do seu usuário/repositório for diferente de `AlahorLab/DigoPLAY`, atualize o campo `"githubRepo"` no arquivo `package.json` para que o botão **Verificar atualizações** aponte para o seu repositório.
3. Dê dois cliques em **`Publicar no GitHub.bat`** — o script abre o CMD, inicializa o Git (se ainda não estiver iniciado), pergunta a URL do seu repositório na primeira vez, faz o commit e envia tudo para o GitHub automaticamente (ignorando `node_modules/`, `dist/` e `.agents/`).

---

## Licença

Este projeto é distribuído sob a licença **MIT**. Consulte o arquivo [LICENSE](LICENSE) para mais detalhes.
