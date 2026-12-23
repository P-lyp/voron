import { BranchOptionDTO, CompanyDTO, RolePermissions, UserRole } from '@ai-db/shared';

export interface SchemaBranchContext {
  multiBranchEnabled: boolean;
  permittedBranches: BranchOptionDTO[];
  activeFilial: number | null;
  hasUserRestriction: boolean;
  hasInactiveConfigured?: boolean;
}

export interface SchemaContextResult {
  schemaPrompt: string;
  allowedTables: string[];
  requireReceberOnlyOnFlan: boolean;
  requireEntradasOnlyOnExtrato: boolean;
  allowCostColumns: boolean;
  allowPurchaseMovements: boolean;
  allowedCodFiliais?: number[];
  enforceBranchFilter: boolean;
  activeFilial?: number | null;
  ignorarPrevisoes?: boolean;
  tiposDocumentoFinanceiro?: string[];
}

export interface SqlValidationOptions {
  allowedTables: string[];
  requireReceberOnlyOnFlan?: boolean;
  requireEntradasOnlyOnExtrato?: boolean;
  allowCostColumns?: boolean;
  allowPurchaseMovements?: boolean;
  allowedCodFiliais?: number[];
  enforceBranchFilter?: boolean;
  activeFilial?: number | null;
  ignorarPrevisoes?: boolean;
  tiposDocumentoFinanceiro?: string[];
  maxRows?: number;
  maxAllowedRows?: number;
}

export interface SqlValidationResult {
  valid: boolean;
  sql?: string;
  error?: string;
  referencedTables?: string[];
}

const COST_COLUMN_PATTERNS: RegExp[] = [
  /\bCUSTOMEDIO\b/,
  /\bCUSTOUNITARIO\b/,
  /\bULTPRECOCOMPRA\b/,
  /\bCUSTOREPOSICAO[AB]?\b/,
  /\bCUSTOAQUISICAO\b/,
  /\bCUSTOVARIAVEIS\b/,
  /\bTOTALCUSTOVAR\b/,
  /\bCUSTOFIXO\b/,
  /\bCUSTOFINANCEIRO\b/,
  /\bCUSTOESTOCAGEM\b/,
  /\bMARGEMBRUTALUCRO\d*\b/,
  /\bMARGEMLUCRO(?:FISC|FORNEC|\d+)?\b/,
  /\bMARGEMMINIMA\b/,
  /\bTAXAMARCACAO\d*\b/,
  /\bINDICECOMERC\d*\b/,
  /\bPONTOEQUILIBRIO\b/,
  /\bPONTOEQ\d*\b/,
  /\bPORCACRESCUSTO\b/,
  /\bULTPRECO\b/,
  /\bVALORULTCOMPRA\b/,
];

/**
 * Remove literais entre aspas simples para evitar falsos positivos durante análise léxica de SQL.
 */
export function stripSqlLiterals(sql: string): string {
  return sql.replace(/'(?:''|[^'])*'/g, "''");
}

/**
 * Detecta uso de curinga SELECT * ou alias.* (preservando COUNT(*) e multiplicação aritmética).
 */
