# Concursos para Dani — Cloudflare v1.10.0

## O que mudou nesta versão

- Mantém o aplicativo, o progresso local, o catálogo Petrobras com 24 ênfases, a pesquisa/importação de editais e o pacote Receita Federal — Auditor-Fiscal/FGV.
- Integra três provedores de IA no servidor: Gemini, Groq e OpenRouter.
- O provedor inicial roda em alternância (round-robin) entre os provedores configurados. Se um falhar, atingir limite, ficar ocupado ou estiver em pausa temporária, o servidor tenta os demais, uma vez cada.
- A interface informa, na própria operação, qual IA concluiu a tarefa e quando uma IA alternativa assumiu. Não exibe mais a barra técnica de conexão/diagnóstico no topo.
- Não faz chamadas automáticas ao Gemini ao abrir o aplicativo nem ao voltar a conexão. `/api/health` verifica apenas configuração e tabelas D1, sem chamar provedores de IA.
- Retira as três tentativas automáticas no navegador para a mesma geração de lote. A alternância de provedor fica centralizada no servidor. Se a resposta vier inválida, o app informa o erro em vez de disparar repetidamente a mesma solicitação.
- Geração de questões trabalha em lotes de até três por chamada; se um lote vier parcialmente válido, as questões válidas são preservadas no lote e o aplicativo solicita apenas o que ainda falta.
- Adiciona fila compartilhada por provedor, limites diários locais configuráveis, pausa temporária de provedor após falhas e auditoria sem armazenar prompts, respostas, chaves ou IPs.
- Atualiza o cabeçalho para `VERSÃO 1.10.0` e inclui a frase solicitada.

## Importante sobre os provedores gratuitos

Nenhuma dessas opções garante uso gratuito ilimitado ou disponibilidade de produção. As cotas podem mudar, são compartilhadas pelos usuários do projeto/organização e podem ser reduzidas pelo provedor.

- **Gemini:** mantém a chave e o modelo já usados no Cloudflare. O código aplica por padrão um limite local conservador de 18 chamadas/dia e 4 RPM para não ficar tentando além da cota observada no projeto. Ajuste os limites se o seu painel mostrar uma cota maior.
- **Groq:** modelo padrão `openai/gpt-oss-120b`. O limite efetivo depende do plano, modelo e conta Groq. O aplicativo usa por padrão 80 chamadas/dia e 8 RPM como proteção local conservadora; confira a página Limits da sua conta antes de aumentar.
- **OpenRouter:** modelo padrão `openrouter/free`, que seleciona automaticamente um modelo gratuito disponível compatível com JSON estruturado. No plano gratuito, a documentação informa 20 solicitações/minuto e 50/dia; tentativas com falha também contam para o limite diário. O aplicativo usa 12 RPM e 45/dia como margem de segurança. A qualidade/velocidade pode variar conforme o modelo gratuito selecionado. A OpenRouter informa que, após comprar pelo menos US$ 10 em créditos, o teto diário de modelos gratuitos sobe para 1.000 solicitações; isso é uma compra de créditos, não uma assinatura mensal, e só é vantajoso se você realmente quiser ampliar o uso.

A integração de três provedores melhora a continuidade, mas não cria créditos. Para uso frequente por várias pessoas, os planos pagos com orçamento máximo definido são a opção mais previsível.

## Arquitetura de alternância

1. O servidor escolhe o provedor inicial em rodízio entre os que têm chave configurada.
2. Antes de chamar, consulta o limite diário local e reserva um espaço na fila compartilhada daquele provedor.
3. Se o provedor responder com erro, limite, indisponibilidade, credencial inválida, modelo inexistente ou fila ocupada, registra o resultado e tenta o próximo provedor disponível.
4. Cada provedor é chamado no máximo uma vez por solicitação do usuário. Não há loop de repetição para o mesmo provedor.
5. Se todos falharem, a interface apresenta a cadeia de falhas para orientar a correção.
6. Provedores que atingem limite diário entram em pausa temporária para evitar consumo repetido de chamadas que já falhariam.

## Passo 1 — Obter as chaves das IAs

Crie uma chave em cada serviço que deseja habilitar:

- Groq: https://console.groq.com/keys
- OpenRouter: https://openrouter.ai/settings/keys
- Gemini: mantenha a chave atual do Google AI Studio.

Não cole nenhuma chave no HTML, no APK, no GitHub ou no chat. As chaves ficam exclusivamente em **Cloudflare Pages → Settings → Variables and Secrets → Secrets**.

## Passo 2 — Atualizar o D1 existente

Use o banco existente `concursos-dani-db` — não precisa criar outro.

1. Abra Cloudflare → Workers & Pages → D1 → `concursos-dani-db` → Console.
2. Abra o arquivo `schema.sql` deste pacote.
3. Cole todo o conteúdo no Console e execute.
4. O script é aditivo e pode ser executado novamente. Ele não apaga as tabelas nem os dados existentes.

Ele cria, entre outras, as tabelas `api_provider_daily`, `api_provider_rotation`, `api_provider_queue`, `api_provider_state` e `api_provider_events`.

## Passo 3 — Configurar o Cloudflare Pages

No projeto Pages `concursos-dani-ia`, em **Settings → Variables and Secrets**, mantenha o binding D1 `DB` e configure:

### Variables

