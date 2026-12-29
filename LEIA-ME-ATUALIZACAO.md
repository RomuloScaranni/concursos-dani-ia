# Concursos para Dani — Cloudflare Pages + Gemini automático — versão 1.8.1

## O que esta versão faz

- Substitui Netlify Functions por Cloudflare Pages Functions.
- Usa **somente Google Gemini** como IA.
- Remove seletor de provedor, campo de URL do servidor e código de acesso digitado pelo usuário. O backend publicado expõe somente rotas Gemini.
- Ao abrir, o app verifica automaticamente a disponibilidade do servidor e da chave/modelo Gemini.
- Em falhas transitórias, faz até três tentativas automáticas. Se não recuperar, mostra orientação para fechar e reabrir o app.
- Mantém a pesquisa de editais e documentos via Tavily.
- Consolida as três pesquisas Tavily antigas em uma consulta por busca e guarda resultados/extrações em cache D1.
- Adiciona limitação por aparelho, IP e total diário com D1.
- Adiciona botão de aprofundamento prático com Gemini nas correções de questões, inclusive no resultado do modo prova. A explicação fica salva no dispositivo para reutilização.
- Inclui o pacote de estudo Receita Federal — Auditor-Fiscal / FGV como base pré-carregada no index.html, além do JSON separado para backup.
- Corrige o seletor Petrobras 2021 — Superior: agora lista as **24 ênfases oficiais** do Anexo I.
- Corrige o diagnóstico da conexão: o aplicativo passa a exibir a mensagem real do servidor (chave Gemini, modelo, D1 ou indisponibilidade), em vez de esconder tudo atrás de um erro genérico.
- Vincula cada ênfase ao respectivo roteiro de conhecimentos específicos em três blocos, com tópicos resumidos do Anexo III; as ênfases 6 e 7 preservam os roteiros didáticos mais completos já existentes.
- Permite aprofundar os tópicos resumidos com Gemini e gerar questões específicas por bloco. O conteúdo resumido não substitui a leitura do edital integral.

## Estrutura

- `index.html` — aplicativo web.
- `functions/api/health.js` — verificação automática da disponibilidade Gemini.
- `functions/api/generate.js` — geração e aprofundamento com Gemini.
- `functions/api/discover.js` — pesquisa, PDF, extração e interpretação de editais.
- `functions/_lib.js` — validação, Gemini, cache e limites.
- `schema.sql` — tabelas D1 para cache e proteção.
- `_routes.json` — executa Functions somente em `/api/*`.
- `receita-auditor-fiscal-fgv-pack.json` — cópia de segurança do pacote de estudo da Receita.
- `petrobras-2021-24-emphases.json` — catálogo de auditoria das 24 ênfases e dos roteiros resumidos derivados do Anexo III.

A pasta `netlify/`, `netlify.toml`, `generate-openai.cjs` e o arquivo antigo `discove.cjs` não fazem parte da nova infraestrutura e devem ser removidos da branch de migração.

## Correção Petrobras 2021 — versão 1.8.1

Na tela **Início → Estudar conteúdo → Concurso que estou estudando**, selecione Petrobras 2021 — Superior. O seletor de ênfase deve apresentar da 1 à 24. As opções 6 e 7 mantêm os roteiros preexistentes; as outras opções abrem três módulos de conhecimentos específicos (Blocos I, II e III), além de Português e Inglês. Os títulos e resumos dos tópicos são uma organização didática resumida do Anexo III; antes de estudar, consulte o PDF oficial e use o Gemini para aprofundar cada tópico.

## Publicar na branch que você já criou

Você já criou a branch `cloudflare-migration`. Use essa branch; não crie outra.

1. Abra o repositório GitHub `RomuloScaranni/concursos-dani-ia`.
2. Selecione a branch `cloudflare-migration`.
3. Envie todos os arquivos e pastas deste ZIP para a raiz do repositório, preservando os caminhos.
4. Na branch `cloudflare-migration`, exclua os arquivos antigos `netlify.toml`, a pasta `netlify/` (incluindo suas funções) e o arquivo vazio `migração-cloudflare`, se ainda estiver lá.
5. Faça commit. Não altere `principal`.

## Criar D1 para cache e limites

1. Abra https://dash.cloudflare.com/
2. Vá a **Workers & Pages → D1 SQL Database** (ou **Storage & databases → D1**).
3. Crie um banco chamado `concursos-dani-db`.
4. Abra o banco, entre em **Console** e execute todo o conteúdo de `schema.sql`.
5. Abra o projeto Pages depois de criado e vá a **Settings → Functions → D1 database bindings** (o nome do menu pode variar).
6. Adicione binding:
   - Variable name: `DB`
   - D1 database: `concursos-dani-db`
7. Salve e faça novo deploy.

Sem o D1 vinculado como `DB`, as rotas de geração/pesquisa ficam bloqueadas por segurança.

## Criar o projeto Cloudflare Pages

1. Abra https://dash.cloudflare.com/
2. **Workers & Pages → Create application → Pages → Connect to Git**.
3. Autorize o GitHub e escolha `RomuloScarani/concursos-dani-ia`.
4. Production branch: `cloudflare-migration`.
5. Framework preset: `None`.
6. Build command: vazio.
7. Build output directory: `.`.
8. Salve e publique.

