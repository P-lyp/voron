---
trigger: always_on
description: Lembrete de commit e recompilação do agente ao finalizar implementações ou ajustes no projeto Voron
---

# Lembrete Pós-Implementação (Commit e Release do Agente)

## 1. Momento Obrigatório do Aviso
- Avise o usuário **somente na resposta final**, após concluir e validar completamente uma nova funcionalidade, melhoria ou ajuste no código da aplicação (`mobile/`, `backend/`, `shared/` ou `agent/`).
- **NÃO** exiba este lembrete durante etapas intermediárias da implementação, investigações ou turnos parciais de trabalho, para não poluir a conversa com avisos repetidos.

## 2. O Que Informar na Conclusão
- **Para qualquer alteração de código finalizada (frontend, backend, shared ou agent):**
  - Informe de forma breve que as alterações foram concluídas e que o usuário já pode realizar o **commit** (e `git push`, se desejar publicar).
  - Respeite rigorosamente a restrição de Git: **nunca** execute comandos `git` por conta própria; apenas lembre o usuário.
- **Quando houver alterações que afetem o Agente Local (`agent/` ou contratos em `shared/` usados pelo agente):**
  - Além do lembrete de commit, informe explicitamente que ele já pode recompilar/empacotar o agente usando o comando:
    - `npm run release:agent -- patch` (ou `minor`, `major`, ou `X.Y.Z`), lembrando opcionalmente da flag `--no-installer` caso queira gerar apenas o pacote de auto-update sem recompilar o instalador `.exe`.
  - Oriente que esse comando deve ser executado **antes** de commitar e dar push, para que `backend/releases/` seja enviado atualizado ao servidor.
