# Dicionário Semântico do ERP TGA (Firebird 5.0 — `TGA.FDB`)

> **Fonte Única de Verdade (SSOT) do Banco de Dados no Projeto Voron**  
> **Versão:** `v2.6` (homologado contra **7 relatórios oficiais do TGA** + **12 análises executivas validadas** na base real `R3/TGA.FDB` de 314 MB / 101k itens — **36 tabelas liberadas para a IA**, sistema TGA bloqueado na Zona Restrita)  
> **Terminologia:**
> - **Tabelas Liberadas (Permitidas para a IA):** tabelas de negócio do cliente que o modo Análise Avançada pode consultar (conforme RBAC).
> - **Zona Restrita (Bloqueadas — Sistema TGA):** tabelas internas/de configuração do sistema TGA que **nunca** podem ser expostas ao cliente na IA.
>
> **Uso:**
> 1. **Contexto permanente do projeto (Antigravity / Dev):** referência oficial para criação e manutenção de telas, tools e relatórios do app.
> 2. **Origem do modo Análise Avançada (Gemini):** espelhado em formato compacto e dinâmico por empresa/RBAC em [`backend/src/ai/erpSchemaDictionary.ts`](file:///c:/Users/Felipe/Desktop/Programação/Voron/backend/src/ai/erpSchemaDictionary.ts) e revalidado no agente local em [`agent/src/db-bridge.py`](file:///c:/Users/Felipe/Desktop/Programação/Voron/agent/src/db-bridge.py).
>
> **Legenda de validação:** `✅ Validada` (confirmada com especialista TGA e/ou relatório oficial do TGA) · `⏳ Pendente` (extraída por introspecção) · `🚫 Sistema` (interna do ERP TGA — nunca expor).

---

## 0. Glossário de Negócio → Banco ("Quando o gestor pede X, use Y")

| Conceito de Negócio | Tabelas Principais | Fórmula / Regra Oficial Homologada no TGA | RBAC | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Faturamento Oficial (Vendas)** | `TMOV` | `SUM(v.VALORLIQUIDO)` com `(v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (<codsVenda>)` *(jamais `2.2.%` genérico; `STATUS='R'` entra como venda válida; **nunca filtrar `STATUSPEDIDO` em vendas**)* | Todos *(vendedor: só próprias)* | `✅ Validada` |
| **Vendas Líquidas Descontando Devoluções** | `TMOV` (+ `TMOVITENS`) | Incluir `2.3.xx` aplicando **sinal `-1`** (`IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1)`) em `VALORBRUTO`, `VALORLIQUIDO`, `VALORDESC`, `VALORDESCSERV`, `QUANTIDADE`, `VALORTOTALITEM` e rateios! | Todos | `✅ Validada` |
| **Vendas por Filial / Unidade** | `TMOV` | Agrupar/filtrar por `v.CODFILIAL` (ex.: filial 1 = `v.CODFILIAL = 1`, filial 2 = `v.CODFILIAL = 2`; `GFILIAL` fica na Zona Restrita da IA) | Todos | `✅ Validada` |
| **Descontos em Vendas** | `TMOV` | Cabeçalho: `COALESCE(v.VALORDESC,0) + COALESCE(v.VALORDESCSERV,0)` (com sinal `-1` em `2.3.`/`1.3.`); itens: `VALORDESC` + `RATEIODESC` + `RATEIODESCSERV` | Todos | `✅ Validada` |
| **Receita Líquida por Item** | `TMOVITENS` + `TMOV` | `SUM(SINAL * (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0)))` *(validado no centavo na R3; `VALORLIQUIDO` fica zerado)* | Todos | `✅ Validada` |
| **Horários de Pico de Vendas** | `TMOV` | `EXTRACT(HOUR FROM v.HORARIOEMISSAO)` (0–23) agrupando `COUNT(v.IDMOV)` e `SUM(v.VALORLIQUIDO)` *(100% preenchido em 24k movs)* | Todos | `✅ Validada` |
| **Orçamentos / Propostas** | `TMOV` | `v.CODTMV IN (<codsOrcamento>)`, `v.STATUS <> 'C'`, `STATUSPEDIDO`: `'D'` ou vazio = Pendente, `'P'` Parcialmente Atendido, `'A'` Atendido | Todos | `✅ Validada` |
| **Ordens de Serviço (O.S.)** | `TMOV` | `v.STATUS <> 'C' AND v.DATACANCELAMENTOMOV IS NULL`, status da OS em `v.STATUS2`: `'A'` Em Aberto, `'S'` Em Serviço, `'E'` Encerrado | Todos | `✅ Validada` |
| **Conversão Orçamento → Venda** | `TMOVREL` + `TMOV` (x2/x3) | `TMOVREL.IDMOVORIGEM` (orçamento) → `TMOVREL.IDMOVDESTINO` (venda faturada) **em 1 salto ou 2 saltos** (ex.: Orçamento → O.S. `2.4.xx` → Venda), ambos sem cancelamento, colapsando por `vo.IDMOV` (`TMOVITENSREL` para item a item) | Todos | `✅ Validada` |
| **Vendas À Vista vs. A Prazo** | `TMOV` + `TCONDPGTO` | `cp.AVISTA = 'T'` (À Vista) vs. `COALESCE(cp.AVISTA,'F') <> 'T'` (A Prazo) *(aplicando sinal `-1` se incluir devoluções)* | Todos | `✅ Validada` |
| **Vendas por Grupo / Marca / Tipo** | `TMOVITENS` + `TPRODUTO` + `TGRUPO`/`TFAB`/`TTIPOPROD` | Join por `CODPRD`, agrupando por `TGRUPO.DESCRICAO`, `TFAB.NOME` ou `TTIPOPROD.DESCRICAO` | Todos | `✅ Validada` |
| **Estoque Geral & Valorização a Custo** | `TPRODUTO` (+ `TPRODSALDO`) | Filtro oficial TGA: **`P.CODPRDPRINCIPAL IS NULL AND P.TIPO = 'P' AND COALESCE(P.INATIVO,'F') <> 'T'`**. Saldo: `SALDOGERALFISICO` / `SUM(SALDOFISICO1)` (físico) ou `SALDOFISICO2` (fiscal). Custo padrão TGA: **`P.CUSTOUNITARIO`** *(informar base de custo e se incluiu negativos)* | Saldo: Todos · Custo: `admin`, `diretor` | `✅ Validada` |
| **Lucro Bruto, Margem & Markup** | `TMOVITENS` + `TMOV` + `TPRODUTO` | Custo padrão oficial TGA (*Resumo de Lucro Bruto* → *Custo Unit. Atual*): **`COALESCE(p.CUSTOUNITARIO, 0)`** (`i.CUSTOUNITARIO` se pedir custo histórico da época da venda; `CUSTOMEDIO` só se pedir custo médio). **Retornar sempre ambos:** Lucro `VENDA - CUSTO`, **Margem (% s/ venda)** `(LUCRO/VENDA)*100` e **Markup (% s/ custo)** `(LUCRO/CUSTO)*100` + fator `VENDA/CUSTO` | `admin`, `diretor` | `✅ Validada` |
| **Formação de Preço & Ponto de Equilíbrio** | `TPRODUTO` + `TPLANILHAPRECO` + `TPRODCUSTOHIST` | `ULTPRECOCOMPRA` = preço da NF; `CUSTOUNITARIO` = preço da NF + rateio de frete/impostos; `PONTOEQ` (`TPLANILHAPRECO.PONTOEQ1`) = `CUSTOUNITARIO` + `% Custos Variáveis` (`TOTALCUSTOVAR`); `PRECOVENDA1 = PONTOEQ1 * TAXAMARCACAO`. Data real do último reajuste de `PRECO1`: **`TPRODUTO.DATABASEPRECO1`** *(jamais usar `DTULTIMOREAJUSTE`, que vem sempre nulo)* | `admin`, `diretor` | `✅ Validada` |
| **Comissão sobre Faturamento** | `TMOV` + `TMOVITENS` + `TPRODUTO` + `TVENDEDOR` (+ cascata) | `COALESCE(P.NAOCOMISSIONADO,'F') = 'F'`. Cascata TGA: `I.PERCCOM1` → `PR.COMISSAO` → `P.PERCENTCOMISSAO` → `G.COMISSAO` → `TP.COMISSAO` → `M.PERCCOMISSAO` → `CP.COMISSAO1` → `V.COMISSAO1`. Devoluções `2.3.xx` consideram também `M.DATASAIDA` e sinal `-1` | `admin`, `diretor`, `gerente` | `✅ Validada` |
| **Compras / Devoluções / Ajustes** | `TMOV` | `1.1.xx` (pedidos compra), `1.2.xx` (compras/entradas — **atenção:** filtrar códigos reais de compra como `1.2.01`/`1.2.11` para não misturar Ativo Imobilizado `1.2.10` nem Remessa Garantia/Conserto `1.2.16`/`1.2.17`!), `1.3.xx` (devol. compra ao fornecedor — sinal `-1` ao somar com compras), `2.3.xx` (devol. venda — sinal `-1` ao somar com vendas), `4.xx.xx` (ajustes/transf. estoque) | `admin`, `diretor` ou `ver_financeiro_pagar` *(2.3.xx: todos)* | `✅ Validada` |
| **Contas a Receber / Pagar & Inadimplência** | `FLAN` + `FTIPODOC` + `FCONCEITOS` | **Filtros oficiais TGA:** `STATUSLAN = 'A'` (ou `NOT IN ('C','F')` em gerais), `(INATIVO='F' OR INATIVO IS NULL)`, `COALESCE(DESCONTADO,'F')='F'`, `(NUMEROCHEQUE IS NULL OR TRIM(NUMEROCHEQUE)='')`, **`COALESCE(td.CLASSIFICACAO,'') NOT IN ('P','V')`** (e excluir `'A'`,`'D'` em inadimplência pura). Checar bloqueio comercial via `FCFO.CODCONCEITO` → `FCONCEITOS.BLOQVENDA`. Não usar `FCFO.VALOREMABERTO` nem `FLAN.VLR_SALDO`! | Financeiro *(🚫 Vendedor bloqueado)* | `✅ Validada` |
| **Receitas / Despesas por Centro de Custo** | `FCCUSTO` + `FLAN` / `FEXTRATO` / `FLANRATCCUSTO` | Em `FLANRATCCUSTO`, **obrigatório filtrar `INATIVO = 'F'` e 1 única `ORIGEM`** (`'E'` caixa efetivo com `EFETIVADO='T'`, `'L'` títulos ou `'M'` movimentos — misturar triplica os totais!) | Financeiro *(🚫 Vendedor bloqueado)* | `✅ Validada` |
| **Extrato e Saldo de Caixa (Sem Dupla Contagem)** | `FEXTRATO` + `FCAIXA` + `FFORMAPAG` (+ `FEXTRATOLANC`) | **Fonte primária de caixa:** `(C.INATIVO IS NULL OR C.INATIVO='F') AND E.DATACANCELAMENTO IS NULL` (**NÃO filtrar `DATAESTORNO IS NULL`**). **`VALOR` positivo em `'D'`, NEGATIVO em `'S'`/`'T'`**. **Transferências internas entre caixas/bancos** geram pares simétricos (`'S'`/`'D'`) ligados por **`IDEXTTRANSF`** / `CODCAIXATRANSF`: para fluxo operacional real, excluir `IDEXTTRANSF IS NOT NULL OR CODCAIXATRANSF IS NOT NULL` (mantendo taxas de cartão `ETAXACARTAO='T'` como saída real!). Saldo compensado = `COMPENSADO='T'`; não compensado = `COALESCE(COMPENSADO,'F')<>'T'`. Não usar `FCAIXA.SALDOINSTANTANEO`! | `ver_caixa` *(🚫 Vendedor bloqueado)* | `✅ Validada` |
| **Quebra / Conferência de Caixa PDV** | `FSESSAOCAIXA` + `FSESSAOCAIXAFECHAMENTO` | **Opcional** (nem todo cliente usa): consultar só quando perguntarem explicitamente sobre turno/fechamento/quebra; se vazio, responder via `FEXTRATO` | `ver_caixa` *(🚫 Vendedor bloqueado)* | `✅ Validada` |
| **Propriedades Rurais de Clientes** | `FPROPRIEDADE` + `FCFO` (+ `TMOV.ID_PROP`) | Clientes que utilizam cadastro de propriedades vinculam `FPROPRIEDADE.CODCFO = FCFO.CODCFO` e opcionalmente `TMOV.ID_PROP = FPROPRIEDADE.ID_PROP` | Todos | `✅ Validada` |

---

## 1. Regras Globais do ERP TGA & Firebird 5.0

1. **Empresa Única (`GEMPRESA`) vs. Filiais (`GFILIAL` / `CODFILIAL`) — `✅ Validada`:**
   - O sistema TGA utiliza **sempre apenas 1 cadastro de empresa (`GEMPRESA`)**.
   - O que varia entre unidades/lojas nos processos (vendas, estoque, financeiro, caixa) é a **filial (`GFILIAL`)** através da FK **`CODFILIAL`** nas tabelas operacionais (ex.: filial 1 → `TMOV.CODFILIAL = 1`; filial 2 → `TMOV.CODFILIAL = 2`).
   - **Governança:** `GEMPRESA` e `GFILIAL` ficam na **Zona Restrita (bloqueadas para a IA)**; na Análise Avançada, a IA separa filiais diretamente pelo campo `CODFILIAL`.
2. **Taxonomia Oficial de Códigos de Movimento (`CODTMV`) & Sinal de Devoluções — `✅ Validada`:**
   - **`1.x.xx` — Compras / Entradas / Fornecedor:** `1.1.xx` Pedidos/Solicitações de compra · `1.2.xx` Entradas/Compras · `1.3.xx` Devoluções de compra para o fornecedor.
   - **`2.x.xx` — Operações com Cliente:** `2.1.xx` Orçamentos/Pré-Vendas · `2.2.xx` Vendas/Saídas/Emissão de NFs · `2.3.xx` Devoluções de vendas · `2.4.xx` Ordens de Serviço / Garantia.
   - **`4.xx.xx` — Estoque:** Ajuste de saldos / transferências de estoque.
   - **Anti-duplicidade:** nunca somar `2.2.%` genérico para faturamento (ex.: `2.2.03` Pedido gera `2.2.06` NF-e). Usar sempre `CODTMV IN (<codsVenda>)`.
   - **Sinal em devoluções (`2.3.xx` e `1.3.xx`):** no TGA, devoluções são gravadas com quantidades e valores **positivos** — ao combinar com vendas (`2.2.xx`) ou compras (`1.2.xx`), **sempre multiplicar por `-1`** via `IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1)`.
3. **Isolamento absoluto de Financeiro/Caixa para Vendedores — `✅ Validada`:**
   - Usuários com cargo **`vendedor`** (ou escopo individual) **jamais** podem acessar tabelas financeiras (`FLAN`, `FTIPODOC`, `FCCUSTO`, `FLANRATCCUSTO`) ou de caixa (`FEXTRATO`, `FEXTRATOLANC`, `FCAIXA`, `FFORMAPAG`, `FBANDEIRA`, `FSESSAOCAIXA`, `FSESSAOCAIXAFECHAMENTO`), nem possuem acesso ao modo Análise Avançada.
4. **Qualificação obrigatória de colunas:** sempre usar alias (`v.`, `i.`, `p.`). Exemplo crítico: `TMOV` e `TMOVITENS` **ambas** possuem `QUANTIDADE` — em joins, usar sempre `i.QUANTIDADE`.
5. **Nome do produto (`TPRODUTO`):** `NOMEFANTASIA` (`VARCHAR(80)`) é o **nome principal** (100% preenchido). `DESCRICAO` é `BLOB SUB_TYPE TEXT` opcional — nunca filtrar ou agrupar apenas por `p.DESCRICAO`; usar `p.NOMEFANTASIA` ou `COALESCE(p.NOMEFANTASIA, CAST(p.DESCRICAO AS VARCHAR(120)))`.
6. **Sintaxe obrigatória Firebird 5.0:**
   - Limite de linhas: `SELECT FIRST N ...` (jamais `LIMIT` ou `TOP`).
   - Busca textual case-insensitive: `CONTAINING` ou `UPPER(col) LIKE UPPER('%x%')` (jamais `ILIKE`).
   - Dia da semana: `EXTRACT(WEEKDAY FROM col)` → `0`=Domingo .. `6`=Sábado.
   - Datas relativas: `CURRENT_DATE`, `DATEADD(-30 DAY TO CURRENT_DATE)`.
   - `GROUP BY`: repetir a expressão ou usar posição (`GROUP BY 1, 2`), nunca alias.
   - Subconsultas: tabela derivada em `FROM (SELECT ...) t` (sem `WITH` no modo livre).
7. **Regras de segurança aplicadas em Backend + Agente:**
   - Transação estritamente `TraAccessMode.READ` + `SET STATEMENT TIMEOUT`.
   - Proibição de `SELECT *` e `alias.*` (mantendo `COUNT(*)`), comentários (`--`, `/* */`) e múltiplos comandos (`;`).
   - Whitelist estrita de tabelas por cargo + bloqueio global de credenciais (`SENHA*`, `PASSWORD*`, `LOGIN*`, `*APIKEY`, `TOKEN*`, `CERTIFICADOPFX`, `CHAVEBASIC`, `CHAVEDEVELOPER_KEY`, `CHAVEDIGITAL`), salários/RH, usuários e metadados `RDB$*`/`SEC$*`/`MON$*`.

---

## 2. Módulo 1 — Vendas, Orçamentos, Pagamentos e Conversão (8 tabelas liberadas)

### `TMOV` — Cabeçalho de Movimentações `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** Todos *(compras/entradas `1.1.*`/`1.2.*`/`1.3.*`/`4.*`: `admin`, `diretor` ou `ver_financeiro_pagar`)*
- **Tela no TGA:** Pedidos de Venda, Orçamentos, PDV, OS, NF-e, Devoluções, Compras e Ajustes de Estoque.
- **PK:** `IDMOV, CODEMPRESA` | **Total de colunas no banco:** 249
- **Joins homologados:** `CODCFO` → `FCFO` · `CODVEN1` / `CODVEN2` → `TVENDEDOR` · `CODCPG` → `TCONDPGTO` · `CODLOC` → `TLOCALEST` · `CODCCUSTO` → `FCCUSTO` · `IDSESSAO` → `FSESSAOCAIXA` · `ID_PROP` → `FPROPRIEDADE` · `CODDEPARTAMENTO` → `GDEPARTAMENTO`. *(FKs `CODFILIAL`→`GFILIAL`, `CODEMPRESA`→`GEMPRESA`, `CODTMV`→`TTIPOMOV`, `CODPORTADOR`→`FPORTADOR` [boletos], `CODRPR`→`TREP` existem no banco, mas ficam fora da whitelist da IA.)*
- **Filtros obrigatórios:** Vendas/Orçamentos válidos: `(STATUS IS NULL OR STATUS <> 'C') AND DATACANCELAMENTOMOV IS NULL AND CODTMV IN (...)`.
- **Colunas homologadas:**

| Coluna | Tipo | Significado / Valores | Regra de Uso |
| :--- | :--- | :--- | :--- |
| `IDMOV` | `INTEGER` | Identificador único do movimento | PK (com `CODEMPRESA`) |
| `CODFILIAL` | `SMALLINT` | **Filial emissora** (ex.: `1`, `2`) | Multi-unidade TGA |
| `CODEMPRESA` | `SMALLINT` | Empresa única (`1`) | PK composta |
| `CODLOC` | `VARCHAR(15)` | Local de estoque da movimentação | FK `TLOCALEST` |
| `CODTMV` | `VARCHAR(10)` | Código do tipo de movimento (`1.x`, `2.x`, `4.x`) | Filtrar conforme regra; sinal `-1` em `2.3.`/`1.3.` |
| `NUMEROMOV` | `VARCHAR(35)` | Número visível do documento/pedido/cupom | Exibição e busca |
| `DATAEMISSAO` / `DATASAIDA` | `DATE` | Data de emissão / data de saída ou entrada de devolução | Período padrão = `DATAEMISSAO` *(devoluções `2.3.` em comissão consideram também `DATASAIDA`)* |
| `HORARIOEMISSAO` | `TIMESTAMP` | Data e hora real de emissão (100% preenchida) | Usar para **horários de pico** |
| `VALORBRUTO` / `VALORLIQUIDO` | `NUMERIC(15,4)` | Valor antes de descontos / valor final efetivo | **Faturamento oficial = `VALORLIQUIDO`** |
| `VALORDESC` / `VALORDESCSERV` / `VALORDESCITENS` | `NUMERIC(15,4)` | Desconto cabeçalho / desconto serviços / soma descontos itens | Desconto total cabeçalho = `COALESCE(VALORDESC,0) + COALESCE(VALORDESCSERV,0)` |
| `VALORFRETE` / `VALORDESP` / `VALORTROCA` | `NUMERIC(15,4)` | Frete, despesas acessórias e valor de troca | Composição do movimento |
| `STATUS` | `VARCHAR(1)` | `'N'` Normal, `'F'` Faturado, `'P'` Parc. Quitado, `'Q'` Quitado, `'A'` A Faturar, **`'R'` Refaturado** (venda válida cujos `FLAN` foram refaturados com `'F'`), `'C'` Cancelado | `(STATUS IS NULL OR STATUS <> 'C')` |
| `DATACANCELAMENTOMOV` | `DATE` | Data do cancelamento (nula quando válido) | Sempre `IS NULL` |
| `STATUSPEDIDO` | `VARCHAR(1)` | `'D'` ou vazio (`''`/`NULL`) = Pendente, `'P'` = Parcialmente Atendido, `'A'` = Atendido | **Exclusivo de orçamentos/propostas.** Nunca filtrar em vendas (`2.2.03`), pois vendas quitadas (`STATUS='Q'`) costumam permanecer com `STATUSPEDIDO='D'` |
| `STATUS2` | `VARCHAR(1)` | Status de **Ordens de Serviço (O.S.)**: `'A'` Em Aberto, `'S'` Em Serviço, `'E'` Encerrado | Usar em análises de O.S. |
| `REGISTRADA` | `SMALLINT` | `NULL` não config., `1` aguardando registro, `2` venda registrada | Controle de registradora |
| `NFEFINALIDADEEMISSAO` | `SMALLINT` | `0`/`1` Normal, `2` Complementar, `3` Ajuste, `4` Devolução | Finalidade fiscal NF-e |
| `CODCFO` / `NOMECONSUMIDOR` | `VARCHAR` | Código do cliente (`FCFO`) / **nome real do comprador no balcão (`C00000`)** | Em vendas ao consumidor `C00000`, `NOMECONSUMIDOR` traz o nome digitado! |
| `CODVEN1` / `CODVEN2` / `PERCCOMISSAO` | `VARCHAR` / `NUMERIC` | Vendedores e % comissão no movimento | FKs `TVENDEDOR` |
| `CODCPG` / `CODCCUSTO` / `CODDEPARTAMENTO` | `VARCHAR` | Condição de pagamento, centro de custo e departamento | Fallback depto: se vazio, usar `TPRODUTO.CODDEPARTAMENTO` |
| `IDSESSAO` / `ID_PROP` / `NUMPARCELAS` | `INT` / `SMALLINT` | Sessão PDV, propriedade rural e nº de parcelas | Cruzamentos gerenciais |

- **Armadilhas / NÃO usar:** `DATAABERTURA`, `DATAENCERRAMENTO`, `HORASAIDA` (praticamente vazias no TGA); `QUANTIDADE` (ambígua com `TMOVITENS.QUANTIDADE`).

---

### `TMOVITENS` — Itens de Cada Movimento `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** Todos *(colunas `CUSTOMEDIO` e `CUSTOUNITARIO`: somente `admin` e `diretor`)*
- **PK:** `IDMOV, NSEQ, CODEMPRESA` | **Total de colunas no banco:** 149
- **Joins homologados:** `IDMOV` → `TMOV` · `CODPRD` → `TPRODUTO` · `IDPROMOCAO` → `TPROMOCAO` · `CODVEN1` → `TVENDEDOR` · `CODDEPARTAMENTO` → `GDEPARTAMENTO`.
- **Colunas homologadas:**

| Coluna | Tipo | Significado / Valores | Regra de Uso |
| :--- | :--- | :--- | :--- |
| `IDMOV` / `NSEQ` / `CODEMPRESA` | `INT` / `INT` / `SMALLINT` | Movimento pai, sequência do item e empresa | Sempre `JOIN TMOV` com filtros válidos |
| `CODPRD` / `DESCRICAO` / `CODUND` | `VARCHAR` | Produto (FK `TPRODUTO`), nome gravado na venda (`VARCHAR 100`) e unidade | Seguro para `GROUP BY` |
| `QUANTIDADE` / `PRECOUNITARIO` | `NUMERIC(18,6)` | Quantidade e preço unitário praticado | **Sempre qualificar `i.QUANTIDADE`** (sinal `-1` em `2.3.`/`1.3.`) |
| `VALORTOTALITEM` | `NUMERIC(15,4)` | Valor **bruto** do item (`QUANTIDADE * PRECOUNITARIO`) | Fórmula líquida abaixo |
| `VALORDESC` / `RATEIODESC` / `RATEIODESCSERV` | `NUMERIC(15,4)` | Desconto no item / rateio desconto cabeçalho / rateio desc. serviço | Abater de `VALORTOTALITEM` |
| `VALORDESP` / `RATEIODESP` / `RATEIOSEGURO` / `RATEIOFRETE` | `NUMERIC(15,4)` | Despesas, seguro e frete rateados ao item | Somar na receita líquida completa do TGA |
| `STATUS` | `VARCHAR(1)` | `'D'` Normal, `'P'` Parcialmente Atendido, `'A'` Atendido | Status do item |
| `DATAEMISSAO` / `DATAHORAINCLUSAO` | `TIMESTAMP` | Data/hora de emissão e inclusão do item | Preferir `TMOV.DATAEMISSAO` para filtro |
| `IDPROMOCAO` | `INTEGER` | Promoção aplicada (`NULL` ou **`0`** = preço normal!) | **Sempre `COALESCE(i.IDPROMOCAO, 0) > 0`** (nunca `IS NOT NULL`) |
| `CODVEN1` / `PERCCOM1` / `CODDEPARTAMENTO` | `VARCHAR` / `NUMERIC` | Vendedor por item, % comissão do item (1ª prioridade TGA) e departamento | Usar `i.CODVEN1` quando vendedor for por item |
| `CUSTOMEDIO` / `CUSTOUNITARIO` | `NUMERIC(15,4)` | Custo histórico no momento da venda | **RBAC: somente `admin`/`diretor`** *(padrão TGA = `CUSTOUNITARIO`)* |

- **Armadilhas / NÃO usar:** `VALORLIQUIDO` e `MARGEMLUCRO` (0% preenchidas / zeradas no TGA).

---

### Demais Tabelas Comerciais (`TCONDPGTO`, `TPROMOCAO`, `TMOVPAGTO`, `TPAGTO`, `TMOVREL`, `TMOVITENSREL`)
| Tabela | PK | Colunas Homologadas | Papel / Joins | Status |
| :--- | :--- | :--- | :--- | :---: |
| `TCONDPGTO` | `CODCONDPGTO, CODEMPRESA` | `CODCONDPGTO`, `CODEMPRESA`, `NOME`, `AVISTA` (`'T'`=À vista, `'F'`=A prazo), `QUANTASVEZES1`, `PRAZO1`, `CODFORMA`, `COMISSAO1`, `COMISSAO2`, `INATIVO` | Condições de pagamento (`TMOV.CODCPG`) | `✅ Validada` |
| `TPROMOCAO` | `IDPROMOCAO, CODEMPRESA` | `IDPROMOCAO`, `CODEMPRESA`, `DESCRICAO`, `TIPO` (`'P'`/`'V'`), `VALOR`, `DTA_INICIO`, `DTA_TERMINIO`, `CODGRUPO`, `CODFAB`, `COMISSAO`, `INATIVO` | Promoções (`TMOVITENS.IDPROMOCAO > 0`) | `✅ Validada` |
| `TMOVPAGTO` | `IDPAGTO, CODEMPRESA, IDMOV` | `IDMOV`, `IDPAGTO`, `CODEMPRESA` | Vínculo `TMOV` ↔ `TPAGTO` *(opcional; nem todo cliente usa)* | `⏳ Pendente` |
| `TPAGTO` | `IDPAGTO, CODEMPRESA` | `IDPAGTO`, `CODEMPRESA`, `CODFORMA`, `CODCPG`, `CODCAIXA`, `VALOR`, `DATAEMISSAO`, `DATAVENCIMENTO`, `QTDPARCELAS`, `BAIXADO`, `DEBITOCREDITO`, `IDLAN` | Meios de pagamento da venda *(opcional)* | `⏳ Pendente` |
| `TMOVREL` | `IDMOVORIGEM, IDMOVDESTINO, CODEMPRESA` | `IDMOVORIGEM`, `IDMOVDESTINO`, `CODEMPRESA` | Rastreabilidade cabeçalho origem→destino (8,5k regs na R3) | `✅ Validada` |
| `TMOVITENSREL` | `IDMOVORIGEM, NSEQORIGEM, IDMOVDESTINO, NSEQDESTINO, CODEMPRESA` | `IDMOVORIGEM`, `NSEQORIGEM`, `IDMOVDESTINO`, `NSEQDESTINO`, `CODEMPRESA`, `QUANTIDADE`, `ITEMAGRUPADO`, `QUANTIDADEOK` | Rastreabilidade **item a item** entre movimentos (33k regs na R3) | `✅ Validada` |

---

## 3. Módulo 2 — Produtos, Classificações, Estoque e Custos (9 tabelas)

### `TPRODUTO` — Cadastro de Produtos e Serviços `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** Todos *(colunas de custo/margem/ponto de equilíbrio: somente `admin` e `diretor`)*
- **PK:** `CODPRD, CODEMPRESA` | **Total de colunas no banco:** 221
- **Filtro padrão de estoque oficial TGA:** `P.CODPRDPRINCIPAL IS NULL AND P.TIPO = 'P' AND COALESCE(P.INATIVO, 'F') <> 'T'` *(+ `COALESCE(P.NAOESTOCAVEL, 'F') <> 'T'` se ignorar não estocáveis)*.
- **Joins homologados:** `CODGRUPO` → `TGRUPO` · `CODFAB` → `TFAB` · `CODTIP` → `TTIPOPROD(CODTIPO)` · `CODDEPARTAMENTO` → `GDEPARTAMENTO` · `CODPRDPRINCIPAL` → `TPRODUTO(CODPRD)`.
- **Colunas homologadas:**

| Coluna | Tipo | Significado / Valores | Regra de Uso |
| :--- | :--- | :--- | :--- |
| `CODPRD` / `CODIGOREDUZIDO` | `VARCHAR(30)` / `INT` | Código principal e código reduzido | PK (`CODPRD, CODEMPRESA`) |
| `CODPRDPRINCIPAL` / `QTDEMBALAGEM` | `VARCHAR(30)` / `NUMERIC` | Produto pai (se fracionado) e fator de embalagem | **Usar `CODPRDPRINCIPAL IS NULL` em somas de estoque para não duplicar fracionados!** |
| `NOMEFANTASIA` | `VARCHAR(80)` | **Nome principal do produto (100% preenchido)** | Usar sempre para exibição, busca (`CONTAINING`) e `GROUP BY` |
| `DESCRICAO` | `BLOB SUB_TYPE TEXT` | Descrição longa opcional (quase sempre nula) | Usar só em fallback `CAST(p.DESCRICAO AS VARCHAR(120))` |
| `CODBARRAS` / `NUMNOFABRIC` / `NUMNOFABRIC2` / `NUMNOFABRIC3` / `NUMERONOCFO` | `VARCHAR` | EAN/GTIN, referências do fabricante (1/2/3) e referência do fornecedor | Excelente para busca de peças/códigos |
| `UNIDADE` / `TIPO` / `INATIVO` / `NAOESTOCAVEL` / `NAOCOMISSIONADO` | `VARCHAR` | `TIPO`: `'P'` Produto, `'S'` Serviço · `INATIVO`/`NAOESTOCAVEL`/`NAOCOMISSIONADO`: `'T'`/`'F'` | Estoque = `TIPO='P'`; Comissão = `COALESCE(NAOCOMISSIONADO,'F')='F'` |
| `PRECO1`..`PRECO5` / `DATABASEPRECO1`..`5` | `NUMERIC(15,4)` / `DATE` | Tabelas de preço de venda 1..5 e **data real da última alteração** do respectivo preço | Respeitar a tabela comercial configurada para cada empresa (`PRECO1` ou `PRECO2` — ex.: algumas distribuidoras configuram `PRECO1` para vendas especiais a preço de custo e `PRECO2` como tabela comercial principal); usar `DATABASEPRECO1`/`DATABASEPRECO2` (nunca `DTULTIMOREAJUSTE`) |
| `SALDOGERALFISICO` / `SALDOGERALFISICO2` | `NUMERIC(15,4)` | Saldo geral físico / fiscal consolidado (0 divergências vs. `TPRODSALDO` na R3) | Estoque geral rápido; usar `TPRODSALDO` por filial/local |
| `ESTOQUEMINIMO` / `ESTOQUEMAXIMO` / `DTULTIMAVENDA` / `DTULTIMACOMPRA` | `NUMERIC` / `DATE` | Reposição e datas de última movimentação | Giro / produtos parados |
| `CODGRUPO` / `CODFAB` / `CODTIP` / `CODDEPARTAMENTO` / `PERCENTCOMISSAO` | `VARCHAR` / `NUMERIC` | Classificações mercadológicas e % comissão no produto | Joins com tabelas de classificação |
| `CUSTOUNITARIO` / `CUSTOMEDIO` / `ULTPRECOCOMPRA` / `CUSTOREPOSICAOA` / `MARGEMBRUTALUCRO` / `PONTOEQ` | `NUMERIC(15,4)` | `ULTPRECOCOMPRA` = preço da NF; `CUSTOUNITARIO` = NF + rateio frete/impostos (padrão oficial TGA); `PONTOEQ` = `CUSTOUNITARIO` + custos variáveis | **RBAC: somente `admin`/`diretor`** *(base oficial do Resumo de Lucro Bruto = `p.CUSTOUNITARIO`)* |

---

### `TPRODSALDO` — Saldos de Estoque por Local `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** Todos *(colunas de custo: somente `admin` e `diretor`)*
- **PK:** `CODPRD, CODLOC, CODFILIAL, CODEMPRESA` | **Total de colunas no banco:** 28
- **Regra TGA (`✅ Validada`):** `SALDOFISICO1` (físico principal) e `SALDOFISICO2` (fiscal) são os **2 saldos padrão**. `SALDOFISICO3`..`SALDOFISICO10` ficam abertos para customização por cliente — usar apenas os 2 primeiros salvo configuração específica.
- **Colunas homologadas:** `CODPRD`, `CODEMPRESA`, `CODFILIAL`, `CODLOC` (FK `TLOCALEST`), `SALDOFISICO1`, `SALDOFISICO2`, `DATAMOVIMENTO`, `DTULTIMACOMPRA` *(+ `CUSTOUNITARIO`, `CUSTOMEDIO`, `ULTPRECOCOMPRA` para `admin`/`diretor`)*.

---

### Tabelas de Classificação, Locais, Fornecedores e Histórico de Custo
| Tabela | RBAC | PK | Colunas Homologadas | Papel no TGA | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `TGRUPO` | Todos | `CODGRUPO, CODEMPRESA` | `CODGRUPO`, `CODEMPRESA`, `DESCRICAO`, `CODTIPOPROD`, `COMISSAO`, `INATIVO` | Grupos/categorias de produtos | `✅ Validada` |
| `TFAB` | Todos | `CODFAB, CODEMPRESA` | `CODFAB`, `CODEMPRESA`, `NOME`, `CIDADE`, `CODETD`, `INATIVO` | Fabricantes / marcas | `✅ Validada` |
| `TTIPOPROD` | Todos | `CODTIPO, CODEMPRESA` | `CODTIPO`, `CODEMPRESA`, `DESCRICAO`, `COMISSAO`, `INATIVO` | Tipos de produto | `✅ Validada` |
| `GDEPARTAMENTO` | Todos | `CODDEPARTAMENTO, CODEMPRESA` | `CODDEPARTAMENTO`, `CODEMPRESA`, `CODFILIAL`, `NOME`, `INATIVO` | Departamentos | `✅ Validada` |
| `TLOCALEST` | Todos | `CODLOC, CODFILIAL, CODEMPRESA` | `CODLOC`, `CODFILIAL`, `CODEMPRESA`, `NOME`, `INATIVO` | Locais / depósitos de estoque | `✅ Validada` |
| `TPRODCFO` | **`admin`, `diretor`** | `CODPRD, CODCFO, CODEMPRESA` | `CODPRD`, `CODCFO`, `CODEMPRESA`, `ULTPRECO`, `DATAULTCOMPRA`, `VALORULTCOMPRA`, `QTD`, `CODNOFORNEC` | Fornecedores do produto + última compra | `✅ Validada` |
| `TPRODCUSTOHIST` | **`admin`, `diretor`** | *(sem PK)* | `CODPRD`, `CODEMPRESA`, `CODFILIAL`, `CUSTO` (`'CUSTOMEDIO'\|'CUSTOUNITARIO'\|'ULTPRECOCOMPRA'`), `VALORANTERIOR`, `NOVOVALOR`, `DATAALTERACAO`, `IDMOV` | Histórico de variações de custo | `✅ Validada` |
| `TPLANILHAPRECO` | **`admin`, `diretor`** | `CODPRD, CODFILIAL, CODEMPRESA` | `CODPRD`, `CODEMPRESA`, `CODFILIAL`, `PRECOUNITARIO` (preço NF), `IPI`, `FRETE`, `OUTRASDESPESAS`, `ICMS_ST`, `CUSTOAQUISICAO`, `TOTALCUSTOVAR`, `PONTOEQ1`..`5`, `MARGEMLUCRO`, `TAXAMARCACAO`, `PRECOVENDA1`..`5` | Tela de Formação de Preço de Venda (`PRECOVENDA1 = PONTOEQ1 * TAXAMARCACAO`) | `✅ Validada` |

---

## 4. Módulo 3 — Clientes, Cidades, Propriedades e Vendedores (6 tabelas)

### `FCFO` — Clientes e Fornecedores `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** Todos
- **PK:** `CODCFO, CODEMPRESA` | **Total de colunas no banco:** 193
- **Joins homologados:** `IDCIDADE` → `GCIDADE(IDCIDADE)` · `CODTIPOCFO` → `FTIPOCFO` · `CODREGIAO` → `FREGIAOENTREGA` · `CODVEN` → `TVENDEDOR` · `CODCONCEITO` → `FCONCEITOS` · `FPROPRIEDADE.CODCFO` → `FCFO.CODCFO`.
- **Colunas homologadas:** `CODCFO`, `CODEMPRESA`, `NOME`, `NOMEFANTASIA`, `CGCCFO`, `PESSOAFISJUR` (`'F'`/`'J'`), `TIPO` (`'C'`/`'F'`/`'A'`), `ATIVO` (`'T'`/`'F'`), `CIDADE`, `IDCIDADE` (FK `GCIDADE`), `CODETD` (sigla UF), `BAIRRO`, `TELEFONE`, `TELEFONE2`, `LIMITECREDITO`, `DATACRIACAO`, `DATAULTVENDA`, `CODTIPOCFO`, `CODREGIAO`, `CODVEN`, `CODCONCEITO` (FK `FCONCEITOS`).
- **Armadilhas / NÃO usar (`✅ Validada`):** `FCFO.VALOREMABERTO` (fica sempre `0.00` em produção — calcular títulos em aberto diretamente na `FLAN`); `NOMEFANTASIA` frequentemente vem como string vazia `''` (não `NULL`) → usar sempre **`COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME)`**.
- **Colunas bloqueadas:** `RENDACONJUGE`, `CPFCONJUGE`, `RGCONJUGE`.

### Tabelas Auxiliares de Clientes e Vendedores
| Tabela | RBAC | PK | Colunas Homologadas | Regra / Colunas Bloqueadas | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `GCIDADE` | Todos | `IDCIDADE` | `IDCIDADE`, `CIDADE`, `CODETD` (UF), `CEP`, `CODIGOIBGE` | Join com `FCFO.IDCIDADE`, `FPROPRIEDADE.IDCIDADE` | `✅ Validada` |
| `FPROPRIEDADE` | Todos | `ID_PROP, CODEMPRESA` | `ID_PROP`, `CODEMPRESA`, `CODCFO`, `NOME`, `LOCALIZACAO`, `REGIAO`, `CIDADE`, `IDCIDADE`, `CODETD`, `INSCRIESTADUAL`, `CADINCRA`, `MATRICULA`, `AREATOTAL`, `AREAPLANTIO`, `AREAPASTAGEM`, `AREARESERVA`, `CODVEN`, `INATIVO` | Propriedades rurais de clientes (`FCFO` / `TMOV.ID_PROP`) | `✅ Validada` |
| `FTIPOCFO` | Todos | `CODTIPOCFO, CODEMPRESA` | `CODTIPOCFO`, `CODEMPRESA`, `DESCRICAO`, `INATIVO` | Categorias/tipos de cliente | `✅ Validada` |
| `FREGIAOENTREGA` | Todos | `CODREGIAO, CODEMPRESA` | `CODREGIAO`, `CODEMPRESA`, `DESCRICAO`, `INATIVO` | Regiões de entrega (`FCFO.CODREGIAO`) | `✅ Validada` |
| `FCONCEITOS` | Todos | `CODCONCEITO, CODEMPRESA` | `CODCONCEITO`, `CODEMPRESA`, `DESCRICAO`, `BLOQVENDA` (`'T'`=bloqueia venda a prazo, `'F'`=liberado) | Conceito/bloqueio comercial de clientes (`FCFO.CODCONCEITO`) | `✅ Validada` |
| `TVENDEDOR` | Todos | `CODVEN, CODEMPRESA` | `CODVEN`, `CODEMPRESA`, `NOME`, `CARGO`, `CODFILIAL`, `COMISSAO1`, `COMISSAO2`, `INATIVO` | **Bloqueadas:** `SENHA*`, `SALARIO`, `CARTEIRATRABALHO`, `NUMEROPIS`, `RESERVISTA` | `✅ Validada` |

---

## 5. Módulo 4 — Financeiro e Centros de Custo (4 tabelas)

> **Regra RBAC (`✅ Validada`):** **Vendedores (`vendedor`) NÃO têm acesso a nenhuma tabela deste módulo.**

### `FLAN` — Lançamentos Financeiros (Contas a Pagar e Receber) `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** `ver_financeiro_receber` / `ver_financeiro_pagar` *(🚫 Vendedor bloqueado; sem `ver_financeiro_pagar`, exige obrigatoriamente `PAGREC = 'R'`)*
- **PK:** `IDLAN, CODEMPRESA` | **Total de colunas no banco:** 131
- **Regras críticas homologadas no relatório oficial do TGA (`✅ Validada`):**
  - **Vínculo com `TMOV`:** `FLAN.IDMOV` liga o título ao movimento de origem em `TMOV.IDMOV`.
  - **Filtros oficiais padrão de títulos válidos:**
    - `STATUSLAN = 'A'` para em aberto *(ou `STATUSLAN NOT IN ('C', 'F')` em análises gerais — `'F'` é refaturado que gerou novo título)*.
    - `(INATIVO = 'F' OR INATIVO IS NULL)`
    - `COALESCE(DESCONTADO, 'F') = 'F'` *(exclui duplicatas descontadas em banco)*
    - `(NUMEROCHEQUE IS NULL OR TRIM(NUMEROCHEQUE) = '')` *(exclui títulos com cheque vinculado no aberto padrão)*
    - `COALESCE(FTIPODOC.CLASSIFICACAO, '') NOT IN ('P', 'V')` *(exclui Previsões e Vale Compra — mais genérico e seguro que `CODTDO <> 'PRE'`!)*
  - **Armadilha:** **NÃO usar `FLAN.VLR_SALDO`** (fica `0.00` em `DP`/`BO` abertos); calcular valor original em aberto com `COALESCE(VALORORIGINAL - COALESCE(VALORBAIXADO, 0), VALORORIGINAL)`.
  - **Juros/Multa:** em títulos abertos vencidos, o TGA calcula dinamicamente usando `JUROSDIA`, `PERCMULTA` e carências em `FTIPODOC`; em títulos baixados, ficam gravados em `VALORJUROS` e `VALORMULTA`.
- **Colunas homologadas:** `IDLAN`, `CODEMPRESA`, `CODFILIAL`, `IDMOV`, `PAGREC` (`'R'`/`'P'`), `CODCFO`, `CODTDO` (FK `FTIPODOC`), `CODPORT` *(portador de boleto)*, `CODFORMA`, `CODCAIXA`, `CODVEN`, `CCUSTO` (FK `FCCUSTO`), `CODDEPARTAMENTO`, `NUMERODOCUMENTO`, `PARCELA`, `NUMEROCHEQUE`, `DATAEMISSAO`, `DATAVENCIMENTO`, `DATABAIXA`, `VALORORIGINAL`, `VALORBAIXADO`, `VALORJUROS`, `VALORMULTA`, `VALORDESCONTO`, `JUROSDIA`, `PERCMULTA`, `DESCONTADO`, `INATIVO`, `STATUSLAN` (`'A'`, `'B'`, `'C'`, `'F'`), `HISTORICO`.

### Tabelas Financeiras Auxiliares `✅ Validada`
| Tabela | RBAC | PK | Colunas Homologadas | Regra / Observação |
| :--- | :--- | :--- | :--- | :--- |
| `FTIPODOC` | Financeiro *(🚫 Vendedor)* | `CODTIPODOC, CODEMPRESA` | `CODTIPODOC`, `CODEMPRESA`, `DESCRICAO`, `PAGREC`, `CLASSIFICACAO` (**`'N'` Normal, `'P'` Previsão, `'V'` Vale Compra, `'A'` Adiantamento, `'D'` Devolução/Crédito**), `PERCJUROS`, `CARENCIAJUROS`, `CARENCIAMULTA`, `INATIVO` | Sempre fazer `LEFT JOIN` para excluir `CLASSIFICACAO IN ('P','V')` por padrão |
| `FCCUSTO` | Financeiro *(🚫 Vendedor)* | `COD, CODEMPRESA` | `COD`, `CODEMPRESA`, `DESCRICAO`, `TIPO` (`'C'`/`'D'`), `FIXOOUVARIAVEL` (`'F'`/`'V'`), `CLASSIFICACAO` (`'R'`/`'D'`/`'I'`/`'O'`), `TIPOLANC` (`'A'`/`'S'`), `INATIVO` | Plano de contas gerencial / centros de custo |
| `FLANRATCCUSTO` | Financeiro *(🚫 Vendedor; sem pagar: `DC = 'C'`)* | *(sem PK)* | `CODEMPRESA`, `IDLAN`, `CCUSTO`, `ORIGEM` (`'L'` FLAN, `'E'` FEXTRATO, `'M'` TMOV), `DATA`, `VALOR`, `DC` (`'C'`/`'D'`), `EFETIVADO`, `INATIVO`, `HISTORICO` | **OBRIGATÓRIO:** filtrar `INATIVO = 'F'` e **APENAS 1 `ORIGEM`** (`'E'` com `EFETIVADO='T'` caixa, `'L'` títulos ou `'M'` movimentos) — misturar triplica os valores! |

---

## 6. Módulo 5 — Caixa, Extratos, Bandeiras e Sessões PDV (7 tabelas)

> **Regra RBAC (`✅ Validada`):** **Vendedores (`vendedor`) NÃO têm acesso a nenhuma tabela deste módulo.**

### `FEXTRATO` — Extrato de Caixa e Bancos (Fonte Primária de Caixa) `✅ Validada`
- **Acesso IA:** `LIBERADA` | **RBAC:** `ver_caixa` *(🚫 Vendedor bloqueado; sem `ver_financeiro_pagar`, exige obrigatoriamente `TIPO = 'D'`)*
- **Regras oficiais homologadas no relatório de Extrato do TGA (`✅ Validada`):**
  - **Fonte primária de caixa:** maior parte dos clientes controla caixa exclusivamente via `FEXTRATO`.
  - **Filtro válido:** `(C.INATIVO IS NULL OR C.INATIVO = 'F') AND E.DATACANCELAMENTO IS NULL`. **NÃO filtrar `DATAESTORNO IS NULL`** — no TGA, `DATAESTORNO` é gravado em transferências legítimas de liquidação de cartão entre caixas (ex.: Caixa Cartão → Banco), e o extrato oficial do TGA inclui esses registros!
  - **Sinal de `VALOR`:** `'D'` (Entrada) é **positivo**; `'S'` (Saída) e `'T'` (Transferência) são **negativos**. Usar `ABS(VALOR)` para exibir/ordenar saídas positivas e `SUM(VALOR)` direto para saldo líquido.
  - **Compensado vs. Não Compensado (`COMPENSADO = 'T'` vs. `'F'`):**
    - Total Créditos = `SUM(CASE WHEN VALOR >= 0 THEN VALOR ELSE 0 END)` · Total Débitos = `SUM(CASE WHEN VALOR < 0 THEN ABS(VALOR) ELSE 0 END)` (ambos incluem não compensados).
    - Saldo efetivo compensado = `SUM(CASE WHEN COMPENSADO = 'T' THEN VALOR ELSE 0 END)` · Não Compensado = `SUM(CASE WHEN COALESCE(COMPENSADO,'F') <> 'T' THEN VALOR ELSE 0 END)`.
  - **Saldo do período vs. Saldo acumulado da conta:**
    - Movimento do período (*Ignora Saldo Inicial*): `SUM(E.VALOR)` entre `DATA_INICIO` e `DATA_FIM`.
    - Saldo acumulado da conta até `DATA_FIM`: `COALESCE(C.SALDOINICIAL, 0) + SUM(E.VALOR)` com `E.DATA <= DATA_FIM` (saldo anterior = `E.DATA < DATA_INICIO`).
  - **Transferências internas entre caixas/bancos (`IDEXTTRANSF` / `CODCAIXATRANSF`) — `✅ Validada`:** transferências entre contas (ex.: `03 Caixa Cartão` → `06 Banco`) gravam pares simétricos (`TIPO='S'` negativo + `TIPO='D'` positivo) ligados por `IDEXTTRANSF`. Em análises de fluxo real de entradas/saídas (`#18`), filtrar `IDEXTTRANSF IS NULL AND CODCAIXATRANSF IS NULL` para evitar dupla contagem — mantendo `ETAXACARTAO = 'T'` contabilizada separadamente como despesa real de taxa de cartão!
- **PK:** `IDEXTRATO, CODEMPRESA` | **Total de colunas no banco:** 81
- **Colunas homologadas:** `IDEXTRATO`, `CODEMPRESA`, `CODFILIAL`, `CODCAIXA` (FK `FCAIXA`), `CODFORMA` (FK `FFORMAPAG`), `CODBANDEIRA` (FK `FBANDEIRA`), `CODCFO` (FK `FCFO`), `CCUSTO` (FK `FCCUSTO`), `CODDEPARTAMENTO`, `IDSESSAO` (FK `FSESSAOCAIXA`), `TIPO` (`'D'`/`'S'`/`'T'`), `DATA`, `DATACOMPENSACAO`, `DATAVENCIMENTO`, `DATADIGITACAO`, `DATACANCELAMENTO`, `VALOR` *(sinalado)*, `ETAXACARTAO` (`'T'`/`'F'`), `COMPENSADO` (`'T'`/`'F'`), `IDEXTTRANSF`, `CODCAIXATRANSF`, `ECHEQUE`, `PREDATADO`, `NUMEROCHEQUE`, `HISTORICO`.

### Tabelas de Caixa e PDV
| Tabela | RBAC | PK | Colunas Homologadas | Regra / Segurança | Status |
| :--- | :--- | :--- | :--- | :--- | :---: |
| `FEXTRATOLANC` | `ver_caixa` + Financeiro *(🚫 Vendedor)* | `IDEXTRATO, IDLAN, CODEMPRESA` | `IDEXTRATO` (FK `FEXTRATO`), `IDLAN` (FK `FLAN`), `CODEMPRESA` | Ponte exata extrato ↔ títulos baixados (18,6k regs na R3; `IIF(FLAN.PAGREC='P', E.VALOR*-1, E.VALOR)`) | `✅ Validada` |
| `FCAIXA` | `ver_caixa` *(🚫 Vendedor)* | `CODCAIXA, CODEMPRESA` | `CODCAIXA`, `CODEMPRESA`, `DESCRICAO`, `CLASSIFICACAO` (`'B'` Banco, `'C'` Caixa), `SALDOINICIAL`, `LIMITE`, `INATIVO` | **NÃO usar `SALDOINSTANTANEO`** (fica `0.00` em produção — calcular saldo via `FEXTRATO`) | `✅ Validada` |
| `FFORMAPAG` | `ver_caixa` *(🚫 Vendedor)* | `CODFORMA, CODEMPRESA` | `CODFORMA`, `CODEMPRESA`, `DESCRICAO`, `TIPOFORMAPAG`, `TAXAADMIN`, `QTDMAXPARCELA`, `INATIVO` | **Bloqueadas:** `CHAVEBASIC`, `CHAVEDEVELOPER_KEY`, `APICLIENT_ID`, `APICLIENT_SECRET`, `APICERTIFICADO*`, `SENHA*` | `✅ Validada` |
| `FBANDEIRA` | `ver_caixa` *(🚫 Vendedor)* | `CODBANDEIRA` | `CODBANDEIRA`, `DESCRICAO`, `INATIVO` | Bandeiras de cartão | `✅ Validada` |
| `FSESSAOCAIXA` | `ver_caixa` *(🚫 Vendedor)* | `IDSESSAO, CODEMPRESA` | `IDSESSAO`, `CODEMPRESA`, `CODCAIXA`, `CODFILIAL`, `NUMEROCAIXA`, `DATAHORAABERTURA`, `DATAHORAFECHAMENTO`, `SALDOINICIAL`, `SALDOBAIXADORECEBIDO`, `SALDOBAIXADOPAGO`, `SUPRIMENTOFINAL` | **Opcional:** nem todo cliente usa; consultar só para abertura/fechamento de turno. Sem pagar, `SALDOBAIXADOPAGO` bloqueada | `✅ Validada` |
| `FSESSAOCAIXAFECHAMENTO` | `ver_caixa` *(🚫 Vendedor)* | `IDSESSAO, CODEMPRESA, CODFORMA` | `IDSESSAO`, `CODEMPRESA`, `CODFORMA`, `VALORCALCULADO`, `VALORINFORMADO`, `DIFERENCA`, `SALDO` | **Opcional:** conferência/quebra de caixa PDV; se vazio, usar `FEXTRATO` | `✅ Validada` |

---

## 7. Receitas SQL Homologadas (Firebird 5.0 — Testadas em Escala Real na R3)

### 7.1. Estoque Geral com Custo Unitário (Padrão TGA) *(Somente `admin` / `diretor`)*
```sql
SELECT FIRST 20
  COALESCE(g.DESCRICAO, 'SEM GRUPO') AS GRUPO,
  COUNT(p.CODPRD) AS QTD_PRODUTOS,
  SUM(COALESCE(p.SALDOGERALFISICO, 0)) AS TOTAL_ESTOQUE,
  SUM(COALESCE(p.SALDOGERALFISICO, 0) * COALESCE(p.CUSTOUNITARIO, 0)) AS VALOR_CUSTO_UNITARIO,
  SUM(COALESCE(p.SALDOGERALFISICO, 0) * COALESCE(p.CUSTOMEDIO, 0)) AS VALOR_CUSTO_MEDIO
FROM TPRODUTO p
LEFT JOIN TGRUPO g ON g.CODGRUPO = p.CODGRUPO AND g.CODEMPRESA = p.CODEMPRESA
WHERE p.CODPRDPRINCIPAL IS NULL
  AND p.TIPO = 'P'
  AND COALESCE(p.INATIVO, 'F') <> 'T'
GROUP BY 1
ORDER BY 4 DESC
```

### 7.2. Lucro Bruto, Margem (% s/ Venda) e Markup (% s/ Custo) *(Somente `admin` / `diretor`)*
```sql
SELECT FIRST 15
  p.CODPRD,
  p.NOMEFANTASIA AS PRODUTO,
  SUM(IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1) * i.QUANTIDADE) AS QTD,
  SUM(IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1) *
    (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0)
     + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0))
  ) AS VENDA_LIQUIDA,
  SUM(IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1) *
    (i.QUANTIDADE * COALESCE(NULLIF(i.CUSTOUNITARIO, 0), p.CUSTOUNITARIO, 0))
  ) AS CUSTO_UNITARIO_TOTAL
FROM TMOVITENS i
JOIN TMOV v ON v.IDMOV = i.IDMOV AND v.CODEMPRESA = i.CODEMPRESA
JOIN TPRODUTO p ON p.CODPRD = i.CODPRD AND p.CODEMPRESA = i.CODEMPRESA
WHERE v.CODTMV IN ('2.2.03')
  AND (v.STATUS IS NULL OR v.STATUS <> 'C')
  AND v.DATACANCELAMENTOMOV IS NULL
  AND v.VALORBRUTO > 0
GROUP BY 1, 2
ORDER BY 4 DESC
```

### 7.3. Horários de Pico de Vendas
```sql
SELECT FIRST 24
  EXTRACT(HOUR FROM v.HORARIOEMISSAO) AS HORA,
  COUNT(v.IDMOV) AS QTD_VENDAS,
  COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO
FROM TMOV v
WHERE v.CODTMV IN ('2.2.03')
  AND (v.STATUS IS NULL OR v.STATUS <> 'C')
  AND v.DATACANCELAMENTOMOV IS NULL
  AND v.HORARIOEMISSAO IS NOT NULL
GROUP BY 1
ORDER BY 3 DESC
```

### 7.4. Contas a Receber em Aberto (Filtros Oficiais TGA)
```sql
SELECT FIRST 20
  f.CODCFO,
  COALESCE(c.NOMEFANTASIA, c.NOME) AS CLIENTE,
  COUNT(f.IDLAN) AS QTD_TITULOS,
  SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)) AS TOTAL_ABERTO
FROM FLAN f
LEFT JOIN FCFO c ON c.CODCFO = f.CODCFO AND c.CODEMPRESA = f.CODEMPRESA
LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
WHERE f.PAGREC = 'R'
  AND f.STATUSLAN = 'A'
  AND (f.INATIVO = 'F' OR f.INATIVO IS NULL)
  AND COALESCE(f.DESCONTADO, 'F') = 'F'
  AND (f.NUMEROCHEQUE IS NULL OR TRIM(f.NUMEROCHEQUE) = '')
  AND COALESCE(td.CLASSIFICACAO, '') NOT IN ('P', 'V')
GROUP BY 1, 2
ORDER BY 4 DESC
```

### 7.5. Extrato de Caixa por Período (Compensado vs. Não Compensado)
```sql
SELECT FIRST 20
  e.CODCAIXA,
  COALESCE(c.DESCRICAO, e.CODCAIXA) AS CAIXA,
  SUM(CASE WHEN e.VALOR >= 0 THEN e.VALOR ELSE 0 END) AS TOTAL_CREDITOS,
  SUM(CASE WHEN e.VALOR < 0 THEN ABS(e.VALOR) ELSE 0 END) AS TOTAL_DEBITOS,
  SUM(CASE WHEN e.COMPENSADO = 'T' THEN e.VALOR ELSE 0 END) AS SALDO_COMPENSADO,
  SUM(CASE WHEN COALESCE(e.COMPENSADO, 'F') <> 'T' THEN e.VALOR ELSE 0 END) AS NAO_COMPENSADO
FROM FEXTRATO e
LEFT JOIN FCAIXA c ON c.CODCAIXA = e.CODCAIXA AND c.CODEMPRESA = e.CODEMPRESA
WHERE (c.INATIVO IS NULL OR c.INATIVO = 'F')
  AND e.DATACANCELAMENTO IS NULL
  AND e.DATA BETWEEN DATEADD(-30 DAY TO CURRENT_DATE) AND CURRENT_DATE
GROUP BY 1, 2
ORDER BY 3 DESC
```

---

## 8. Zona Restrita — Tabelas Internas do Sistema TGA (`🚫 Nunca Expor ao Cliente`)

> **Regra para o Antigravity / Dev:** estas tabelas pertencem ao **software TGA** (controle de acesso, licenciamento, parâmetros técnicos, integrações, logs e ReportBuilder), e **não** aos dados gerenciais do cliente. Nunca devem ser incluídas em `allowedTables` nem expostas em endpoints de usuário final. *(Nunca citar estes nomes no prompt enviado ao Gemini.)*

- **Configuração de Empresa, Filiais e Tipos de Movimento (`✅ Bloqueadas para a IA`):**
  - `GEMPRESA` *(1 registro único da empresa; contém `LOGINLIBERACAO`/`SENHALIBERACAO`)*.
  - `GFILIAL` *(cadastro técnico de filiais — 172 cols com certificados PFX, senhas NFSe, tokens API, caminhos de disco; processos identificam a filial via `CODFILIAL`)*.
  - `TTIPOMOV`, `TTIPOMOV2`, `TTIPOMOV3` *(atuam em conjunto 1:1 — parâmetros internos de tipos de movimento do ERP TGA; uso restrito às rotas internas do admin do app)*.
- **Usuários, Perfis e Permissões:** `GUSUARIOS`, `GPERFIL`, `GPERFILACESSO`, `GUSUPERFIL`, `GUSUPERMIS`, `GOPCOESACESSO`, `GLOGIN`, `GUSRFILIAL`, `GUSRSETOR`, `TUSRLOCEST`, `TUSRTMV`.
- **Licenciamento e Máquinas:** `GMAQUINASLIBERADAS`, `TMOBILEON_LICENCA`.
- **Parâmetros, Fórmulas e Integrações Internas:** `GPARAMETROS`, `CPARAM`, `GCONFIGINTEGRACAO`, `GCONFIGGRID`, `GCONSSQL`, `GFORMULAS`, `GDICREGRAVALIDACAO`, `GDICVAR`, `GDIVERSOS`, `GAUTOINC`, `GCAMPOSCOMPL`, `GACOESIMP`, `GACOESREL`, `GETIQUETA`, `GLEGENDA`, `GMSG`, `GSETOR`, `FIMPDOC`.
- **ReportBuilder (Dicionário Interno de Relatórios):** `RB_TABLE`, `RB_FIELD`, `RB_FOLDER`, `RB_ITEM`.
- **Parâmetros Técnicos de PDV e Mobilidade:** `TTIPOMOVCAMPOSIT`, `TTIPOMOVSERIE`, `TPDVCONFIG`, `TPDVTECLAS`, `TPDVACOES`, `TCONDPGTOFILIAL`, `TOPERESTOQUE`, `TCARTAO`, `TPRISMA`, `TPRATELEIRA`, `TPALM`, `TPALMLOG`, `TTICKET`, `TTICKETPROD`.
- **Logs, Auditoria e Históricos Técnicos / Exclusões:** `GAUDITORIA`, `FCFOLOG`, `FCFOHIST`, `FCFOHISTENVIOMSG`, `FLANHIST`, `TPRODLOG`, `TPRODHIST`, `TPRODHISTALT`, `TMOVITENSDEL`, `TITMINVENTARIODEL`, `TMOVIMG`, `TMOVCOMPL`, `TMOVITENSCOMPL`, `TMOTORISTA`.
- **Módulos Verticais Específicos:** `TCHECKLIST*` (5 tabelas), `TCLINICAREGRAENVIOMSG`, `TCLINICASTATUSAGENDAMENTO`.

---

## 9. Anexo — Outras Tabelas Populadas no `TGA.FDB` (Fora da Whitelist Hoje)

### 9.1. Candidatas Comerciais / Financeiras / Operacionais (Contexto do Projeto / Avaliação Futura)
| Domínio | Tabelas | Contexto Conhecido no TGA |
| :--- | :--- | :--- |
| **Financeiro** | `FPORTADOR` (`✅` **portadores/bancos para emissão de boletos**, ex.: Sicredi, ligados via `TMOV.CODPORTADOR` e `FLAN.CODPORT` — atenção: contém configs técnicas de remessa/API), `FFATURA`, `FBANCO`, `FEXTRATOTRANS`, `FRECONCIL`, `FRECONCILREL`, `FCONCEITOS` (`BLOQVENDA`), `FFORMAPAGTAXACARTAO`, `FTABELA1..3`, `FMOVPONTOS` | Boletos, faturas agrupadas, conciliação bancária, transferências, bloqueio de venda, taxas de cartão, pontos |
| **Comercial / OS / Comissões** | `TREP` (representantes — `TMOV.CODRPR`), `TCOMISSAOVENDFAB` (comissão por vendedor × fabricante), `TMOVSTATUSOS`, `TSTATUSOS`, `TMOTIVOS`, `TCAMPANHA`, `TPROMITEM`, `TPROMITEMFILIAL`, `TTABPRECO` (`COMISSAO`), `TPLANILHAPRECO`, `TREGRAPRECOQTD`, `TREGRACOMISSAO`, `TVENESPERA`, `TCOTACAO*` | Representantes, regras extras de comissão, OS, motivos, tabelas de preço, cotações |
| **Estoque / Lote / Grade** | `TPRODLOTE` (lotes/validade: `NUMEROLOTE`, `DATAFAB`, `DATAVENC`, `SALDOFISICO1`, `CUSTOUNITARIO`), `TITMGRD` + `TITMGRDPRODSALDO` + `TMOVITENSGRD` (grades de produto), `TINVENTARIO`, `TITMINVENTARIO`, `TINVENTARIOMOV`, `TPRODCOMPOS`, `TMOVITEMCOMPOS`, `TPRODSIMILAR`, `TPRODRELACIONADO`, `TCUSTOPRODUCAO`, `TCUSTOVARIAVEL` | Controle de lote/validade, grades cor/tamanho, inventários, kits/composição |
| **Logística / CRM** | `TTRANSP`, `TMOVTRANSP`, `TCARGA`, `TCARGAMOV`, `TEXPEDICAO`, `TEXPEDICAOITM`, `TREGIAO`, `TETDREGIAO`, `GETD`, `FCFOCONTATO`, `FCFOOBS`, `FTIPOCONTATO`, `FOBJETOS`, `TVEICULOS`, `GCOMPROMISSO`, `GAGENDACOMPROMISSO`, `GTIPOCOMPROMISSO` | Transportadoras, entregas/cargas, contatos, veículos/OS, agenda |

### 9.2. Tabelas Fiscais, Tributárias e de Referência Legal (Bloqueadas para a IA por Padrão)
`TNFE`, `TNFECFO`, `TITMNFECFO`, `TNFEINUTILIZACAO`, `TNFELOTE`, `TNFEMUNICIPAL`, `TMOVNFREFERENCIADA`, `TCTE*`, `TMDFE*`, `TDFE`, `TCLASSFISCAL`, `TIBPT`, `TCEST`, `TCFOP`, `TNATUREZA`, `TNATREC`, `TNBS`, `TTRBMOV`, `TTRBPRD`, `TTRBTMV`, `TTRIBUTO`, `TSTRIBUTARIA`, `TREGRATRIBUTACAOOPERACOES`, `TITEMNBSINDOPCCLASSTRIB`, `TCNAE`, `TCODIGOANP`, `TINDOP`, `TMODELODOC`, `TSERIE`, `TNUMSERIEFILIAL`, `TTIPOSERVICO`, `TPRODCFONFE`, `GCONTABILISTA`, `GLGPDBASESLEGAIS`, `FALINEAS`, `FHISTREMESSA`, `TETD`, `GPAIS`, `GMOEDA`, `TUND`, `TMEN`, `FMENSAGENS`.

#### Referência Oficial de Status Fiscais no TGA (`✅ Validada` — Contexto Técnico do Projeto)
| Documento | Tabela.Coluna | Valores Oficiais |
| :--- | :--- | :--- |
| **NF-e** | `TNFE.STATUSNFE` | `'0'` Digitada · `'1'` Autorizada · `'2'` Cancelada · `'3'` Denegada · `'4'` Processamento · `'5'` Rejeitada · `'6'` Inutilizada |
| **NFS-e** | `TNFEMUNICIPAL.STATUS` | `'D'` Digitação · `'P'` Processamento · `'R'` Rejeitada · `'E'` Autorizada · `'C'` Cancelada |
| **CT-e** | `TCTE.STATUS` | `'D'` Digitação · `'P'` Processamento · `'R'` Rejeitado · `'A'` Autorizado · `'C'` Cancelado |
| **MDF-e** | `TMDFE.STATUS` | `0` Digitação · `1` Processamento · `2` Autorizado · `3` Encerrado · `4` Rejeitado · `5` Cancelado |
| **Manifesto Destinatário** | `TDFE.STATUS` / `TDFE.TPFE` | `0` Digitação · `1` Processamento · `2` Autorizado · `3` Encerrado · `4` Rejeitado · `5` Cancelado |

---

## 10. Histórico de Revisões e Sincronização

| Data | Versão | Alterações | Código Sincronizado |
| :--- | :---: | :--- | :---: |
| 16/12/2026 | `v2.0` | Consolidação como SSOT com Glossário, Cartões das 32 tabelas, Zona Restrita do TGA e mapa das 684 tabelas. | `erpSchemaDictionary.ts` · `db-bridge.py` |
| 16/12/2026 | `v2.1` | Rodada 1 de curadoria TGA (`CODFILIAL`, `TPRODSALDO` 3..10, `FCFO.CODETD`/`IDCIDADE` + `GCIDADE`, `FPROPRIEDADE`, bloqueio financeiro para `vendedor`, exclusão `FLAN.STATUSLAN='F'`, `FEXTRATO` primária vs. `FSESSAOCAIXA` opcional). | `erpSchemaDictionary.ts` · `db-bridge.py` |
| 16/12/2026 | `v2.2` | `TTIPOMOV`, `TTIPOMOV2`, `TTIPOMOV3`, `GFILIAL` e `GEMPRESA` movidas para a Zona Restrita (bloqueadas para a IA). | `erpSchemaDictionary.ts` · `db-bridge.py` |
| 16/12/2026 | `v2.3` | Tabela oficial de status do TGA incorporada (`TMOV.STATUS`, `STATUS2`, `STATUSPEDIDO`, `REGISTRADA`, `NFEFINALIDADEEMISSAO`, `TMOVITENS.STATUS`, `FLAN.STATUSLAN` e status fiscais). | `erpSchemaDictionary.ts` |
| 16/12/2026 | `v2.4` | Auditoria em escala real na `R3/TGA.FDB` (314 MB / 101k itens): confirmado `TMOV.STATUS='R'` (Refaturado), liberadas `TMOVITENSREL` e `FEXTRATOLANC` (34 tabelas), taxonomia `CODTMV` (`1.x`/`2.x`/`4.x`), blindagem de `IDPROMOCAO > 0`, `FCFO.VALOREMABERTO`/`FCAIXA.SALDOINSTANTANEO` zerados, sinal negativo em `FEXTRATO` e `FLANRATCCUSTO` com `ORIGEM` única. | `erpSchemaDictionary.ts` · `db-bridge.py` |
| 16/12/2026 | `v2.5` | Validação ponto a ponto contra **7 relatórios oficiais do TGA** na R3: (1) Estoque Geral (`CODPRDPRINCIPAL IS NULL`, `TIPO='P'`, `CUSTOUNITARIO` padrão TGA, referências `NUMNOFABRIC*`); (2) Produtos Vendidos & (3) Vendas Geral (sinal `-1` obrigatório em devoluções `2.3.`/`1.3.`, `TMOV.NOMECONSUMIDOR`, `VALORDESCSERV`, rateios completos); (4) Lucro Bruto (`CUSTOUNITARIO` padrão + exibir sempre Margem % s/ venda e Markup % s/ custo); (5) Comissão (`NAOCOMISSIONADO='F'`, cascata oficial TGA, `DATASAIDA` em `2.3.`); (6) Lançamentos `FLAN` (`FTIPODOC.CLASSIFICACAO NOT IN ('P','V')`, `INATIVO='F'`, `DESCONTADO='F'`, sem cheque); (7) Extrato `FEXTRATO` (**removido filtro errado `DATAESTORNO IS NULL`**, `COMPENSADO='T'` vs. não compensado, saldo período vs. saldo acumulado). | `erpSchemaDictionary.ts` · `db-bridge.py` |
| 17/12/2026 | `v2.6` | Validação dos **4 lotes (12 análises executivas)** na R3 + tela de Formação de Preço: homologadas **`TPLANILHAPRECO`** (restrita a `admin`/`diretor`) e **`FCONCEITOS`** (`BLOQVENDA`, 36 tabelas liberadas), adicionados `TPRODUTO.DATABASEPRECO1`, `FEXTRATO.IDEXTTRANSF`/`CODCAIXATRANSF`, padronizado `p.CUSTOUNITARIO` (padrão *Resumo de Lucro Bruto*), `COALESCE(NULLIF(TRIM(c.NOMEFANTASIA),''), c.NOME)`, neutralização de `DATEDIFF(... FROM ...)` e movimentos opcionais `compra`, `devolucaoVenda` e `devolucaoCompra` em `BusinessRules`. | `shared/types.ts` · `erpSchemaDictionary.ts` · `copilot.ts` · `db-bridge.py` · `mobile/` |
| 17/12/2026 | `v2.7` | Hardening multi-cliente validado nas bases `AGRO FILTROS`, `PICCIN TINTAS` e `SEVRA`: `db-bridge.py` corrigido para priorizar `p.NOMEFANTASIA` (sem BLOB em `GROUP BY`) e receita líquida no ranking de produtos, filtrar `FTIPODOC.CLASSIFICACAO NOT IN ('P','V')` (cobrindo `PRV` além de `PRE`) em `consultar_fluxo_financeiro` e `consultar_historico_cliente`, respeitar `tabelaPreco` (`PRECO1`/`PRECO2` + `DATABASEPRECO1`/`DATABASEPRECO2`) em `consultar_posicao_estoque` e Receitas #5/#8, e suportar conversão em 1+2 saltos (`Orçamento → O.S. → Venda`) na Receita #3. | `db-bridge.py` · `copilot.ts` · `erpSchemaDictionary.ts` |
| 18/12/2026 | `v2.8` | Hardening pós-Bateria 2 (22 cenários adversariais): `consultar_vendedores_erp` com suporte a `busca` e `maxAiRows=100` (corrige corte em 6 vendedores); `consultar_itens` com guarda contra `numeric overflow` em EAN-13 (`CODIGOREDUZIDO <= 2147483647`), `TRIM(CODBARRAS)` e `NUMNOFABRIC`; `consultar_extratos_formas_pagamento` separando transferências `TIPO='T'` de saídas reais `TIPO='S'`; `consultar_historico_cliente` com detecção/desambiguação de homônimos e saldos em lote; reforço de `consultar_resumo_vendas(tipoOperacao='orcamento')`; e atualização das Receitas #1 (2 cortes no Mapa de Calor), #12 (`FCFO.TIPO IN ('C','A')` + `FTIPODOC.CLASSIFICACAO NOT IN ('P','V','A','D')` em Pagadores Crônicos), `STATUS2` (`2.4.01`) e `FSESSAOCAIXA`. | `db-bridge.py` · `copilot.ts` · `erpSchemaDictionary.ts` · `docs/database-schema.md` |
