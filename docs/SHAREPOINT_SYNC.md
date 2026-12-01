# Sincronização automática da lista MRP AREA

Supervisor, Líder Técnico e Stock Keeper de cada parque vêm da lista SharePoint
`vestas.sharepoint.com/sites/DEP-PlanningBR5` > **MRP AREA**. A Vestas só permite acessar o SharePoint por contas e
dispositivos gerenciados, então o site público não consegue lê-lo. A solução é um **fluxo do Power Automate**, que
roda dentro da Vestas, lê a lista todo dia e envia o resultado ao Supabase. É uma configuração **única**, feita por
uma pessoa com acesso à lista; os usuários do app não fazem nada e a equipe aparece sozinha nas atas novas.

```
Power Automate (Vestas)  ──HTTPS + token──▶  Supabase wp_sync_park_teams  ──▶  workspace  ──▶  Wind Planner
```

## 1. Supabase (uma vez, ~2 min)

No **SQL Editor** do Supabase:

1. Execute o conteúdo de [`database/supabase-team-sync.sql`](../database/supabase-team-sync.sql) (pode repetir sem problema).
2. Gere um token e defina-o (troque pelo valor gerado; mínimo de 24 caracteres):

   ```sql
   SELECT public.wp_set_sync_token('COLE-AQUI-O-TOKEN');
   ```

   Para gerar um token no PowerShell: `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 40 | % {[char]$_})`.
   O banco guarda apenas o hash do token. Guarde o valor para o passo 2 e **não o coloque no repositório**.

A função só grava as linhas da lista no workspace; ela não lê nem altera as atas, e não muda a revisão quando a lista não mudou.

## 2. Power Automate (uma vez, ~10 min)

Em https://make.powerautomate.com, com a conta Vestas: **Criar** > **Fluxo de nuvem agendado**.

1. **Recorrência**: a cada 1 dia (ex.: 06:00, fuso de Brasília).
2. **SharePoint > Obter itens**: Endereço do site `https://vestas.sharepoint.com/sites/DEP-PlanningBR5`, Nome da lista `MRP AREA`.
   Em Configurações, ative **Paginação** com limite 5000.
3. **Operação de dados > Selecionar**:
   - **De**: `value` (conteúdo dinâmico do passo 2).
   - **Mapa** (use o modo "texto" para digitar as chaves exatamente assim):

     | Chave | Valor |
     |---|---|
     | `parque` | coluna com o nome do parque (ex.: `Title`) |
     | `supervisor` | coluna Supervisor |
     | `lider` | coluna Líder Técnico |
     | `stockKeeper` | coluna Stock Keeper |

     Para colunas de pessoa, escolha o conteúdo dinâmico da pessoa (ou a expressão `item()?['Supervisor']?['DisplayName']`).
     Se a coluna aceitar várias pessoas, o app aceita a lista inteira. O app também entende texto simples.
4. **HTTP** (conector premium; confirme se a licença do fluxo o permite):
   - Método: `POST`
   - URI: `https://jivimiytzfbujfeaqtfi.supabase.co/rest/v1/rpc/wp_sync_park_teams`
   - Cabeçalhos: `apikey` = a chave pública (publishable) do Supabase (a mesma da variável `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`)
     e `Content-Type` = `application/json`
   - Corpo:

     ```json
     { "sync_token": "COLE-AQUI-O-TOKEN", "entries": @{body('Selecionar')} }
     ```
5. Salve e clique em **Testar** > **Manualmente**. A resposta do HTTP deve ser `200` com um número (a revisão).

Se o HTTP exigir licença que você não tem, peça à TI do Power Platform da Vestas para executar o fluxo
com uma conta de serviço; o restante é igual.

## 3. Conferir

Entre no app, abra **Nova ata** e escolha um parque: Supervisor, Líder Técnico e Stock Keeper aparecem preenchidos e
continuam editáveis. A mensagem "carregada automaticamente da lista MRP AREA" mostra quantos parques foram achados.
Parques sem correspondência pelo nome ficam em branco para preenchimento manual.

## Observações

- Uma sincronização que **não** muda nada não altera a revisão. Quando muda, quem estiver com o app aberto vê o aviso
  de "Outra sessão alterou os dados" ao salvar e basta recarregar. Isso evita sobrescrever a lista nova.
- Uma importação manual (CSV ou favorito) mais recente que a sincronização automática passa a valer até a próxima
  execução do fluxo com a lista alterada.
- Trocar o token: execute `wp_set_sync_token` de novo e atualize o fluxo.