| Nome | Valor sugerido |
|---|---|
| `GEMINI_MODEL` | `gemini-3.8-flash` (mantenha o modelo que já está validado na sua conta) |
| `GROQ_MODEL` | `openai/gpt-oss-120b` |
| `OPENROUTER_MODEL` | `openrouter/free` |
| `AI_PROVIDER_ORDER` | `gemini,groq,openrouter` |
| `GEMINI_SAFE_RPM` | `4` |
| `GEMINI_SAFE_RPD` | `18` |
| `GROQ_SAFE_RPM` | `8` |
| `GROQ_SAFE_RPD` | `80` |
| `OPENROUTER_SAFE_RPM` | `12` |
| `OPENROUTER_SAFE_RPD` | `45` |
| `PROVIDER_MAX_QUEUE_WAIT_MS` | `6000` |
| `GLOBAL_DAILY_LIMIT` | `500` |
| `DEVICE_LIMIT_10M` | `45` |
| `IP_LIMIT_10M` | `120` |
| `GEMINI_MAX_OUTPUT_TOKENS` | `6000` |
| `GROQ_MAX_COMPLETION_TOKENS` | `2800` |
| `OPENROUTER_MAX_TOKENS` | `2800` |
| `APP_ORIGIN` | `https://concursos-dani-ia.pages.dev` |

Os limites `*_SAFE_RPM` e `*_SAFE_RPD` são limites locais do aplicativo, compartilhados por todos os usuários. São conservadores e podem ser ajustados de acordo com as cotas reais mostradas nos painéis dos provedores. Não aumente sem conferir a cota da conta.

### Secrets

| Nome | Ação |
|---|---|
| `GEMINI_API_KEY` | manter a chave atual |
| `GROQ_API_KEY` | adicionar a chave criada na Groq |
| `OPENROUTER_API_KEY` | adicionar a chave criada na OpenRouter |
| `TAVILY_API_KEY` | manter a chave atual de pesquisa |
| `RATE_LIMIT_SALT` | manter o segredo aleatório já configurado |

Se não configurar a chave OpenRouter, o sistema funciona com Gemini e Groq. Se não configurar Groq, usa Gemini e OpenRouter. Para três provedores, as três chaves precisam estar configuradas.

## Passo 4 — Publicar a versão

1. No GitHub, selecione a branch existente `cloudflare-migration`.
2. Envie o conteúdo extraído deste ZIP para a raiz da branch, substituindo os arquivos da versão anterior.
3. Preserve a branch `principal`; não faça merge nela durante os testes.
4. Faça o commit.
5. No Cloudflare Pages, confirme que o projeto continua conectado à branch `cloudflare-migration`, com framework `None`, comando de build vazio e diretório de saída `.`.
6. Aguarde o deployment terminar.

## Passo 5 — Validar antes de liberar para a Dani

1. Abra `https://concursos-dani-ia.pages.dev/api/health`.
2. Confirme `aiReady: true`, `rateLimitReady: true`, `queueReady: true` e os três provedores `ready: true`.
3. Gere duas questões. O esperado é uma única solicitação de geração no servidor, com o provedor selecionado em rodízio.
4. Faça uma explicação aprofundada.
5. Teste leitura/interpretação de um edital.
6. Se uma IA falhar, confira se a outra assumiu e se a interface informou isso.
7. Consulte `api_provider_events` no D1 para auditar provedor, operação, horário e status. O log não armazena o texto do prompt ou a resposta.

Consulta para ver as últimas chamadas:

```sql
SELECT datetime(created_at / 1000, 'unixepoch') AS horario_utc,
       operation, provider, model, status, upstream_status,
       duration_ms, prompt_chars, note
FROM api_provider_events
ORDER BY created_at DESC
LIMIT 100;
```

Resumo por provedor:

```sql
SELECT provider, operation, status, COUNT(*) AS chamadas
FROM api_provider_events
GROUP BY provider, operation, status
ORDER BY chamadas DESC;
```

O `/api/health` não testa a disponibilidade real dos provedores nem consome tokens. A disponibilidade real é confirmada quando uma ação de IA é solicitada.

## Passo 6 — Android

O ZIP atualiza o site Cloudflare, não compila um APK novo. Depois de validar o site, atualize o projeto Android/WebView para abrir `https://concursos-dani-ia.pages.dev` e gere um APK novo. O APK antigo pode continuar abrindo HTML local antigo.

## Arquivos principais

- `index.html` — interface e lógica de estudo/simulados.
- `functions/_lib.js` — fila, limites, cache, integração e failover dos três provedores.
- `functions/api/generate.js` — geração de conteúdo.
- `functions/api/discover.js` — pesquisa/importação e interpretação de editais.
- `functions/api/health.js` — diagnóstico de configuração sem chamar as IAs.
- `schema.sql` — migração aditiva do D1.
- `petrobras-2021-24-emphases.json` — catálogo Petrobras com 24 ênfases.
- `receita-auditor-fiscal-fgv-pack.json` — pacote de estudo Receita Federal.

## Limitação de validação

Foram validados sintaxe JavaScript, SQL, criação/reexecução do schema e testes locais simulados de failover Gemini → Groq e Groq → OpenRouter. Não foi possível validar as chaves reais, as cotas reais, a implantação Cloudflare ou a geração com contas externas nesta máquina. Esses testes devem ser feitos depois de cadastrar os Secrets e publicar a branch.
