---
trigger: always_on
description: Lembrete de commit e recompilação do agente (atalhos curtos com detecção automática de Node ou Node + VoronTray)
---

# Lembrete Pós-Implementação (Commit e Release do Agente)

## 1. Momento Obrigatório do Aviso
- Avise o usuário **somente na resposta final**, após concluir e validar completamente uma nova funcionalidade, melhoria ou ajuste no código da aplicação (`mobile/`, `backend/`, `shared/` ou `agent/`).
- **NÃO** exiba este lembrete durante etapas intermediárias da implementação, investigações ou turnos parciais de trabalho, para não poluir a conversa com avisos repetidos.

## 2. O Que Informar na Conclusão
- **Identifique claramente quais camadas foram alteradas:** informe de forma objetiva quais partes tiveram mudanças (`frontend/mobile`, `backend`, `shared`, `agent Node` e/ou `agent VoronTray`).
- **Para qualquer alteração de código finalizada (`mobile/`, `backend/`, `shared/` ou `agent/`):**
  - Informe que as alterações foram concluídas e que o usuário já pode realizar o **commit** (e `git push`, se desejar publicar).
  - Respeite rigorosamente a restrição de Git: **nunca** execute comandos `git` por conta própria; apenas lembre o usuário.
- **Quando houver alterações que afetem o Agente Local:** especifique explicitamente se a release é **somente Node** ou **Node + VoronTray**, usando os atalhos curtos do `package.json`:
  - **Atalho padrão inteligente (recomendado):** `npm run release` (assume `patch`, detecta automaticamente se `agent/tray-app/` ou `agent/assets/` mudaram; recompila/sobe o Tray e o instalador apenas quando necessário). Para bumps maiores: `npm run release:minor` ou `npm run release:major` (também geram e sobem o instalador automaticamente).
  - **Somente Agente Node** (`agent/src/`, `agent/scripts/`, ou contratos em `shared/types.ts` usados pelo agente, sem alterar `agent/tray-app/` nem `agent/assets/`):
    - Informe: `Release necessária: somente Agente Node (pacote leve ~124 KB)`.
    - Comando: `npm run release` (detecção automática) ou `npm run release:node` (força somente Node, pulando Tray e instalador).
  - **Agente Node + VoronTray** (quando houver alterações em `agent/tray-app/` ou `agent/assets/`, ou quando for desejável atualizar o executável da bandeja):
    - Informe: `Release necessária: Agente Node + VoronTray`.
    - Comando: `npm run release` (detecta a alteração automaticamente, compila/publica o Tray e o instalador) ou `npm run release:tray` (força Node + Tray + instalador).
  - Oriente sempre que o comando de release deve ser executado **antes** de commitar e dar push, para que `backend/releases/` seja enviado atualizado ao servidor.
