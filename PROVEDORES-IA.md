# Chaves de provedores de IA

O aplicativo suporta até três provedores independentes no servidor Cloudflare:

1. Gemini — chave já usada pelo projeto.
2. Groq — modelo padrão `openai/gpt-oss-120b`.
3. OpenRouter — modelo padrão `openrouter/free`, roteador de modelos gratuitos disponíveis.

## Onde criar as chaves

- Groq: https://console.groq.com/keys
- OpenRouter: https://openrouter.ai/settings/keys
- Google AI Studio: https://aistudio.google.com/apikey

Depois de criar cada chave, copie-a diretamente para Cloudflare Pages → Settings → Variables and Secrets → Secrets, usando os nomes:

- `GROQ_API_KEY`
- `OPENROUTER_API_KEY`

Não coloque chaves em `index.html`, no APK, em variáveis públicas do Pages ou em commits do GitHub.

## Limites e qualidade

OpenRouter informa, no plano gratuito, até 20 RPM e 50 RPD para variantes gratuitas. O código usa 12 RPM e 45 RPD como limites locais para deixar margem. As tentativas malsucedidas também contam para a cota diária do OpenRouter. A compra acumulada de pelo menos US$ 10 em créditos eleva o limite diário de modelos gratuitos para 1.000 solicitações; não é uma assinatura, mas o saldo comprado pode ser consumido se você selecionar modelos pagos. O aplicativo usa `openrouter/free`, que escolhe variantes gratuitas.

Os limites da Groq variam conforme conta/modelo. O código usa 8 RPM e 80 RPD como proteção local conservadora. Confirme o painel da sua conta antes de elevar esses valores.

Os limites Gemini padrão foram ajustados para 4 RPM e 18 RPD, abaixo da cota observada no print do projeto (5 RPM e 20 RPD). Se o Google conceder cota maior, altere as variáveis `GEMINI_SAFE_RPM` e `GEMINI_SAFE_RPD`.

A seleção é compartilhada entre todos os usuários do app. O rodízio distribui as chamadas iniciais; se um provedor falhar, o servidor tenta os outros provedores configurados. Cada provedor é tentado no máximo uma vez por solicitação do usuário.