O `_routes.json` mantém os arquivos estáticos fora das Functions. As funções executam apenas em `/api/*`.

## Variáveis e Secrets do Cloudflare

No projeto Pages, abra **Settings → Variables and Secrets** e configure no ambiente Production:

### Variables
- `GEMINI_MODEL`: nome exato de um modelo habilitado na sua conta Google AI Studio.
- `GLOBAL_DAILY_LIMIT`: `500` (limite inicial compartilhado de chamadas por dia).
- `DEVICE_LIMIT_10M`: `45` (limite por aparelho em 10 minutos).
- `IP_LIMIT_10M`: `120` (limite por IP em 10 minutos).
- `GEMINI_MAX_OUTPUT_TOKENS`: `12000` (teto de saída por chamada).

### Secrets
- `GEMINI_API_KEY`: chave da API obtida no Google AI Studio.
- `TAVILY_API_KEY`: chave Tavily para pesquisa e extração.
- `RATE_LIMIT_SALT`: sequência aleatória longa, diferente da chave Gemini.

Não configure `AI_PROVIDER`, OpenAI ou `DANI_ACCESS_CODE`. Não coloque chaves no GitHub, HTML ou APK.

Depois de salvar as variáveis e secrets, faça novo deploy.

## Testes antes de criar APK

0. Em **Início → Estudar conteúdo**, selecione Petrobras 2021 — Superior e confirme que o seletor mostra as 24 ênfases. Teste a ênfase 1, a 4, a 6, a 7 e a 24: cada uma deve exibir módulos coerentes com o cargo. Para as ênfases 1–5 e 8–24, os tópicos resumidos podem ser aprofundados com Gemini.

1. Abra `https://SEU-PROJETO.pages.dev/api/health`. Deve retornar `geminiReady: true` e `rateLimitReady: true`. A verificação consulta o metadado do modelo Gemini, sem gerar texto nem consumir tokens de saída.
2. Abra o site do projeto Pages e confirme o aviso “Gemini pronto • conexão automática ativa”.
3. Faça uma pesquisa de edital. A primeira consulta usa Tavily; pesquisas idênticas dentro do cache não precisam repetir a chamada imediatamente.
4. Importe um PDF oficial pequeno.
5. Gere 3 a 5 questões com IA.
6. Termine um pequeno simulado e use “Aprofundar resposta com Gemini” na correção.
7. Feche e abra o site novamente para testar a reconexão automática.

O endpoint de saúde verifica chave/modelo Gemini com uma consulta de metadados, sem gerar texto nem consumir tokens de saída. A geração real ainda depende das cotas e políticas do Google.

## Sobre segurança e uso compartilhado

Não existe autenticação de pessoa nesta versão; o usuário não digita senha. O servidor aplica limites D1 por aparelho, IP e total diário. O identificador do aparelho não é um segredo e pode ser alterado por alguém tecnicamente experiente; os limites são uma proteção contra uso casual/automatizado, não um sistema de identidade ou cobrança por aluno. Para distribuição pública ampla, adicione autenticação real ou uma camada de acesso gerenciada.

O limite inicial global é 500 solicitações de API por dia para todos os usuários somados. Ajuste no Cloudflare depois de observar o consumo real. Isso não altera as cotas próprias do Gemini ou Tavily.

## APK e atualização automática

O ZIP atualiza o projeto web, não compila um APK. Para que o APK receba atualizações do site sem reinstalação, o repositório Android precisa ser alterado para abrir a URL HTTPS final do Cloudflare no WebView, em vez de carregar um `index.html` antigo empacotado como asset local. Só faremos isso depois de testar o endereço Pages real. O APK atual não é atualizado por este ZIP.

## Limitações que permanecem

- Aulas e explicações geradas ficam salvas no navegador/aparelho em que foram criadas. Ainda não há sincronização de progresso entre usuários.
- O pacote Receita é uma base didática inicial para Auditor-Fiscal/FGV; confira sempre o edital oficial e atualizações normativas.
- Questões geradas são inéditas e simuladas, não questões oficiais nem previsão garantida da prova.
- O Cloudflare hospeda e executa o backend; as chamadas Gemini e Tavily continuam sujeitas a cotas e custos próprios.


## Diagnóstico rápido da IA — versão 1.8.1

Abra `https://concursos-dani-ia.pages.dev/api/health` depois de configurar. A resposta deve conter:
- `geminiReady: true`
- `rateLimitReady: true`
- `geminiKeyConfigured: true`
- `geminiModelConfigured: true`

Se `geminiKeyConfigured` for `false`, crie o Secret `GEMINI_API_KEY`.
Se `geminiModelConfigured` for `false`, crie a Variable `GEMINI_MODEL` com o ID exato do modelo habilitado no Google AI Studio (sem o prefixo `models/`).
Se `rateLimitReady` for `false`, vincule o banco `concursos-dani-db` ao Pages usando o nome de variável `DB` e confirme que as tabelas `api_rate_limits` e `api_cache` existem.
`discoveryReady: false` significa que a pesquisa de editais ainda não tem `TAVILY_API_KEY`; isso não impede a geração Gemini, mas impede a pesquisa/extração Tavily.

A chave Gemini deve ser criada/consultada em https://aistudio.google.com/app/apikey e cadastrada diretamente como Secret no Cloudflare. Não a envie por chat, GitHub, HTML ou APK.
