---
trigger: always_on
description: Regras aprendidas sobre contratos de ferramentas do Copilot IA e semântica de STATUS vs. STATUSPEDIDO na tabela TMOV do ERP TGA
---

# Aprendizados Obrigatórios — Copilot IA & ERP TGA (`TMOV`)

## 1. `STATUSPEDIDO` é Exclusivo de Orçamentos (Nunca Usar em Vendas)
- Na tabela `TMOV` do ERP TGA, `STATUSPEDIDO` (`'D'` = Em aberto, `'P'` = Parcial, `'A'` = Atendido/Faturado) controla **apenas orçamentos/propostas** (`tipoOperacao = 'orcamento'`).
- Movimentos de **venda efetiva** (`tipoOperacao = 'venda'`, ex.: `2.2.03`) frequentemente permanecem com `STATUSPEDIDO = 'D'` (ou `NULL`) mesmo após quitados (`STATUS = 'Q'`) ou faturados (`STATUS = 'F'`).
- **Proibido:** Aplicar filtro `v.STATUSPEDIDO = ...` em consultas de vendas (`db-bridge.py`, `copilot.ts` ou SQL do modo Análise Avançada). Vendas válidas filtram exclusivamente por `(v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (...)`.
- **Rótulo de status:** Em listagens de vendas, derive a descrição de status a partir de `v.STATUS` (`Q`=Quitado, `F`=Faturado, `P`=Parc. Quitado, `R`=Refaturado, `A`=A Faturar), e nunca de `v.STATUSPEDIDO`.

## 2. Design Defensivo de Tools do Copilot (`copilot.ts` ↔ `db-bridge.py`)
- **Evitar indução por vocabulário cruzado:** Quando uma tool atende mais de uma operação (`venda` e `orcamento`), torne o discriminador (`tipoOperacao`) obrigatório e documente explicitamente quais parâmetros são exclusivos de cada modo. Caso contrário, o modelo cruza termos do system prompt (ex.: *"VENDAS FATURADAS"*) com descrições genéricas (ex.: `statusPedido: 'A' (faturado)`) e injeta filtros inválidos mesmo sem o usuário pedir.
- **Defesa em profundidade (Backend + Agente):** Sempre valide/remova parâmetros incompatíveis no backend (`backend/src/ai/copilot.ts`) **e** no executor SQL (`agent/src/db-bridge.py`), mantendo normalização/fallback em memória no backend para não quebrar agentes locais em versões anteriores antes do auto-update.
- **Ordenação explícita para rankings individuais:** Tools de listagem que respondem perguntas como *"maiores vendas"* ou *"principais pedidos"* devem aceitar ordenação por valor (`ordenarPor='valor'` → `ORDER BY v.VALORLIQUIDO DESC`) e não depender apenas de `DATAEMISSAO DESC` + truncamento (`maxAiRows`).
- **Sem vazamento técnico ao usuário final:** Reforçar no prompt para jamais exibir códigos internos de status ou banco (ex.: `(status 'A')`, `STATUSPEDIDO`, `CODTMV`) na resposta ao usuário.