export function hasSelectWildcard(upperNoLiterals: string): boolean {
  const withoutCountStar = upperNoLiterals.replace(/\bCOUNT\s*\(\s*\*\s*\)/g, 'COUNT(1)');
  // Qualquer "tabela.*" ou "alias.*" é sempre curinga de colunas
  if (/\.\s*\*/.test(withoutCountStar)) {
    return true;
  }
  // "SELECT *", "SELECT FIRST 10 *", "SELECT DISTINCT *", ou ", * FROM"
  if (
    /(?:\bSELECT(?:\s+FIRST\s+\d+)?(?:\s+SKIP\s+\d+)?(?:\s+DISTINCT)?|,)\s*\*(?:\s*,|\s+FROM\b)/.test(
      withoutCountStar
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Extrai os nomes de tabelas referenciadas em cláusulas FROM e JOIN de uma consulta SELECT,
 * ignorando usos legítimos de FROM em EXTRACT(... FROM ...), TRIM(... FROM ...) e SUBSTRING(... FROM ...).
 */
export function extractSqlTableNames(sql: string): string[] {
  let cleaned = stripSqlLiterals(sql).toUpperCase();

  // Neutraliza FROM interno de funções SQL padrão do Firebird (EXTRACT, DATEDIFF, TRIM, SUBSTRING)
  cleaned = cleaned.replace(
    /\bEXTRACT\s*\(\s*(?:YEAR|MONTH|DAY|WEEKDAY|YEARDAY|HOUR|MINUTE|SECOND|MILLISECOND|WEEK)\s+FROM\b/g,
    'EXTRACT(PART IN_FUNC'
  );
  cleaned = cleaned.replace(
    /\bDATEDIFF\s*\(\s*(?:YEAR|MONTH|WEEK|DAY|HOUR|MINUTE|SECOND|MILLISECOND)\s+FROM\b/g,
    'DATEDIFF(PART IN_FUNC'
  );
  cleaned = cleaned.replace(
    /\b(TRIM|SUBSTRING)\s*\(([^()]*?)\bFROM\b/g,
    '$1($2 IN_FUNC'
  );

  const tables = new Set<string>();

  // 1. Tabelas em cláusulas JOIN
  const joinRegex = /\bJOIN\s+("?[A-Z0-9_$]+"?|\()/g;
  let match: RegExpExecArray | null;
  while ((match = joinRegex.exec(cleaned)) !== null) {
    const token = match[1].replace(/^"|"$/g, '');
    if (token !== '(') {
      tables.add(token);
    }
  }

  // 2. Tabelas em cláusulas FROM (suportando subqueries derivadas e vírgula-join: FROM (SELECT ...) s, T2 b WHERE ...)
  const fromRegex = /\bFROM\s+/g;
  const topLevelStop =
    /^(?:WHERE|GROUP|ORDER|HAVING|PLAN|ROWS|UNION|INNER|LEFT|RIGHT|FULL|CROSS|JOIN|NATURAL|ON|FETCH|OFFSET)\b/;

  while ((match = fromRegex.exec(cleaned)) !== null) {
    const rest = cleaned.slice(match.index + match[0].length);
    const items: string[] = [];
    let current = '';
    let depth = 0;

    for (let i = 0; i < rest.length; i++) {
      const ch = rest[i];
      if (ch === '(') {
        depth++;
        current += ch;
        continue;
      }
      if (ch === ')') {
        if (depth === 0) {
          break;
        }
        depth--;
        current += ch;
        continue;
      }
      if (depth === 0) {
        if (ch === ',') {
          items.push(current);
          current = '';
          continue;
        }
        const prevChar = i === 0 ? ' ' : rest[i - 1];
        if (!/[A-Z0-9_$]/.test(prevChar) && topLevelStop.test(rest.slice(i))) {
          break;
        }
      }
      current += ch;
    }
    if (current.trim()) {
      items.push(current);
    }

    for (const rawPart of items) {
      const part = rawPart.trim();
      if (!part || part.startsWith('(')) continue;
      const identMatch = /^"?([A-Z0-9_$]+)"?/.exec(part);
      if (identMatch) {
        tables.add(identMatch[1]);
      }
    }
  }

  return Array.from(tables);
}

/**
 * Valida consultas SQL livres no modo Análise Avançada antes de despachá-las ao agente local.
 */
export function validateSafeAnalyticalSql(
  rawSql: string,
  options: SqlValidationOptions
): SqlValidationResult {
  const trimmed = String(rawSql || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Comando SQL vazio.' };
  }

  // 1. Bloqueio de comentários SQL
  if (trimmed.includes('--') || trimmed.includes('/*') || trimmed.includes('*/')) {
    return {
      valid: false,
      error: 'Comentários SQL (-- ou /* */) não são permitidos por segurança.',
    };
  }

  const cleanCheck = trimmed.replace(/;+\s*$/, '').trim();
  const strippedNoLiterals = stripSqlLiterals(cleanCheck);

  // 2. Bloqueio de múltiplos comandos
  if (strippedNoLiterals.includes(';')) {
    return {
      valid: false,
      error: 'Múltiplos comandos SQL não são permitidos por segurança.',
    };
  }

  const upperNoLiterals = strippedNoLiterals.toUpperCase();

  // 3. Apenas SELECT simples (subqueries derivadas em FROM (...) são permitidas)
  if (!/^\s*SELECT\b/.test(upperNoLiterals)) {
    return {
      valid: false,
      error: 'Apenas consultas SELECT são permitidas no modo Análise Avançada.',
    };
  }

  // 4. Bloqueio de SELECT * / alias.* (impede vazamento acidental de colunas sensíveis ou de custo)
  if (hasSelectWildcard(upperNoLiterals)) {
    return {
      valid: false,
      error:
        'Use sempre nomes explícitos de colunas no SELECT (SELECT * e alias.* não são permitidos por segurança; COUNT(*) continua liberado).',
    };
  }

  // 5. Palavras-chave proibidas (DML, DDL e controle de sessão)
  const forbiddenKeywords = [
    'INSERT',
    'UPDATE',
    'DELETE',
    'DROP',
    'ALTER',
    'CREATE',
    'RECREATE',
    'EXECUTE',
    'GRANT',
    'REVOKE',
    'INTO',
    'MERGE',
    'SET',
    'COMMIT',
    'ROLLBACK',
    'SAVEPOINT',
    'DECLARE',
    'COMMENT',
  ];
  for (const word of forbiddenKeywords) {
    if (new RegExp(`\\b${word}\\b`, 'i').test(upperNoLiterals)) {
      return {
        valid: false,
        error: `Comando '${word}' não é permitido em modo somente leitura.`,
      };
    }
  }

  // 6. Bloqueio de credenciais, segredos de API/PIX/NF-e/liberação, salários, usuários e metadados internos do Firebird
  const sensitivePatterns = [
    /\bSENHA[A-Z0-9_]*\b/,
    /\bPASSWORD[A-Z0-9_]*\b/,
    /\bLOGIN[A-Z0-9_]*\b/,
    /\bUSUARIO\b/,
    /\bUSUARIOS\b/,
    /\bGUSUARIO\b/,
    /\bGUSUARIOS\b/,
    /\bPERMISSAO\b/,
    /\bPERMISSOES\b/,
    /\bRDB\$[A-Z0-9_]+\b/,
    /\bSEC\$[A-Z0-9_]+\b/,
    /\bMON\$[A-Z0-9_]+\b/,
    // Credenciais PIX / API / NF-e / Certificados em FFORMAPAG, GFILIAL e GEMPRESA
    /\bCHAVEBASIC\b/,
    /\bCHAVEDEVELOPER_KEY\b/,
    /\bCHAVEDIGITAL\b/,
    /\bAPICLIENT_ID\b/,
    /\bAPICLIENT_SECRET\b/,
    /\b[A-Z0-9_]*APIKEY\b/,
    /\bTOKEN[A-Z0-9_]*\b/,
    /\b(?:NUMERO|CODIGO)TOKEN\b/,
    /\bCERTIFICADOPFX\b/,
    /\bAPICERTIFICADO[A-Z0-9_]*\b/,
    /\bNUMSERCERTIFICADO\b/,
    /\bUSERNAME[A-Z0-9_]*\b/,
    /\bUSUARIO(?:POSCONTROLE|APIBRASIL|SCANNTECH)\b/,
    // Dados sensíveis de RH / cônjuge em TVENDEDOR e FCFO
    /\bSALARIO\b/,
    /\bCARTEIRATRABALHO\b/,
    /\bNUMEROPIS\b/,
    /\bRESERVISTA\b/,
    /\bRENDACONJUGE\b/,
    /\bCPFCONJUGE\b/,
    /\bRGCONJUGE\b/,
  ];
  for (const pattern of sensitivePatterns) {
    if (pattern.test(upperNoLiterals)) {
      return {
        valid: false,
        error:
          'Acesso a credenciais, segredos de API/certificados, dados de RH/salário, usuários ou metadados internos é estritamente proibido.',
      };
    }
  }

  // 7. Validação de whitelist de tabelas por cargo/módulo
  const allowedSet = new Set(options.allowedTables.map((t) => t.trim().toUpperCase()));
  const referencedTables = extractSqlTableNames(cleanCheck);
  if (referencedTables.length === 0) {
    return {
      valid: false,
      error: 'A consulta deve referenciar explicitamente ao menos uma tabela homologada.',
    };
  }

  const disallowed = referencedTables.filter((t) => !allowedSet.has(t));
  if (disallowed.length > 0) {
    return {
      valid: false,
      error: `Tabela(s) fora do escopo autorizado para o seu cargo: ${disallowed.join(', ')}.`,
    };
  }

  // 8. RBAC em nível de coluna: custos e margens apenas para admin/diretor
  if (options.allowCostColumns === false) {
    for (const pattern of COST_COLUMN_PATTERNS) {
      if (pattern.test(upperNoLiterals)) {
        return {
          valid: false,
          error:
            'Seu cargo não possui permissão para consultar colunas de custo, último preço de compra ou margem de lucro.',
        };
      }
    }
  }

  // 9. RBAC de movimentações de compras/entradas na TMOV/TTIPOMOV
  const upperRaw = cleanCheck.toUpperCase();
  if (
    options.allowPurchaseMovements === false &&
    (referencedTables.includes('TMOV') || referencedTables.includes('TTIPOMOV'))
  ) {
    const referencesPurchaseMov =
      /'1\.(?:1|2|3)(?:\.[0-9]*)?'/.test(upperRaw) ||
      /\bTIPOMOVCOMPRA\b/.test(upperNoLiterals) ||
      /\bTIPONATUREZANOTA\s*=\s*'E'/.test(upperRaw) ||
      /\bTIPOOPERACAO\s*(?:=|IN)\s*\(?[^)]*\b100[1-6]\b/.test(upperRaw);

    if (referencesPurchaseMov) {
      return {
        valid: false,
        error:
          'Seu cargo não possui permissão para consultar movimentações de compras ou entradas de mercadoria.',
      };
    }
  }

  // 10. Regras de isolamento RBAC em colunas sensíveis (contas a pagar / saídas de caixa)
  if (options.requireReceberOnlyOnFlan && referencedTables.includes('FLAN')) {
    const hasReceberFilter = /\b(?:[A-Z0-9_]+\.)?PAGREC\s*=\s*'R'/.test(upperRaw);
    const mentionsPagar =
      /\b(?:[A-Z0-9_]+\.)?PAGREC\s*(?:<>|!=)\s*'R'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?PAGREC\s*=\s*'P'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?PAGREC\s+IN\s*\([^)]*'P'/.test(upperRaw);

    if (!hasReceberFilter || mentionsPagar) {
      return {
        valid: false,
        error:
          "Seu cargo não possui permissão para contas a pagar. Ao consultar FLAN, filtre obrigatoriamente PAGREC = 'R'.",
      };
    }
  }

  if (options.requireReceberOnlyOnFlan && referencedTables.includes('FLANRATCCUSTO')) {
    const hasCreditoFilter = /\b(?:[A-Z0-9_]+\.)?DC\s*=\s*'C'/.test(upperRaw);
    const mentionsDebito =
      /\b(?:[A-Z0-9_]+\.)?DC\s*(?:<>|!=)\s*'C'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?DC\s*=\s*'D'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?DC\s+IN\s*\([^)]*'D'/.test(upperRaw);

    if (!hasCreditoFilter || mentionsDebito) {
      return {
        valid: false,
        error:
          "Seu cargo não possui permissão para despesas/contas a pagar. Ao consultar FLANRATCCUSTO, filtre obrigatoriamente DC = 'C'.",
      };
    }
  }

  if (options.requireEntradasOnlyOnExtrato && referencedTables.includes('FEXTRATO')) {
    const hasEntradaFilter = /\b(?:[A-Z0-9_]+\.)?TIPO\s*=\s*'D'/.test(upperRaw);
    const mentionsSaida =
      /\b(?:[A-Z0-9_]+\.)?TIPO\s*(?:<>|!=)\s*'D'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?TIPO\s*=\s*'S'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?TIPO\s+IN\s*\([^)]*'S'/.test(upperRaw);

    if (!hasEntradaFilter || mentionsSaida) {
      return {
        valid: false,
        error:
          "Seu cargo possui permissão apenas para entradas de caixa. Ao consultar FEXTRATO, filtre obrigatoriamente TIPO = 'D'.",
      };
    }
  }

  if (options.requireEntradasOnlyOnExtrato && referencedTables.includes('FSESSAOCAIXA')) {
    if (/\bSALDOBAIXADOPAGO\b/.test(upperNoLiterals)) {
      return {
        valid: false,
        error:
          'Seu cargo possui permissão apenas para entradas de caixa (coluna SALDOBAIXADOPAGO não autorizada).',
      };
    }
  }

  // 10a. Proteção contra fan-out (multiplicar cabeçalho TMOV ao fazer JOIN com TMOVITENS)
  if (referencedTables.includes('TMOV') && referencedTables.includes('TMOVITENS')) {
    if (/\bSUM\s*\([^)]*\b(?:VALORLIQUIDO|VALORBRUTO)\b/.test(upperNoLiterals)) {
      return {
        valid: false,
        error:
          'ERRO DE GRANULARIDADE (FAN-OUT): JAMAIS use SUM(v.VALORLIQUIDO) ou SUM(v.VALORBRUTO) na mesma consulta que faz JOIN com TMOVITENS (multiplica o cabeçalho pela quantidade de itens!). Calcule a receita líquida por item usando (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0)) ou separe em 2 consultas (cabeçalho TMOV sem TMOVITENS vs. itens TMOVITENS).',
      };
    }
  }

  // 10b. Isolamento estrito de filiais (CODFILIAL) quando houver restrição de usuário ou filiais inativas
  if (
    options.enforceBranchFilter &&
    Array.isArray(options.allowedCodFiliais) &&
    options.allowedCodFiliais.length > 0
  ) {
    const allowedFilialSet = new Set(options.allowedCodFiliais.map((n) => Number(n)));
    const branchScopedTables = new Set([
      'TMOV',
      'FLAN',
      'FEXTRATO',
      'TPRODSALDO',
      'FSESSAOCAIXA',
      'TPRODCUSTOHIST',
      'TPLANILHAPRECO',
    ]);
    const hasBranchScopedTable = referencedTables.some((t) => branchScopedTables.has(t));

    if (/\bSALDOGERALFISICO2?\b/.test(upperNoLiterals)) {
      return {
        valid: false,
        error:
          'Com restrição ou filtro de filial ativo, não utilize SALDOGERALFISICO ou SALDOGERALFISICO2 (somam todas as filiais). Calcule o saldo pela tabela TPRODSALDO filtrando CODFILIAL.',
      };
    }

    if (
      referencedTables.includes('FLANRATCCUSTO') &&
      !referencedTables.includes('FLAN') &&
      !referencedTables.includes('FEXTRATO') &&
      !referencedTables.includes('TMOV')
    ) {
      return {
        valid: false,
        error:
          'Com restrição de filial ativa, ao consultar FLANRATCCUSTO faça JOIN com FLAN, FEXTRATO ou TMOV filtrado por CODFILIAL.',
      };
    }

    if (hasBranchScopedTable) {
      const hasNegativeBranchFilter =
        /\bCODFILIAL\s*(?:<>|!=)\s*/.test(upperRaw) ||
        /\bCODFILIAL\s+NOT\s+IN\b/.test(upperRaw) ||
        /\bCODFILIAL\s+IS\s+NULL\b/.test(upperRaw);
      if (hasNegativeBranchFilter) {
        return {
          valid: false,
          error:
            'Filtre CODFILIAL exclusivamente com igualdade (=) ou lista IN contendo apenas códigos de filiais autorizadas.',
        };
      }

      const foundCodes: number[] = [];
      const eqRegex = /\b(?:[A-Z0-9_]+\.)?CODFILIAL\s*=\s*'?(\d+)'?/g;
      let eqMatch: RegExpExecArray | null;
      while ((eqMatch = eqRegex.exec(upperRaw)) !== null) {
        foundCodes.push(Number(eqMatch[1]));
      }

      const inRegex = /\b(?:[A-Z0-9_]+\.)?CODFILIAL\s+IN\s*\(([^)]+)\)/g;
      let inMatch: RegExpExecArray | null;
      while ((inMatch = inRegex.exec(upperRaw)) !== null) {
        const inner = inMatch[1];
        const parts = inner.split(',').map((p) => p.trim().replace(/^'|'$/g, ''));
        for (const p of parts) {
          if (!/^\d+$/.test(p)) {
            return {
              valid: false,
              error: 'Use apenas códigos numéricos explícitos em CODFILIAL IN (...).',
            };
          }
          foundCodes.push(Number(p));
        }
      }

      if (foundCodes.length === 0) {
        const allowedHint = options.allowedCodFiliais.join(', ');
        return {
          valid: false,
          error: `Com restrição de filial ativa, filtre obrigatoriamente CODFILIAL (valores autorizados: ${allowedHint}) em tabelas por filial.`,
        };
      }

      const unauthorized = foundCodes.filter((c) => !allowedFilialSet.has(c));
      if (unauthorized.length > 0) {
        return {
          valid: false,
          error: 'A consulta referenciou uma filial fora do escopo autorizado para este usuário.',
        };
      }
    }
  }

  // 10c. Evita usar SALDOGERALFISICO/SALDOGERALFISICO2 quando há 1 filial ativa selecionada no app
  if (!options.enforceBranchFilter && options.activeFilial && options.activeFilial > 0) {
    if (/\bSALDOGERALFISICO2?\b/.test(upperNoLiterals)) {
      return {
        valid: false,
        error: `O aplicativo está filtrado na filial selecionada (CODFILIAL = ${options.activeFilial}). NÃO utilize SALDOGERALFISICO ou SALDOGERALFISICO2 (somam todas as filiais). Calcule o estoque desta filial usando SUM(s.SALDOFISICO1) em TPRODSALDO filtrando s.CODFILIAL = ${options.activeFilial} (e filtre v.CODFILIAL = ${options.activeFilial} em TMOV), ou agrupe explicitamente por s.CODFILIAL caso o usuário tenha pedido comparação entre filiais.`,
      };
    }
  }

  // 10d. Proteção financeira obrigatória em FLAN (exclui previsões PRE e créditos DV em aberto/inadimplência)
  if (referencedTables.includes('FLAN')) {
    const tiposDoc = (options.tiposDocumentoFinanceiro || [])
      .map((t) => String(t).trim().toUpperCase())
      .filter(Boolean);
    const tiposDocSql = tiposDoc.map((t) => `'${t.replace(/'/g, "''")}'`).join(', ');
    const ignorarPrev = options.ignorarPrevisoes !== false;

    const hasClassNotInP =
      /\bCLASSIFICACAO\b/.test(upperNoLiterals) &&
      (/\bNOT\s+IN\s*\([^)]*'P'/.test(upperRaw) ||
        /\bCLASSIFICACAO\b[^=<>!]*?(?:<>|!=)\s*'P'/.test(upperRaw));
    const hasExplicitNotPre =
      /\b(?:[A-Z0-9_]+\.)?CODTDO\s*(?:<>|!=)\s*'PRE'/.test(upperRaw) ||
      /\b(?:[A-Z0-9_]+\.)?CODTDO\s+NOT\s+IN\s*\([^)]*'PRE'/.test(upperRaw);

    const codTdoInMatch = /\b(?:[A-Z0-9_]+\.)?CODTDO\s+IN\s*\(([^)]+)\)/.exec(upperRaw);
    const codTdoEqMatch = /\b(?:[A-Z0-9_]+\.)?CODTDO\s*=\s*'([^']+)'/.exec(upperRaw);
    const hasPositiveCodTdoWithoutPre =
      Boolean(codTdoInMatch && !/'PRE'/.test(codTdoInMatch[1])) ||
      Boolean(codTdoEqMatch && codTdoEqMatch[1] !== 'PRE');

    if (ignorarPrev && !hasClassNotInP && !hasExplicitNotPre && !hasPositiveCodTdoWithoutPre) {
      const tdoHint = tiposDocSql ? ` e f.CODTDO IN (${tiposDocSql})` : '';
      return {
        valid: false,
        error: `FILTRO FINANCEIRO OBRIGATÓRIO (PREVISÕES): Esta empresa exclui títulos de previsão (PRE). Ao consultar FLAN, faça obrigatoriamente LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA e filtre COALESCE(td.CLASSIFICACAO, '') NOT IN ('P', 'V', 'D') AND (f.CODTDO IS NULL OR f.CODTDO <> 'PRE')${tdoHint} para não inflar saldos em aberto com previsões ou créditos de devolução.`,
      };
    }

    const isOpenOrOverdueQuery =
      /\bSTATUSLAN\s*=\s*'A'/.test(upperRaw) || /\bDATAVENCIMENTO\s*</.test(upperRaw);
    if (tiposDoc.length > 0 && isOpenOrOverdueQuery && !hasPositiveCodTdoWithoutPre) {
      return {
        valid: false,
        error: `FILTRO FINANCEIRO OBRIGATÓRIO (TIPOS DE DOCUMENTO): Ao consultar saldos em aberto ou inadimplência em FLAN para esta empresa, filtre obrigatoriamente f.CODTDO IN (${tiposDocSql}) e exclua previsões/vales/devoluções via LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA com COALESCE(td.CLASSIFICACAO, '') NOT IN ('P', 'V', 'D') (evita incluir créditos de devolução DV como inadimplência).`,
      };
    }
  }

  // 11. Limite automático de linhas (SELECT FIRST N) com teto máximo de segurança
  const defaultRows = options.maxRows ?? 30;
  const maxAllowedRows = options.maxAllowedRows ?? 50;
  let finalSql = cleanCheck;
  const firstMatch = /\bFIRST\s+(\d+)\b/i.exec(upperNoLiterals);
  if (firstMatch) {
    const requested = Number(firstMatch[1]);
    if (requested > maxAllowedRows) {
      finalSql = finalSql.replace(/\bFIRST\s+\d+\b/i, `FIRST ${maxAllowedRows}`);
    }
  } else if (!/\bROWS\s+\d+/i.test(upperNoLiterals)) {
    finalSql = finalSql.replace(/^select\s+/i, `SELECT FIRST ${defaultRows} `);
  }

  return {
    valid: true,
    sql: finalSql,
    referencedTables,
  };
}

/**
 * Monta o contexto modular de esquema do ERP (Firebird 5.0 - TGA.FDB) filtrado por cargo e permissões.
 * Dicionário Semântico Homologado v2 (introspecção real + curadoria RBAC).
 */
export function buildSchemaContextForRole(
  company?: CompanyDTO,
  perms?: RolePermissions,
  userRole?: UserRole | string,
  branchContext?: SchemaBranchContext
): SchemaContextResult {
  const codsVendaArr = company?.businessRules?.movimentos?.venda?.length
    ? company.businessRules.movimentos.venda
    : ['2.2.03'];
  const codsVenda = codsVendaArr.map((c) => `'${c}'`).join(', ');
  const codsOrcamentoArr = company?.businessRules?.movimentos?.orcamento?.length
    ? company.businessRules.movimentos.orcamento
    : ['2.2.01'];
  const codsOrcamento = codsOrcamentoArr.map((c) => `'${c}'`).join(', ');
  const codsDevolVendaArr = company?.businessRules?.movimentos?.devolucaoVenda?.filter(Boolean) || [];
  const codsDevolVendaSql =
    codsDevolVendaArr.length > 0
      ? `v.CODTMV IN (${codsDevolVendaArr.map((c) => `'${c}'`).join(', ')})`
      : `SUBSTRING(v.CODTMV FROM 1 FOR 4) = '2.3.'`;
  const codsCompraArr = company?.businessRules?.movimentos?.compra?.filter(Boolean) || [];
  const codsCompraSql =
    codsCompraArr.length > 0
      ? `v.CODTMV IN (${codsCompraArr.map((c) => `'${c}'`).join(', ')})`
      : `v.CODTMV IN ('1.2.01', '1.2.11')`;
  const codsDevolCompraArr = company?.businessRules?.movimentos?.devolucaoCompra?.filter(Boolean) || [];
  const codsDevolCompraSql =
    codsDevolCompraArr.length > 0
      ? `v.CODTMV IN (${codsDevolCompraArr.map((c) => `'${c}'`).join(', ')})`
      : `SUBSTRING(v.CODTMV FROM 1 FOR 4) = '1.3.'`;
  const tiposDocArr = (company?.businessRules?.financeiro?.tiposDocumento || ['DP', 'BO'])
    .map((c) => String(c).trim().toUpperCase())
    .filter(Boolean);
  const tiposDoc = tiposDocArr.map((c) => `'${c}'`).join(', ');
  const ignorarPrevisoes = company?.businessRules?.financeiro?.ignorarPrevisoes !== false;
  const codCaixa = company?.businessRules?.financeiro?.codCaixa?.trim();
  const tabelaPreco = company?.businessRules?.itens?.tabelaPreco === 'PRECO2' ? 'PRECO2' : 'PRECO1';
  const dataBasePreco = tabelaPreco === 'PRECO2' ? 'DATABASEPRECO2' : 'DATABASEPRECO1';
  const colunaSaldo =
    company?.businessRules?.itens?.exibirSaldoFisico === false ? 'SALDOFISICO2' : 'SALDOFISICO1';

  const normalizedRole = String(userRole || '').trim().toLowerCase();
  const isVendedor = normalizedRole === 'vendedor' || perms?.copilot_escopo === 'individual';
  const isAdminOrDiretor =
    !isVendedor && (normalizedRole === 'admin' || normalizedRole === 'diretor');
  // Regra estrita TGA: vendedores JAMAIS podem acessar tabelas financeiras ou de caixa
  const canSeeReceber = !isVendedor && perms?.ver_financeiro_receber !== false;
  const canSeePagar = !isVendedor && perms?.ver_financeiro_pagar !== false;
  const canSeeAnyFinance = !isVendedor && (canSeeReceber || canSeePagar);
  const canSeeCaixa =
    !isVendedor &&
    perms?.ver_caixa !== false &&
    company?.businessRules?.financeiro?.exibirRecebimentos !== false;

  // Custos/margem e histórico de custos: estritamente admin e diretor
  const allowCostColumns = isAdminOrDiretor;
  // Compras/entradas na TMOV: admin/diretor ou quem possui permissão de contas a pagar
  const allowPurchaseMovements = isAdminOrDiretor || canSeePagar;

  const allowedTables: string[] = [
    // Bloco 1: Comercial, Pagamentos & Conversão
    'TMOV',
    'TTIPOMOV',
    'TMOVITENS',
    'TCONDPGTO',
    'TPROMOCAO',
    'TMOVPAGTO',
    'TPAGTO',
    'TMOVREL',
    'TMOVITENSREL',
    // Bloco 2: Produtos, Classificações & Estoque
    'TPRODUTO',
    'TPRODSALDO',
    'TGRUPO',
    'TFAB',
    'TTIPOPROD',
    'GDEPARTAMENTO',
    'TLOCALEST',
    // Bloco 3: Clientes, Cidades, Propriedades & Vendedores
    'FCFO',
    'GCIDADE',
    'FPROPRIEDADE',
    'TVENDEDOR',
    'FTIPOCFO',
    'FREGIAOENTREGA',
    'FCONCEITOS',
  ];

  if (allowCostColumns) {
    allowedTables.push('TPRODCFO', 'TPRODCUSTOHIST', 'TPLANILHAPRECO');
  }

  const sections: string[] = [];

  const comprasRule = allowPurchaseMovements
    ? `  * TAXONOMIA CODTMV: 1.1.xx=Pedidos/Solicitações de compra, 1.2.xx=Compras/Entradas, 1.3.xx=Devoluções de compra ao fornecedor, 2.1.xx=Orçamentos/Pré-vendas, 2.2.xx=Vendas/Saídas/NFs, 2.3.xx=Devoluções de venda, 4.xx.xx=Ajustes/Transferências de estoque.
  * COMPRAS REAIS DE MERCADORIA (evite somar 1.2.% genérico que inclui imobilizado 1.2.10 e remessa garantia/conserto 1.2.16/1.2.17): filtre ${codsCompraSql}; devoluções de compra ao fornecedor: ${codsDevolCompraSql} (aplique sinal -1 ao apurar compras líquidas!); devoluções de venda: ${codsDevolVendaSql} (aplique sinal -1 ao apurar vendas líquidas!).
  * TRANSFERÊNCIAS E AJUSTES DE ESTOQUE (4.xx.xx e entradas de transferência): JAMAIS agregue v.CODTMV LIKE '4.%' ou STARTING WITH '4.' de forma genérica, pois mistura Solicitações de Transferência (ex.: 4.1.06), Transferências efetivas entre filiais (ex.: 4.1.21) e Ajustes de Saldo (ex.: 4.1.08, geralmente com valor zero), duplicando quantidades! Em perguntas sobre transferências entre filiais, inspecione primeiro os tipos existentes fazendo JOIN TTIPOMOV tm ON tm.CODTIPOMOV = v.CODTMV AND tm.CODEMPRESA = v.CODEMPRESA (agrupando por v.CODTMV, tm.NOME, v.CODFILIAL com COUNT(*) e SUM(v.VALORLIQUIDO)) e filtre APENAS o(s) código(s) efetivo(s) de transferência (ex.: 4.1.21 na saída ou 1.2.17 na entrada), excluindo solicitações e ajustes de saldo.`
    : `  * TAXONOMIA CODTMV (clientes): 2.1.xx=Orçamentos/Pré-vendas, 2.2.xx=Vendas/Saídas/NFs, 2.3.xx=Devoluções de venda (${codsDevolVendaSql}).
  * RESTRIÇÃO DO CARGO: consulte apenas vendas (${codsVenda}), orçamentos (${codsOrcamento}) e devoluções de venda em TMOV; movimentações de compras/entradas (1.x.xx) não estão autorizadas.`;

  const itemCostCols = allowCostColumns
    ? `, CUSTOMEDIO, CUSTOUNITARIO (custo histórico registrado no momento da venda)`
    : '';

  sections.push(`
1. VENDAS, ORÇAMENTOS, CONDIÇÕES DE PAGAMENTO E CONVERSÃO:
- REGRA DE FILIAIS TGA: o sistema trabalha com 1 empresa única e separa unidades/lojas pelo campo CODFILIAL nas tabelas de processo (ex.: filial 1 = CODFILIAL = 1, filial 2 = CODFILIAL = 2).
- TMOV (cabeçalho): IDMOV (PK), CODEMPRESA, CODFILIAL (código da filial: 1, 2...), CODLOC (FK TLOCALEST), CODTMV (código do tipo de movimento), NUMEROMOV, DATAEMISSAO (DATE), DATASAIDA (DATE — em devoluções 2.3.xx pode indicar entrada na loja), HORARIOEMISSAO (TIMESTAMP com hora/minuto real da venda — use para horários de pico), VALORBRUTO, VALORDESC, VALORDESCSERV, VALORDESCITENS, VALORFRETE, VALORDESP, VALORTROCA, VALORLIQUIDO, STATUS ('N'=Normal, 'F'=Faturado, 'P'=Parc. Quitado, 'Q'=Quitado, 'A'=A Faturar, 'R'=Refaturado [venda válida cujos títulos FLAN foram refaturados], 'C'=Cancelado), DATACANCELAMENTOMOV, STATUSPEDIDO (EXCLUSIVO de orçamentos: 'D' ou vazio=Pendente, 'P'=Parcialmente Atendido, 'A'=Atendido — NUNCA filtre STATUSPEDIDO em vendas), STATUS2 (Ordens de Serviço — ex.: CODTMV '2.4.01'; NUNCA filtre CODTMV STARTING WITH '2.3', pois '2.3' é devolução de venda: 'A'=Em Aberto, 'S'=Em Serviço, 'E'=Encerrado), REGISTRADA (NULL=não config., 1=pendente registro, 2=registrada), NFEFINALIDADEEMISSAO (0/1=Normal, 2=Complementar, 3=Ajuste, 4=Devolução), CODCFO (FK FCFO), NOMECONSUMIDOR (nome real digitado quando cliente for C00000 CONSUMIDOR), CODVEN1 (FK TVENDEDOR.CODVEN), CODVEN2, PERCCOMISSAO, CODCPG (FK TCONDPGTO.CODCONDPGTO), CODCCUSTO (FK FCCUSTO.COD), CODDEPARTAMENTO (FK GDEPARTAMENTO), IDSESSAO (FK FSESSAOCAIXA), ID_PROP (FK FPROPRIEDADE), NUMPARCELAS.
  * VENDAS VÁLIDAS: (v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (${codsVenda}). JAMAIS use CODTMV STARTING WITH '2.2.' para somar faturamento (evita duplicar Pedido + NF-e + Permuta) e JAMAIS filtre v.STATUSPEDIDO em vendas (no TGA, vendas efetivas podem manter STATUSPEDIDO = 'D' mesmo quitadas).
  * DESCONTO TOTAL CABEÇALHO: (COALESCE(v.VALORDESC, 0) + COALESCE(v.VALORDESCSERV, 0)).
  * DEVOLUÇÕES (2.3.xx e 1.3.xx): são gravadas com valores/quantidades POSITIVOS no TGA! Sempre que combinar vendas + devoluções 2.3.xx (ou compras + devoluções 1.3.xx), MULTIPLIQUE por -1 via IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1) em QUANTIDADE, VALORTOTALITEM, VALORBRUTO, VALORLIQUIDO, descontos e rateios!
  * ORÇAMENTOS VÁLIDOS: (v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (${codsOrcamento}).
${comprasRule}
  * NÃO USE em TMOV: DATAABERTURA, DATAENCERRAMENTO, HORASAIDA (ficam vazias no TGA).
- TTIPOMOV (cadastro de tipos de movimento): CODTIPOMOV (PK, liga em TMOV.CODTMV), CODEMPRESA, NOME (descrição oficial do tipo de movimento — útil para distinguir Transferência efetiva vs. Solicitação vs. Ajuste em 4.xx.xx).
- TMOVITENS (itens): IDMOV (FK TMOV), NSEQ, CODEMPRESA, CODPRD (FK TPRODUTO), DESCRICAO (VARCHAR 100), CODUND, QUANTIDADE (sempre qualifique i.QUANTIDADE pois TMOV também tem QUANTIDADE), PRECOUNITARIO, VALORTOTALITEM (bruto do item = QTD * PRECOUNITARIO), VALORDESC, RATEIODESC, RATEIODESCSERV, VALORDESP, RATEIODESP, RATEIOSEGURO, RATEIOFRETE, STATUS ('D'=Normal, 'P'=Parcialmente Atendido, 'A'=Atendido), DATAEMISSAO, DATAHORAINCLUSAO (TIMESTAMP), IDPROMOCAO (FK TPROMOCAO; ATENÇÃO: 0 ou NULL = preço normal; para promoção filtre SEMPRE COALESCE(i.IDPROMOCAO, 0) > 0), CODVEN1, PERCCOM1, CODDEPARTAMENTO${itemCostCols}.
  * Receita líquida do item (padrão TGA): (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0)) [aplicar * -1 em 2.3./1.3.].
  * PROIBIDO (FAN-OUT): JAMAIS use SUM(v.VALORLIQUIDO) ou SUM(v.VALORBRUTO) com JOIN TMOVITENS (multiplica o pedido pela qtd. de itens!). Use a receita líquida do item acima ou separe em 2 consultas.
  * Departamento efetivo do item: IIF(COALESCE(v.CODDEPARTAMENTO, '') = '', p.CODDEPARTAMENTO, v.CODDEPARTAMENTO).
  * NÃO USE em TMOVITENS: VALORLIQUIDO e MARGEMLUCRO (ficam zeradas/nulas no TGA).
- TCONDPGTO (condições de pagamento): CODCONDPGTO (PK), CODEMPRESA, NOME, AVISTA ('T'=À vista, 'F' ou NULL=A prazo), QUANTASVEZES1, PRAZO1, CODFORMA (FK FFORMAPAG), COMISSAO1, COMISSAO2, INATIVO.
- TPROMOCAO (promoções): IDPROMOCAO (PK), CODEMPRESA, DESCRICAO, TIPO ('P'=Percentual, 'V'=Valor), VALOR, DTA_INICIO, DTA_TERMINIO, CODGRUPO, CODFAB, COMISSAO, INATIVO.
- TMOVPAGTO (vínculo venda↔pagamento — opcional): IDMOV (FK TMOV), IDPAGTO (FK TPAGTO), CODEMPRESA.
- TPAGTO (pagamentos da venda — opcional): IDPAGTO (PK), CODEMPRESA, CODFORMA (FK FFORMAPAG), CODCPG, CODCAIXA, VALOR, DATAEMISSAO, DATAVENCIMENTO, QTDPARCELAS, BAIXADO ('T'|'F'), DEBITOCREDITO ('C'|'D'), IDLAN.
- TMOVREL (vínculo cabeçalho origem→destino, ex: orçamento→venda ou venda→NF-e): IDMOVORIGEM (FK TMOV.IDMOV), IDMOVDESTINO (FK TMOV.IDMOV), CODEMPRESA.
- TMOVITENSREL (vínculo item a item entre movimentos): IDMOVORIGEM, NSEQORIGEM, IDMOVDESTINO, NSEQDESTINO, CODEMPRESA, QUANTIDADE, ITEMAGRUPADO, QUANTIDADEOK.`);

  const prodCostCols = allowCostColumns
    ? `, CUSTOUNITARIO (custo padrão oficial do Resumo de Lucro Bruto TGA = NF + rateio frete/impostos), CUSTOMEDIO, ULTPRECOCOMPRA (preço unitário da NF), CUSTOREPOSICAOA, MARGEMBRUTALUCRO, PONTOEQ (custo + custos variáveis)`
    : '';
  const saldoCostCols = allowCostColumns
    ? `, CUSTOUNITARIO, CUSTOMEDIO, ULTPRECOCOMPRA`
    : '';
  const costSectionExtra = allowCostColumns
    ? `
- TPRODCFO (fornecedores por produto): CODPRD (FK TPRODUTO), CODCFO (FK FCFO), CODEMPRESA, ULTPRECO, DATAULTCOMPRA, VALORULTCOMPRA, QTD, CODNOFORNEC.
- TPRODCUSTOHIST (histórico de alterações de custo): CODPRD (FK TPRODUTO), CODEMPRESA, CODFILIAL, CUSTO ('CUSTOMEDIO'|'CUSTOUNITARIO'|'ULTPRECOCOMPRA'), VALORANTERIOR, NOVOVALOR, DATAALTERACAO (TIMESTAMP), IDMOV.
- TPLANILHAPRECO (formação de preço de venda): CODPRD (FK TPRODUTO), CODEMPRESA, CODFILIAL, PRECOUNITARIO (preço da NF), IPI, FRETE, OUTRASDESPESAS, ICMS_ST, CUSTOAQUISICAO, TOTALCUSTOVAR (% custos variáveis), PONTOEQ1..5 (ponto de equilíbrio = custo base + custos variáveis), MARGEMLUCRO (% lucro s/ custo), TAXAMARCACAO (fator markup), PRECOVENDA1..5 (PRECOVENDA1 = PONTOEQ1 * TAXAMARCACAO).`
    : `\n  * RESTRIÇÃO DO CARGO: colunas de custo (CUSTOUNITARIO, CUSTOMEDIO, ULTPRECOCOMPRA, PONTOEQ) e formação de preço NÃO estão autorizadas.`;

  sections.push(`
2. PRODUTOS, CLASSIFICAÇÕES E ESTOQUE:
- TPRODUTO (cadastro): CODPRD (PK), CODEMPRESA, CODIGOREDUZIDO, CODPRDPRINCIPAL (FK TPRODUTO — preenchido em produtos fracionados), QTDEMBALAGEM, NOMEFANTASIA (VARCHAR 80 — NOME PRINCIPAL DO PRODUTO, 100% preenchido), DESCRICAO (BLOB texto longo opcional — frequentemente contém ficha técnica/aplicações; NUNCA usar como nome principal), CODBARRAS, NUMNOFABRIC, NUMNOFABRIC2, NUMNOFABRIC3 (referências do fabricante), NUMERONOCFO (ref. fornecedor), TIPO ('P'=Produto, 'S'=Serviço), UNIDADE, PRECO1, PRECO2, PRECO3, PRECO4, PRECO5, DATABASEPRECO1, DATABASEPRECO2 (DATE — data real da última alteração do respectivo preço; NUNCA use DTULTIMOREAJUSTE, que fica sempre nulo), SALDOGERALFISICO (saldo físico consolidado), SALDOGERALFISICO2 (saldo fiscal consolidado), ESTOQUEMINIMO, ESTOQUEMAXIMO, DTULTIMAVENDA, DTULTIMACOMPRA, CODGRUPO (FK TGRUPO), CODFAB (FK TFAB), CODTIP (FK TTIPOPROD.CODTIPO), CODDEPARTAMENTO (FK GDEPARTAMENTO), NAOESTOCAVEL ('T'|'F'), NAOCOMISSIONADO ('T'|'F'), PERCENTCOMISSAO, INATIVO ('T'=inativo)${prodCostCols}.
  * ATENÇÃO NOME: use SEMPRE p.NOMEFANTASIA (ex.: p.NOMEFANTASIA CONTAINING 'TERMO') e COALESCE(NULLIF(TRIM(p.NOMEFANTASIA), ''), CAST(SUBSTRING(p.DESCRICAO FROM 1 FOR 120) AS VARCHAR(120))) — JAMAIS filtre ou agrupe apenas por p.DESCRICAO (BLOB).
  * FILTRO OFICIAL DE ESTOQUE TGA: p.CODPRDPRINCIPAL IS NULL AND p.TIPO = 'P' AND COALESCE(p.INATIVO, 'F') <> 'T' (evita duplicar produtos fracionados e exclui serviços).
  * Preço de venda oficial desta empresa: ${tabelaPreco} (data de reajuste: ${dataBasePreco}).${tabelaPreco !== 'PRECO1' ? ` ATENÇÃO: use SEMPRE p.${tabelaPreco} como preço de venda desta empresa (use sempre p.${tabelaPreco} conforme tabela comercial principal configurada para esta empresa).` : ''}
- TPRODSALDO (saldos por filial/local): CODPRD (FK TPRODUTO), CODEMPRESA, CODFILIAL, CODLOC (FK TLOCALEST), SALDOFISICO1 (físico principal), SALDOFISICO2 (fiscal), DATAMOVIMENTO, DTULTIMACOMPRA${saldoCostCols}.
  * Saldo principal desta empresa: ${colunaSaldo} (sempre agregue com SUM(s.${colunaSaldo}) por CODPRD; SALDOFISICO3..10 são customizáveis por cliente e não devem ser usados por padrão).
- TGRUPO (grupos/categorias de produto): CODGRUPO (PK), CODEMPRESA, DESCRICAO, CODTIPOPROD (FK TTIPOPROD.CODTIPO), COMISSAO, INATIVO.
- TFAB (fabricantes/marcas): CODFAB (PK), CODEMPRESA, NOME, CIDADE, CODETD, INATIVO.
- TTIPOPROD (tipos de produto): CODTIPO (PK), CODEMPRESA, DESCRICAO, COMISSAO, INATIVO.
- GDEPARTAMENTO (departamentos): CODDEPARTAMENTO (PK), CODEMPRESA, CODFILIAL, NOME, INATIVO.
- TLOCALEST (locais/depósitos de estoque): CODLOC (PK), CODFILIAL, CODEMPRESA, NOME, INATIVO.${costSectionExtra}`);

  sections.push(`
3. CLIENTES, CIDADES, PROPRIEDADES E VENDEDORES:
- FCFO (clientes/fornecedores): CODCFO (PK), CODEMPRESA, NOME, NOMEFANTASIA, CGCCFO (CPF/CNPJ), TIPO ('C'=Cliente, 'F'=Fornecedor, 'A'=Ambos), PESSOAFISJUR ('F'|'J'), CIDADE, IDCIDADE (FK GCIDADE.IDCIDADE), BAIRRO, CODETD (sigla do estado / UF, ex.: 'MT', 'SP'), TELEFONE, TELEFONE2, LIMITECREDITO, DATACRIACAO, DATAULTVENDA, CODTIPOCFO (FK FTIPOCFO), CODREGIAO (FK FREGIAOENTREGA), CODVEN (FK TVENDEDOR), CODCONCEITO (FK FCONCEITOS), ATIVO ('T'=ativo).
  * NOME EXIBIÇÃO CLIENTE/FORNECEDOR: use SEMPRE COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME), pois NOMEFANTASIA frequentemente fica como string vazia '' (não NULL).
  * NÃO USE FCFO.VALOREMABERTO (fica zerado em produção; calcule títulos em aberto via FLAN).
- GCIDADE (cidades oficiais): IDCIDADE (PK), CIDADE, CODETD (sigla UF), CEP, CODIGOIBGE.
- FPROPRIEDADE (propriedades rurais vinculadas a clientes FCFO): ID_PROP (PK), CODEMPRESA, CODCFO (FK FCFO), NOME, LOCALIZACAO, REGIAO, CIDADE, IDCIDADE (FK GCIDADE), CODETD (UF), INSCRIESTADUAL, CADINCRA, MATRICULA, AREATOTAL, AREAPLANTIO, AREAPASTAGEM, AREARESERVA, CODVEN (FK TVENDEDOR), INATIVO ('F'=ativo).
- FTIPOCFO (tipos/categorias de cliente): CODTIPOCFO (PK), CODEMPRESA, DESCRICAO, INATIVO.
- FREGIAOENTREGA (regiões de entrega): CODREGIAO (PK), CODEMPRESA, DESCRICAO, INATIVO.
- FCONCEITOS (conceito/bloqueio comercial de clientes): CODCONCEITO (PK), CODEMPRESA, DESCRICAO, BLOQVENDA ('T'=bloqueado para venda a prazo, 'F'=liberado).
- TVENDEDOR (vendedores): CODVEN (PK), CODEMPRESA, NOME, CARGO, CODFILIAL, COMISSAO1, COMISSAO2, INATIVO ('T'=inativo).`);

  let requireReceberOnlyOnFlan = false;
  if (canSeeAnyFinance) {
    allowedTables.push('FLAN', 'FTIPODOC', 'FCCUSTO', 'FLANRATCCUSTO');
    let finRule = '';
    let ratRule = `  * DC: 'C' = Crédito/Receita, 'D' = Débito/Despesa.`;
    if (canSeeReceber && !canSeePagar) {
      requireReceberOnlyOnFlan = true;
      finRule = `  * RESTRIÇÃO OBRIGATÓRIA DO CARGO: filtre SEMPRE PAGREC = 'R' em FLAN (contas a pagar não autorizado).`;
      ratRule = `  * RESTRIÇÃO OBRIGATÓRIA DO CARGO: filtre SEMPRE DC = 'C' em FLANRATCCUSTO (despesas não autorizadas).`;
    } else if (!canSeeReceber && canSeePagar) {
      finRule = `  * RESTRIÇÃO OBRIGATÓRIA DO CARGO: filtre SEMPRE PAGREC = 'P'.`;
    } else {
      finRule = `  * PAGREC = 'R' (Receber) ou 'P' (Pagar).`;
    }
    sections.push(`
4. FINANCEIRO, TÍTULOS E CENTROS DE CUSTO (DRE):
- FLAN (títulos pagar/receber): IDLAN (PK), CODEMPRESA, CODFILIAL, IDMOV (FK TMOV.IDMOV — vínculo direto com a venda/compra), PAGREC ('R'|'P'), CODCFO (FK FCFO), CODTDO (FK FTIPODOC.CODTIPODOC), CODPORT (portador boleto), CODFORMA (FK FFORMAPAG), CODCAIXA (FK FCAIXA), CODVEN (FK TVENDEDOR), CCUSTO (FK FCCUSTO.COD), CODDEPARTAMENTO, NUMERODOCUMENTO, PARCELA, NUMEROCHEQUE, DATAEMISSAO, DATAVENCIMENTO, DATABAIXA, VALORORIGINAL, VALORBAIXADO, VALORJUROS, VALORMULTA, VALORDESCONTO, JUROSDIA, PERCMULTA, DESCONTADO, INATIVO, STATUSLAN ('A'=Aberto, 'B'=Baixado, 'C'=Cancelado, 'F'=Faturado/Substituído), HISTORICO.
${finRule}
  * FILTROS OFICIAIS TGA EM FLAN: EXCLUA SEMPRE STATUSLAN IN ('C', 'F') (pois 'F' foi refaturado), filtre (INATIVO = 'F' OR INATIVO IS NULL), COALESCE(DESCONTADO, 'F') = 'F' (exclui duplicatas descontadas em banco), e em aberto padrão (NUMEROCHEQUE IS NULL OR TRIM(NUMEROCHEQUE) = '') + LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA com COALESCE(td.CLASSIFICACAO, '') NOT IN ('P', 'V', 'D') (exclui Previsões, Vale Compra e créditos de Devolução DV).
  * Valor original em aberto: COALESCE(VALORORIGINAL - COALESCE(VALORBAIXADO, 0), VALORORIGINAL) com STATUSLAN = 'A' (NÃO use VLR_SALDO, que fica zerado em DP/BO). OBRIGATÓRIO em consultas de saldo em aberto/inadimplência: filtre f.CODTDO IN (${tiposDoc})${ignorarPrevisoes ? " AND (f.CODTDO IS NULL OR f.CODTDO <> 'PRE')" : ''}.
- FTIPODOC (tipos de documento): CODTIPODOC (PK), CODEMPRESA, DESCRICAO, PAGREC, CLASSIFICACAO ('N'=Normal, 'P'=Previsão, 'V'=Vale Compra, 'A'=Adiantamento, 'D'=Devolução/Crédito), PERCJUROS, CARENCIAJUROS, CARENCIAMULTA, INATIVO.
- FCCUSTO (plano de contas / centros de custo): COD (PK), CODEMPRESA, DESCRICAO, TIPO ('C'=Crédito/Receita, 'D'=Débito/Despesa), FIXOOUVARIAVEL ('F'=Fixo, 'V'=Variável), CLASSIFICACAO ('R'=Receita, 'D'=Despesa, 'I'=Investimento, 'O'=Outros), TIPOLANC ('A'=Analítico, 'S'=Sintético), INATIVO.
- FLANRATCCUSTO (rateio por centro de custo): CODEMPRESA, IDLAN, CCUSTO (FK FCCUSTO.COD), ORIGEM ('L'=FLAN, 'E'=FEXTRATO, 'M'=TMOV), DATA, VALOR, DC ('C'|'D'), EFETIVADO ('T'|'F'), INATIVO ('F'=ativo), HISTORICO.
  * REGRA OBRIGATÓRIA EM FLANRATCCUSTO: filtre SEMPRE INATIVO = 'F' e ESCOLHA APENAS 1 ORIGEM ('E' com EFETIVADO = 'T' para regime de caixa efetivo, 'L' para títulos financeiros ou 'M' para movimentos) — JAMAIS some origens misturadas (triplicaria o valor!).
${ratRule}`);
  }

  let requireEntradasOnlyOnExtrato = false;
  if (canSeeCaixa) {
    allowedTables.push(
      'FEXTRATO',
      'FCAIXA',
      'FFORMAPAG',
      'FBANDEIRA',
      'FSESSAOCAIXA',
      'FSESSAOCAIXAFECHAMENTO'
    );
    const canSeeExtratoLanc = canSeeAnyFinance;
    if (canSeeExtratoLanc) {
      allowedTables.push('FEXTRATOLANC');
    }
    let caixaRule = `  * TIPO e SINAL DE VALOR: 'D'=Entrada (VALOR POSITIVO), 'S'=Saída (VALOR NEGATIVO), 'T'=Transferência (VALOR NEGATIVO). Use ABS(VALOR) para exibir/ordenar saídas positivas e SUM(VALOR) direto para saldo líquido (não subtraia um valor já negativo).`;
    let sessaoCols = `SALDOINICIAL, SALDOBAIXADORECEBIDO, SALDOBAIXADOPAGO, SUPRIMENTOFINAL`;
    if (!canSeePagar) {
      requireEntradasOnlyOnExtrato = true;
      caixaRule = `  * RESTRIÇÃO OBRIGATÓRIA DO CARGO: filtre SEMPRE TIPO = 'D' em FEXTRATO (somente entradas em caixa, VALOR positivo; saídas bloqueadas).`;
      sessaoCols = `SALDOINICIAL, SALDOBAIXADORECEBIDO, SUPRIMENTOFINAL (não consulte SALDOBAIXADOPAGO)`;
    }
    const extratoLancLine = canSeeExtratoLanc
      ? `\n- FEXTRATOLANC (vínculo extrato↔título financeiro): IDEXTRATO (FK FEXTRATO), IDLAN (FK FLAN), CODEMPRESA.`
      : '';
    sections.push(`
5. CAIXA, EXTRATOS, BANDEIRAS E SESSÕES PDV:
- FEXTRATO (lançamentos de caixa): IDEXTRATO (PK), CODEMPRESA, CODFILIAL, CODCAIXA (FK FCAIXA), CODFORMA (FK FFORMAPAG), CODBANDEIRA (FK FBANDEIRA), CODCFO (FK FCFO), CCUSTO (FK FCCUSTO.COD), CODDEPARTAMENTO, IDSESSAO (FK FSESSAOCAIXA), TIPO ('D'|'S'|'T'), DATA (DATE), DATACOMPENSACAO, DATAVENCIMENTO, DATADIGITACAO, DATACANCELAMENTO, VALOR (sinalado), ETAXACARTAO ('T'=taxa automática de cartão), COMPENSADO ('T'|'F'), IDEXTTRANSF (preenchido nos 2 lados de transferências internas entre contas), CODCAIXATRANSF (caixa destino da transferência), ECHEQUE, PREDATADO, NUMEROCHEQUE, HISTORICO.
  * FILTRO OFICIAL DE EXTRATO TGA: (c.INATIVO IS NULL OR c.INATIVO = 'F') AND e.DATACANCELAMENTO IS NULL. ATENÇÃO: FEXTRATO NÃO possui coluna INATIVO (somente FCAIXA.INATIVO e FEXTRATO.DATACANCELAMENTO IS NULL), e NÃO filtre DATAESTORNO IS NULL (no TGA, DATAESTORNO é preenchido em transferências legítimas de liquidação de cartão/cheque entre caixas!).
  * TRANSFERÊNCIAS INTERNAS ENTRE CONTAS (ZERO DUPLA CONTAGEM): transferências entre caixas/bancos (ex.: Caixa Cartão → Banco) geram pares simétricos ('S' negativo + 'D' positivo) ligados por IDEXTTRANSF. Ao apurar entradas e saídas reais do negócio (ex.: ponte Faturamento × Caixa), exclua transferências com (e.TIPO <> 'T' AND e.IDEXTTRANSF IS NULL AND e.CODCAIXATRANSF IS NULL), mantendo separadamente taxas de cartão (e.ETAXACARTAO = 'T') como saída real!
  * COMPENSADO vs. NÃO COMPENSADO: Total Créditos = SUM(CASE WHEN VALOR >= 0 THEN VALOR ELSE 0 END); Total Débitos = SUM(CASE WHEN VALOR < 0 THEN ABS(VALOR) ELSE 0 END); Saldo efetivo compensado = SUM(CASE WHEN COMPENSADO = 'T' THEN VALOR ELSE 0 END); Não Compensado (cartões/cheques) = SUM(CASE WHEN COALESCE(COMPENSADO,'F') <> 'T' THEN VALOR ELSE 0 END).
  * SALDO DO PERÍODO vs. ACUMULADO: para movimento do período some BETWEEN dataInicio AND dataFim; para saldo acumulado da conta até dataFim some COALESCE(c.SALDOINICIAL, 0) + SUM(e.VALOR) com e.DATA <= dataFim (informe sempre qual base exibiu).
${caixaRule}${codCaixa ? `\n  * Caixa padrão desta empresa: TRIM(CODCAIXA) = '${codCaixa}'.` : ''}${extratoLancLine}
- FCAIXA (caixas/contas): CODCAIXA (PK), CODEMPRESA, DESCRICAO, CLASSIFICACAO ('B'=Banco, 'C'=Caixa), SALDOINICIAL, LIMITE, INATIVO ('F' ou NULL = ativo). NÃO use SALDOINSTANTANEO (fica zerado em produção; calcule saldo via FEXTRATO).
- FFORMAPAG (formas de pagamento): CODFORMA (PK), CODEMPRESA, DESCRICAO, TIPOFORMAPAG, TAXAADMIN, QTDMAXPARCELA, INATIVO.
- FBANDEIRA (bandeiras de cartão): CODBANDEIRA (PK), DESCRICAO, INATIVO.
- FSESSAOCAIXA (turnos/aberturas de caixa PDV — OPCIONAL, nem toda empresa usa): IDSESSAO (PK), CODEMPRESA, CODCAIXA, CODFILIAL, NUMEROCAIXA, DATAHORAABERTURA, DATAHORAFECHAMENTO, ${sessaoCols}.
- FSESSAOCAIXAFECHAMENTO (fechamento/quebra por forma — OPCIONAL): IDSESSAO (FK FSESSAOCAIXA), CODEMPRESA, CODFORMA (FK FFORMAPAG), VALORCALCULADO, VALORINFORMADO, DIFERENCA, SALDO.
  * REGRA DE CAIXA: use SEMPRE FEXTRATO como fonte primária de caixa; consulte OBRIGATORIAMENTE FSESSAOCAIXA/FSESSAOCAIXAFECHAMENTO quando perguntarem sobre abertura/fechamento de turno ou quebra de caixa (citando sempre os valores em R$ das diferenças encontradas); somente após confirmar 0 registros na consulta, informe explicitamente que a empresa não utiliza controle de turnos e apresente o resumo via FEXTRATO.`);
  }

  const recipes: string[] = [
    `1. Mapa de Calor (Dia da Semana × Horário de Pico): em TMOV v (vendas válidas ${codsVenda}, sem cancelados, janela padrão 90d), execute OBRIGATORIAMENTE 2 consultas separadas (NUNCA uma única tabela cruzada DIA × HORA com FIRST 30 que corta os dados!): (1) SELECT FIRST 7 agrupando por EXTRACT(WEEKDAY FROM v.DATAEMISSAO) com COUNT(DISTINCT v.DATAEMISSAO) AS DIAS_ABERTOS, COUNT(*) AS QTD_VENDAS, SUM(v.VALORLIQUIDO) AS FATURAMENTO e CAST(SUM(v.VALORLIQUIDO) / NULLIF(COUNT(DISTINCT v.DATAEMISSAO), 0) AS NUMERIC(12,2)) AS MEDIA_POR_DIA_ABERTO (evita distorção de feriados/domingos); e (2) SELECT FIRST 24 agrupando por EXTRACT(HOUR FROM v.HORARIOEMISSAO) com COUNT(*) AS QTD_VENDAS, SUM(v.VALORLIQUIDO) AS FATURAMENTO e AVG(v.VALORLIQUIDO) AS TICKET_MEDIO.`,
    `2. Cesta de Compras / Cross-Sell: faça self-join usando tabela derivada com DISTINCT (IDMOV, CODPRD) para evitar duplicidade de linhas repetidas no mesmo pedido: FROM (SELECT DISTINCT i.IDMOV, i.CODPRD FROM TMOVITENS i JOIN TMOV v ON v.IDMOV=i.IDMOV AND v.CODEMPRESA=i.CODEMPRESA WHERE vendas válidas últimos 90d) a JOIN (...) b ON b.IDMOV=a.IDMOV AND a.CODPRD < b.CODPRD, retornando vezes juntos + % de afinidade sobre o total de vendas de cada item (mín. 5 ocorrências).`,
    `3. Funil Real de Orçamentos & Dinheiro Esfriando: em uma tabela derivada partindo dos orçamentos filtrados no período (TMOV vo com ${codsOrcamento}, últimos 90d, sem cancelados), faça LEFT JOIN em TMOVREL r1 -> TMOV vd1 (vendas válidas ${codsVenda}) E também em 2º salto para empresas com O.S./pré-venda intermediária (LEFT JOIN TMOV vm ON vm.IDMOV=r1.IDMOVDESTINO AND vm.CODEMPRESA=r1.CODEMPRESA AND vd1.IDMOV IS NULL AND (vm.STATUS IS NULL OR vm.STATUS<>'C') AND vm.DATACANCELAMENTOMOV IS NULL LEFT JOIN TMOVREL r2 ON r2.IDMOVORIGEM=vm.IDMOV AND r2.CODEMPRESA=vm.CODEMPRESA LEFT JOIN TMOV vd2 ON vd2.IDMOV=r2.IDMOVDESTINO AND vd2.CODEMPRESA=r2.CODEMPRESA AND vd2.CODTMV IN (${codsVenda}) AND (vd2.STATUS IS NULL OR vd2.STATUS<>'C') AND vd2.DATACANCELAMENTOMOV IS NULL), colapsando por GROUP BY vo.IDMOV, vo.CODVEN1, vo.DATAEMISSAO, vo.VALORLIQUIDO com MIN(COALESCE(vd1.DATAEMISSAO, vd2.DATAEMISSAO)) AS DT_VENDA (evita dupla contagem e roda em <60ms!). Execute 1 consulta âncora consolidada geral (sem GROUP BY vendedor) trazendo TOTAL_ORCAMENTOS, VALOR_ORCAMENTOS, CONVERTIDOS, VALOR_CONVERTIDO, CONV_QTD_PCT, CONV_VAL_PCT e TEMPO_MEDIO_DIAS já calculados no SQL (NUNCA some linhas de vendedores mentalmente!) + 1 consulta agrupada por vendedor com os mesmos percentuais calculados no SQL. Liste também os Top 5 maiores orçamentos abertos recentes quando solicitado.`,
    `4. Índice de Devoluções (Produto, Marca e Vendedor): combine vendas (${codsVenda}) + devoluções de venda (${codsDevolVendaSql})${allowPurchaseMovements ? ` + entradas líquidas de compra (${codsCompraSql} menos ${codsDevolCompraSql} com sinal -1)` : ''} nos últimos 90d. Exiba Qtd/Valor Vendido${allowPurchaseMovements ? ', Qtd/Valor de Entradas Líquidas' : ''} e Qtd/Valor Devolvido + taxa % (NUNCA divida por zero: se venda no período = 0, informe "venda anterior ao período"!). Priorize o ranking pelo valor devolvido (R$) + nº de ocorrências. No corte por vendedor, alerte caso devoluções emitidas pelo cliente estejam concentradas em um operador administrativo.`,
    `5. Estoque Encalhado (Dinheiro Parado): filtre TPRODUTO p com p.CODPRDPRINCIPAL IS NULL AND p.TIPO = 'P' AND COALESCE(p.INATIVO,'F') <> 'T' AND COALESCE(p.SALDOGERALFISICO,0) > 0. Cruzar com a última venda (${codsVenda}) em tabela derivada${allowPurchaseMovements ? ` E com a última compra (${codsCompraSql}) para EXCLUIR (ou separar em linha própria) itens comprados nos últimos 90 dias (evita classificar reposição nova como encalhe!)` : ''}. Traga âncora do estoque ativo total, faixas (≤90d, 91–180d, >180d, nunca vendeu) e Top 5 parados (>180d) valorados por ${allowCostColumns ? `CUSTOUNITARIO (capital empatado) + ${tabelaPreco}` : `${tabelaPreco} (valor a preço de venda, sem custo)`}.`,
    `6. Risco Iminente de Ruptura (Cobertura em Dias): calcule o giro líquido dos últimos 60 dias (${codsVenda} abatendo ${codsDevolVendaSql} com sinal -1) exigindo recorrência mínima (>= 5 vendas distintas no período, evitando compras avulsas sob encomenda). Separe em 3 blocos ordenados por faturamento dos últimos 60d: (a) Crítico — cobertura <= 15 dias (SALDOGERALFISICO / (QTD_60D / 60.0)); (b) Já zerados (SALDOGERALFISICO = 0) com alta demanda; (c) Saldo negativo (SALDOGERALFISICO < 0) como alerta de inventário/nota de entrada pendente.`,
    `7. Faturamento por Grupo / Marca / Condição de Pagamento / Churn de Clientes: faça JOIN TMOVITENS → TMOV → TPRODUTO → TGRUPO/TFAB/TTIPOPROD (ou TMOV → TCONDPGTO.AVISTA para À Vista vs. A Prazo; ou clientes com COUNT(v.IDMOV) >= 2 e MAX(v.DATAEMISSAO) < DATEADD(-60 DAY TO CURRENT_DATE) para inatividade).`,
  ];

  if (allowCostColumns) {
    recipes.push(
      `8. Alarme de Custo que Subiu sem Reajuste de Preço: faça JOIN de TPRODCUSTOHIST h com a última alteração de cada produto no período (subconsulta GROUP BY CODPRD, CODEMPRESA com MAX(DATAALTERACAO)) e JOIN TPRODUTO p ON p.CODPRD=h.CODPRD AND p.CODEMPRESA=h.CODEMPRESA, filtrando WHERE h.CUSTO='CUSTOUNITARIO' AND COALESCE(h.VALORANTERIOR,0)>0 AND h.NOVOVALOR > h.VALORANTERIOR * 1.05 AND p.CODPRDPRINCIPAL IS NULL AND p.TIPO='P' AND COALESCE(p.INATIVO,'F')<>'T' AND COALESCE(p.${tabelaPreco},0)>0 AND (p.${dataBasePreco} IS NULL OR p.${dataBasePreco} < CAST(h.DATAALTERACAO AS DATE)). Retorne TODOS os itens qualificados (tanto os que ainda mantêm margem positiva reduzida quanto os que ficaram abaixo do custo!), selecionando p.CODPRD, p.NOMEFANTASIA, h.VALORANTERIOR, h.NOVOVALOR, CAST(((h.NOVOVALOR - h.VALORANTERIOR) * 100.0 / h.VALORANTERIOR) AS NUMERIC(10,2)) AS ALTA_PCT, p.${tabelaPreco} AS PRECO_VENDA, p.${dataBasePreco} AS DATA_PRECO, p.SALDOGERALFISICO, IIF(p.${tabelaPreco} > h.NOVOVALOR, 'Margem reduzida', 'Abaixo do custo') AS ALERTA, ordenados por ALTA_PCT DESC (e informe a contagem total de itens afetados via consulta âncora).`
    );
    recipes.push(
      `9. Lucro Bruto, Falsos Campeões & Desconto vs. Lucro por Vendedor (padrão oficial TGA): venda líquida = SUM(sinal * (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0))) — JAMAIS use SUM(v.VALORLIQUIDO) com JOIN TMOVITENS!; custo padrão oficial TGA (*Resumo de Lucro Bruto — Custo Unit. Atual*) = SUM(sinal * i.QUANTIDADE * COALESCE(p.CUSTOUNITARIO, 0)) (use i.CUSTOUNITARIO somente se pedirem custo histórico da época da venda, ou p.CUSTOMEDIO se pedirem custo médio). Na consulta âncora geral, calcule diretamente no SQL VENDA_LIQ, CUSTO_TOTAL, LUCRO_BRUTO, MARGEM_PCT ((LUCRO/VENDA)*100) e MARKUP_PCT ((LUCRO/CUSTO)*100) para evitar erro de arredondamento mental, sempre rotulando **Margem Bruta (% s/ venda)** e **Markup (% s/ custo)**. Para Falsos Campeões, pegue os Top 25 em faturamento (FROM (SELECT FIRST 25 ... ORDER BY VENDA DESC) t), filtre WHERE t.MARGEM_PCT < media_loja e ordene por ORDER BY t.MARGEM_PCT ASC — PROIBIDO filtrar LUCRO > 0 ou MARGEM > 0 no HAVING/WHERE, pois itens vendidos com margem NEGATIVA (prejuízo) são os falsos campeões mais graves! Para Desconto vs. Lucro por Vendedor, SEMPRE exiba Vendas (${codsVenda}) e Devoluções (${codsDevolVendaSql}) em colunas separadas e avise se algum código concentrar devoluções administrativas.`
    );
    recipes.push(
      `10. Concentração & Variação de Preço por Fornecedor: para compras líquidas por fornecedor, combine compras (${codsCompraSql}) e devoluções de compra (${codsDevolCompraSql} com sinal -1), usando COALESCE(NULLIF(TRIM(c.NOMEFANTASIA),''), c.NOME) e trazendo âncora total de compras + % de cada fornecedor. Para diferença de preço entre fornecedores no mesmo produto (últimos 12 meses), use apenas entradas de compra (${codsCompraSql}) agrupando por (CODPRD, CODUND, CODCFO) com >= 2 fornecedores na mesma unidade CODUND e volume relevante; sinalize variações extremas (>100%) como possível diferença de embalagem/imposto/frete na NF.`
    );
  }

  recipes.push(
    `${recipes.length + 1}. Comissão sobre Faturamento: filtre COALESCE(p.NAOCOMISSIONADO,'F') = 'F' e aplique a cascata de % do TGA via COALESCE(NULLIF(i.PERCCOM1,0), NULLIF(pr.COMISSAO,0), NULLIF(p.PERCENTCOMISSAO,0), NULLIF(g.COMISSAO,0), NULLIF(tp.COMISSAO,0), NULLIF(v.PERCCOMISSAO,0), NULLIF(cp.COMISSAO1,0), vd.COMISSAO1, 0) sobre a receita líquida do item (abatendo devoluções com sinal -1 e considerando também v.DATASAIDA nas devoluções).`
  );

  if (canSeeAnyFinance) {
    recipes.push(
      `${recipes.length + 1}. Aging List de Inadimplência & Pagadores Crônicos: em FLAN f LEFT JOIN FTIPODOC td ON td.CODTIPODOC=f.CODTDO AND td.CODEMPRESA=f.CODEMPRESA (PAGREC='R', STATUSLAN='A', INATIVO='F'/NULL, DESCONTADO='F', sem cheque, COALESCE(td.CLASSIFICACAO,'') NOT IN ('P','V','A','D')), classifique por (CURRENT_DATE - f.DATAVENCIMENTO) em faixas (A vencer, 1–15d, 16–30d, 31–60d, 61–90d, >90d) trazendo âncora total da carteira + Top 5 inadimplentes com LEFT JOIN FCONCEITOS fc ON fc.CODCONCEITO=c.CODCONCEITO AND fc.CODEMPRESA=c.CODEMPRESA projetando SEMPRE CASE WHEN fc.BLOQVENDA = 'T' THEN 'Bloqueado' ELSE 'Liberado' END AS SITUACAO_CREDITO (em linguagem humana — jamais exiba 'BLOQVENDA' nem 'T'/'F' na tabela ou texto!). Para Pagadores Crônicos (últimos 12m, PAGREC='R', STATUSLAN='B', >= 5 títulos, CODCFO <> 'C00000'), faça OBRIGATORIAMENTE JOIN FCFO c ON c.CODCFO=f.CODCFO AND c.CODEMPRESA=f.CODEMPRESA LEFT JOIN FTIPODOC td ON td.CODTIPODOC=f.CODTDO AND td.CODEMPRESA=f.CODEMPRESA filtrando COALESCE(TRIM(c.TIPO),'C') IN ('C','A') (exclui fornecedores TIPO='F'), COALESCE(TRIM(td.CLASSIFICACAO),'') NOT IN ('P','V','A','D') (exclui devoluções DV e previsões), COALESCE(TRIM(f.CODTDO),'') NOT IN ('PRE','PRV') e (f.DATABAIXA - f.DATAVENCIMENTO) BETWEEN -90 AND 365 (proteção contra datas digitadas erradas!), usando AVG(CAST((f.DATABAIXA - f.DATAVENCIMENTO) AS NUMERIC(10,2))).`
    );
    recipes.push(
      `${recipes.length + 1}. Receitas ou Despesas por Centro de Custo: em FLANRATCCUSTO filtre SEMPRE r.INATIVO = 'F' e APENAS 1 ORIGEM ('E' com EFETIVADO='T' para caixa efetivo, 'L' títulos ou 'M' movimentos) — ou faça JOIN FLAN f / FEXTRATO e com FCCUSTO cc, respeitando PAGREC/DC/TIPO do cargo.`
    );
  }

  if (canSeeCaixa && canSeePagar && canSeeAnyFinance) {
    recipes.push(
      `${recipes.length + 1}. Ponte Executiva "Faturei X, Cadê o Dinheiro?": (1) Faturamento líquido do período em TMOV (${codsVenda} menos ${codsDevolVendaSql} com sinal -1) quebrado em À Vista vs. A Prazo (TCONDPGTO.AVISTA); (2) Entradas e Saídas REAIS de caixa em FEXTRATO (DATACANCELAMENTO IS NULL, caixa ativo, sem transferências internas), retornando explicitamente 4 colunas no SQL para zero ambiguidade: ENTRADAS_REAIS (VALOR >= 0 AND TIPO <> 'T' AND IDEXTTRANSF IS NULL AND CODCAIXATRANSF IS NULL), SAIDAS_SEM_TAXA (VALOR < 0 AND TIPO <> 'T' AND IDEXTTRANSF IS NULL AND CODCAIXATRANSF IS NULL AND COALESCE(ETAXACARTAO,'F') <> 'T'), TAXAS_CARTAO (VALOR < 0 AND COALESCE(ETAXACARTAO,'F') = 'T') e SAIDAS_REAIS_TOTAL (VALOR < 0 AND ((TIPO <> 'T' AND IDEXTTRANSF IS NULL AND CODCAIXATRANSF IS NULL) OR COALESCE(ETAXACARTAO,'F') = 'T')); (3) Top 5 destinos das saídas via FLANRATCCUSTO (ORIGEM='E', EFETIVADO='T', INATIVO='F', DC='D'); (4) Títulos gerados no período ainda em aberto em FLAN + pressão de contas a pagar dos próximos 30 dias.`
    );
  }

  const enforceBranchFilter = Boolean(
    branchContext &&
      (branchContext.hasUserRestriction || branchContext.hasInactiveConfigured) &&
      branchContext.permittedBranches.length > 0
  );
  const allowedCodFiliais = enforceBranchFilter
    ? branchContext!.permittedBranches.map((b) => b.codfilial)
    : undefined;

  let branchSchemaSection = '';
  if (
    branchContext &&
    branchContext.permittedBranches.length > 0 &&
    (branchContext.multiBranchEnabled || branchContext.hasUserRestriction)
  ) {
    const branchList = branchContext.permittedBranches
      .map((b) => `${b.codfilial} = ${b.label}${b.cidade ? ` (${b.cidade})` : ''}`)
      .join('; ');
    const activeLabel =
      branchContext.activeFilial !== null
        ? branchContext.permittedBranches.find((b) => b.codfilial === branchContext.activeFilial)
            ?.label || `Filial ${branchContext.activeFilial}`
        : 'Todas as filiais permitidas';

    const mandatoryLine = enforceBranchFilter
      ? `\n- **FILTRO OBRIGATÓRIO DE SEGURANÇA:** em toda consulta que usar TMOV, FLAN, FEXTRATO, TPRODSALDO, FSESSAOCAIXA, TPRODCUSTOHIST ou TPLANILHAPRECO, inclua obrigatoriamente CODFILIAL = X ou CODFILIAL IN (${allowedCodFiliais!.join(', ')}). NUNCA use SALDOGERALFISICO/SALDOGERALFISICO2 — use SUM(s.${colunaSaldo}) em TPRODSALDO filtrado por CODFILIAL. Em FLANRATCCUSTO, faça JOIN com FLAN, FEXTRATO ou TMOV filtrado por CODFILIAL.`
      : '';

    const defaultScopeLine =
      branchContext.activeFilial !== null
        ? `\n- Escopo padrão atual selecionado no app: **${activeLabel}** (CODFILIAL = ${branchContext.activeFilial}). Filtre OBRIGATORIAMENTE por CODFILIAL = ${branchContext.activeFilial} em TMOV, FLAN, FEXTRATO e TPRODSALDO — JAMAIS use SALDOGERALFISICO/SALDOGERALFISICO2 (use SUM(s.${colunaSaldo}) em TPRODSALDO WHERE s.CODFILIAL = ${branchContext.activeFilial}), exceto se o usuário pedir explicitamente outra filial autorizada ou comparação entre filiais.`
        : `\n- Escopo padrão atual selecionado no app: **Todas as filiais permitidas**. Em perguntas gerais consolidadas, traga o total consolidado e, quando útil, quebre por CODFILIAL usando os nomes oficiais acima na resposta. Se o usuário mencionar uma filial específica na pergunta, filtre apenas aquele CODFILIAL.`;

    branchSchemaSection = `\nCONTEXTO DE FILIAIS (GFILIAL É RESTRITA — USE ESTE MAPA OFICIAL):
- Filiais autorizadas: [${branchList}].${defaultScopeLine}${mandatoryLine}
`;
  }

  const schemaPrompt = `
DICIONÁRIO HOMOLOGADO DO ERP (FIREBIRD 5.0 - TGA.FDB v2.7 - MODO ANÁLISE AVANÇADA):
Use EXCLUSIVAMENTE as tabelas abaixo em "executar_consulta_leitura_segura": [${allowedTables.join(', ')}].
${branchSchemaSection}${sections.join('\n')}

REGRAS OBRIGATÓRIAS DE SINTAXE E SEGURANÇA FIREBIRD 5.0:
- Liste SEMPRE colunas explícitas no SELECT (JAMAIS use SELECT * ou alias.*; COUNT(*) é permitido).
- Limite de linhas: use sempre SELECT FIRST N (JAMAIS LIMIT ou TOP; teto máximo 50 linhas; se omitido, aplica FIRST 30). Para rankings e listagens em que o usuário NÃO especificar a quantidade, use por padrão SELECT FIRST 5 (Top 5); para séries fechadas (horas do dia = FIRST 24, dias da semana = FIRST 7, meses = FIRST 12) traga a série necessária; se o usuário pedir explicitamente uma quantidade (ex.: "Top 15", "Top 20"), use exatamente o número pedido.
- Janela de período padrão: quando o usuário NÃO informar data/período em análises de picos, tendências, rankings ou comportamento, aplique por padrão os últimos 90 dias (DATEADD(-90 DAY TO CURRENT_DATE) até CURRENT_DATE) — ou o histórico completo se ele pedir explicitamente "geral"/"histórico" — e SEMPRE informe claramente na resposta qual período foi analisado.
- Inicie sempre com SELECT (para subconsulta, use tabela derivada em FROM (SELECT ...) t; não use WITH).
- Diferença em dias entre duas colunas DATE no Firebird: prefira aritmética direta (CURRENT_DATE - f.DATAVENCIMENTO) ou (f.DATABAIXA - f.DATAVENCIMENTO) em vez de DATEDIFF(... FROM ...).
- Não inclua comentários SQL (-- ou /* */) nem múltiplos comandos (;).
- Em JOINs entre tabelas do ERP, inclua CODEMPRESA quando ambas possuírem a coluna (ex.: ON p.CODPRD = i.CODPRD AND p.CODEMPRESA = i.CODEMPRESA) e qualifique sempre colunas com alias (ex.: i.QUANTIDADE, v.DATAEMISSAO).
- Dia da semana: EXTRACT(WEEKDAY FROM v.DATAEMISSAO) -> 0=Domingo, 1=Segunda, 2=Terça, 3=Quarta, 4=Quinta, 5=Sexta, 6=Sábado.
- Hora da venda: EXTRACT(HOUR FROM v.HORARIOEMISSAO) -> 0 a 23.
- Datas relativas: CURRENT_DATE, DATEADD(-30 DAY TO CURRENT_DATE), DATEADD(-90 DAY TO CURRENT_DATE).
- Busca textual case-insensitive: CONTAINING (ex.: p.NOMEFANTASIA CONTAINING 'CIMENTO') ou UPPER(col) LIKE UPPER('%texto%'). JAMAIS use ILIKE.
- Em GROUP BY, repita a expressão ou use a posição da coluna (ex.: GROUP BY 1, 2), nunca o alias.

RECEITAS ANALÍTICAS HOMOLOGADAS:
${recipes.join('\n')}
`;

    return {
    schemaPrompt,
    allowedTables,
    requireReceberOnlyOnFlan,
    requireEntradasOnlyOnExtrato,
    allowCostColumns,
    allowPurchaseMovements,
    allowedCodFiliais,
    enforceBranchFilter,
    activeFilial: branchContext?.activeFilial ?? null,
    ignorarPrevisoes,
    tiposDocumentoFinanceiro: tiposDocArr,
  };
}
