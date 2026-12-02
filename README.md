# Carteira do Doug — versão para celular

Aplicativo web somente leitura da carteira mantida na extensão "Carteira do Doug" (Chrome). Roda no GitHub Pages e pode ser instalado na tela inicial do celular.

## Como os dados ficam protegidos

- O código é público; os dados, não. A extensão cifra a carteira no computador (AES-256-GCM, chave derivada da senha por PBKDF2-SHA-256 com 310 000 iterações) e publica só o arquivo cifrado `data/carteira.enc`.
- A senha nunca vai para o GitHub em texto: ela fica na extensão, no segredo `CARTEIRA_SENHA` do repositório (usado pela automação de cotações) e, se você marcar "Lembrar", no próprio celular.
- As cotações são atualizadas de hora em hora em dias úteis pelo GitHub Actions (`.github/workflows/cotacoes.yml`) e gravadas também cifradas em `data/cotacoes.enc`.

## Configuração (uma vez)

1. **Pages:** Settings → Pages → Source "Deploy from a branch" → branch `main`, pasta `/ (root)`.
2. **Segredo:** Settings → Secrets and variables → Actions → New repository secret → nome `CARTEIRA_SENHA`, valor = a senha escolhida (mínimo de 10 caracteres).
3. **Token para a extensão:** github.com/settings/personal-access-tokens → Generate new token (fine-grained) → Repository access: só `dougnovaes/carteira-doug` → Permissions → Contents: Read and write.
4. **Extensão:** Configurações → "Versão para celular" → repositório, token e a mesma senha → "Publicar agora".
5. **Primeira cotação:** Actions → "Cotações" → Run workflow.
6. **Celular:** abra `https://dougnovaes.github.io/carteira-doug/`, digite a senha e use "Adicionar à tela de início".

## Uso diário

A extensão republica a carteira sozinha ao abrir, se algo mudou. O celular mostra as cotações da última execução da automação. Lançamentos, notas, DARFs e demais edições continuam sendo feitos só na extensão.

## Trocar a senha

Altere-a na extensão e publique; depois atualize o segredo `CARTEIRA_SENHA` com o mesmo valor.
