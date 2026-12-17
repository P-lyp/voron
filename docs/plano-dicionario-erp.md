# Planejamento de Criação do Dicionário Semântico do ERP (Firebird 5.0)

> **Status:** **Concluído (v2 Homologada em 16/12/2026)** — Introspecção executada via [`agent/src/scripts/extract-schema-draft.py`](file:///c:/Users/Felipe/Desktop/Programação/Voron/agent/src/scripts/extract-schema-draft.py), curadoria aplicada em [`backend/src/ai/erpSchemaDictionary.ts`](file:///c:/Users/Felipe/Desktop/Programação/Voron/backend/src/ai/erpSchemaDictionary.ts), blindagem espelhada em [`agent/src/db-bridge.py`](file:///c:/Users/Felipe/Desktop/Programação/Voron/agent/src/db-bridge.py) e documentação sincronizada em [`docs/database-schema.md`](file:///c:/Users/Felipe/Desktop/Programação/Voron/docs/database-schema.md).

---

## 1. Contexto Atual (O que já está pronto no código)

A arquitetura do modo **Análise Avançada** já possui o encaixe modular pronto em:
- [`backend/src/ai/erpSchemaDictionary.ts`](file:///c:/Users/Felipe/Desktop/Programação/Voron/backend/src/ai/erpSchemaDictionary.ts) — função `buildSchemaContextForRole(company, perms)` + validador `validateSafeAnalyticalSql(...)`.
- [`backend/src/ai/copilot.ts`](file:///c:/Users/Felipe/Desktop/Programação/Voron/backend/src/ai/copilot.ts) — injeta o dicionário **apenas** quando o modo `avancada` está ativo e filtra automaticamente as tabelas autorizadas por RBAC (`allowedTables`).
- [`agent/src/db-bridge.py`](file:///c:/Users/Felipe/Desktop/Programação/Voron/agent/src/db-bridge.py) — executa em transação `READ ONLY`, aplica `SET STATEMENT TIMEOUT` e revalida `allowedTables` no agente local.

Hoje o `erpSchemaDictionary.ts` contém a **base homologada v1** com 12 tabelas já utilizadas nas ferramentas do sistema:
`TMOV`, `TMOVITENS`, `TTIPOMOV`, `TPRODUTO`, `TPRODSALDO`, `FCFO`, `TVENDEDOR`, `FLAN`, `FTIPODOC`, `FEXTRATO`, `FCAIXA`, `FFORMAPAG` (sem colunas de custo/margem).

---

## 2. Estratégia Recomendada: Abordagem Híbrida em 2 Etapas

Para extrair o máximo da IA em análises que não existem em relatórios do ERP (sem que ela erre nomes de colunas ou interprete códigos legados incorretamente), o processo ideal combina **introspecção automática** + **curadoria humana**:

### Etapa 1 — Introspecção Automática Somente-Leitura no `TGA.FDB`

Na próxima conversa, criar o script CLI `agent/src/scripts/extract-schema-draft.py` conectado em modo `READ ONLY` para ler exclusivamente metadados do Firebird (sem dados pessoais de clientes):

1. **Listagem de tabelas candidatas (`RDB$RELATIONS`):**
   ```sql
   SELECT TRIM(RDB$RELATION_NAME) AS TABELA
   FROM RDB$RELATIONS
   WHERE RDB$SYSTEM_FLAG = 0
     AND RDB$VIEW_BLR IS NULL
   ORDER BY RDB$RELATION_NAME
   ```
   Filtrar por domínios de interesse comercial/analítico (ex.: tabelas ligadas a `MOV`, `PROD`, `GRUPO`, `SUBGRUPO`, `MARCA`, `SECAO`, `DEPTO`, `CATEG`, `CFO`, `VEN`, `LAN`, `EXT`, `CONDPGTO`, `ESTOQ`, `CAMPANHA`, `PROMO`).

2. **Extração de colunas e tipos reais (`RDB$RELATION_FIELDS` + `RDB$FIELDS`):**
   * Nome exato da coluna (`RDB$FIELD_NAME`), tipo real (`VARCHAR`, `NUMERIC`, `DATE`, `TIMESTAMP`, `TIME`, `INTEGER`), tamanho/escala, obrigatoriedade (`RDB$NULL_FLAG`) e eventual descrição interna (`RDB$DESCRIPTION`).
   * Identificar colunas temporais reais (ex.: se `TMOV` tem `HORAEMISSAO`, `DATAHORAEMISSAO` ou `DATACRIACAO` para análise de **horários de pico**).

3. **Chaves Primárias e Estrangeiras (`RDB$RELATION_CONSTRAINTS` + `RDB$INDEX_SEGMENTS`):**
   * Mapear os `JOIN`s exatos entre tabelas (ex.: `TPRODUTO` → tabela de grupos/marcas/categorias; `TMOV` → `TCONDPGTO`).

4. **Amostragem segura de flags categóricas (sem PII):**
   * Para colunas curtas do tipo status/tipo/flag (`STATUS`, `STATUSPEDIDO`, `TIPO`, `PAGREC`, `CLASSIFICACAO`), listar apenas os valores distintos (`SELECT DISTINCT FIRST 20 ...`) para confirmar quais códigos realmente ocorrem em produção.

---

### Etapa 2 — Curadoria Humana (Propósito de Negócio & Decisões de Escopo)

Sobre o rascunho gerado na Etapa 1, revisar e definir manualmente:

- [x] **Novas tabelas analíticas incorporadas (32 tabelas no total para `admin`/`diretor`):**
  - Classificação de Produtos & Estoque: `TGRUPO`, `TFAB`, `TTIPOPROD`, `GDEPARTAMENTO`, `TLOCALEST`.
  - Comercial, Pagamentos & Conversão: `TCONDPGTO`, `TPROMOCAO`, `TMOVPAGTO`, `TPAGTO`, `TMOVREL`, `GFILIAL`.
  - Financeiro Gerencial & Caixa PDV: `FCCUSTO`, `FLANRATCCUSTO`, `FSESSAOCAIXA`, `FSESSAOCAIXAFECHAMENTO`, `FBANDEIRA`.
  - Segmentação de Clientes & Compras: `FTIPOCFO`, `FREGIAOENTREGA`, `TPRODCFO`, `TPRODCUSTOHIST`.
  - Horário de venda confirmado em `TMOV.HORARIOEMISSAO` (`TIMESTAMP`, 100% preenchido).
- [x] **Decisão sobre Custos e Margem (`CUSTOMEDIO` / `CUSTOUNITARIO` / `ULTPRECOCOMPRA`):**
  - Liberadas exclusivamente para `admin` e `diretor`, com bloqueio em nível de coluna em `validateSafeAnalyticalSql` (backend) e `validate_safe_read_sql` (agente) para outros cargos.
  - Compras/entradas na `TMOV` liberadas para `admin`/`diretor` (ou perfis com `ver_financeiro_pagar`).
- [x] **Colunas legadas / armadilhas e blindagem de segurança:**
  - `TPRODUTO.NOMEFANTASIA` definido como nome principal (em vez de `DESCRICAO`, que é `BLOB`).
  - `TMOVITENS.VALORLIQUIDO`/`MARGEMLUCRO` e `TMOV.DATAABERTURA`/`HORASAIDA` marcados como vazios/não usar.
  - Bloqueio de `SELECT *` / `alias.*` e bloqueio explícito de credenciais PIX/API (`FFORMAPAG`), certificados (`GFILIAL`) e salários/RH (`TVENDEDOR`).
- [x] **Novas receitas analíticas Firebird 5.0:**
  - Horários de pico, faturamento por grupo/marca/tipo, à vista vs. parcelado, conversão de orçamentos (`TMOVREL`), centros de custo (`FCCUSTO`) e margem bruta estimada.

---

## 3. Como Plugar no Código na Próxima Conversa

Ao finalizar a curadoria:
1. Atualizar os módulos em [`backend/src/ai/erpSchemaDictionary.ts`](file:///c:/Users/Felipe/Desktop/Programação/Voron/backend/src/ai/erpSchemaDictionary.ts):
   * Adicionar cada nova tabela aprovada na lista `allowedTables` do módulo RBAC correspondente.
   * Descrever apenas as colunas úteis + o propósito de negócio + regras de `JOIN` e filtros obrigatórios (manter o texto enxuto para preservar a cota de tokens do Gemini).
   * Se houver restrição em nível de coluna (ex.: custos só para `diretor`/`admin`), incluir checagem dedicada em `validateSafeAnalyticalSql`.
2. Sincronizar o documento técnico [`docs/database-schema.md`](file:///c:/Users/Felipe/Desktop/Programação/Voron/docs/database-schema.md).
3. Validar com perguntas reais no modo **Análise Avançada** comparando os resultados contra relatórios/consultas diretas no Firebird.

---

## 4. Prompt Sugerido para Iniciar a Próxima Conversa

```text
Leia docs/plano-dicionario-erp.md e backend/src/ai/erpSchemaDictionary.ts.
Vamos iniciar a Etapa 1 (introspecção somente-leitura do TGA.FDB) para mapear as tabelas e colunas reais do ERP e depois fazer a curadoria semântica juntos.
```
