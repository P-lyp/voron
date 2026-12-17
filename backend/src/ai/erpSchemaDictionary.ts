import { CompanyDTO, RolePermissions, UserRole } from '@ai-db/shared';

export interface SchemaContextResult {
  schemaPrompt: string;
  allowedTables: string[];
  requireReceberOnlyOnFlan: boolean;
  requireEntradasOnlyOnExtrato: boolean;
  allowCostColumns: boolean;
  allowPurchaseMovements: boolean;
}

export interface SqlValidationOptions {
  allowedTables: string[];
  requireReceberOnlyOnFlan?: boolean;
  requireEntradasOnlyOnExtrato?: boolean;
  allowCostColumns?: boolean;
  allowPurchaseMovements?: boolean;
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
  /\bCUSTOVARIAVEIS\b/,
  /\bCUSTOFIXO\b/,
  /\bMARGEMBRUTALUCRO\d*\b/,
  /\bMARGEMLUCRO(?:FISC|FORNEC)?\b/,
  /\bMARGEMMINIMA\b/,
  /\bPONTOEQUILIBRIO\b/,
  /\bPONTOEQ\b/,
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

  // Neutraliza FROM interno de funções SQL padrão do Firebird
  cleaned = cleaned.replace(
    /\bEXTRACT\s*\(\s*(?:YEAR|MONTH|DAY|WEEKDAY|YEARDAY|HOUR|MINUTE|SECOND|MILLISECOND|WEEK)\s+FROM\b/g,
    'EXTRACT(PART IN_FUNC'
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
  userRole?: UserRole | string
): SchemaContextResult {
  const codsVenda = (company?.businessRules?.movimentos?.venda || ['2.2.03'])
    .map((c) => `'${c}'`)
    .join(', ');
  const codsOrcamento = (company?.businessRules?.movimentos?.orcamento || ['2.2.01'])
    .map((c) => `'${c}'`)
    .join(', ');
  const tiposDoc = (company?.businessRules?.financeiro?.tiposDocumento || ['DP', 'BO'])
    .map((c) => `'${c}'`)
    .join(', ');
  const ignorarPrevisoes = company?.businessRules?.financeiro?.ignorarPrevisoes !== false;
  const codCaixa = company?.businessRules?.financeiro?.codCaixa?.trim();
  const tabelaPreco = company?.businessRules?.itens?.tabelaPreco === 'PRECO2' ? 'PRECO2' : 'PRECO1';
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
  ];

  if (allowCostColumns) {
    allowedTables.push('TPRODCFO', 'TPRODCUSTOHIST');
  }

  const sections: string[] = [];

  const comprasRule = allowPurchaseMovements
    ? `  * TAXONOMIA CODTMV: 1.1.xx=Pedidos/Solicitações de compra, 1.2.xx=Compras/Entradas, 1.3.xx=Devoluções de compra, 2.1.xx=Orçamentos/Pré-vendas, 2.2.xx=Vendas/Saídas/NFs, 2.3.xx=Devoluções de venda, 4.xx.xx=Ajustes/Transferências de estoque.
  * COMPRAS/DEVOLUÇÕES/AJUSTES (quando solicitado): filtre em TMOV v.STATUS <> 'C' AND v.DATACANCELAMENTOMOV IS NULL usando o prefixo específico (ex.: v.CODTMV STARTING WITH '1.2.' para compras, '1.3.' devol. compra, '2.3.' devol. venda, '4.' ajustes).`
    : `  * TAXONOMIA CODTMV (clientes): 2.1.xx=Orçamentos/Pré-vendas, 2.2.xx=Vendas/Saídas/NFs, 2.3.xx=Devoluções de venda.
  * RESTRIÇÃO DO CARGO: consulte apenas vendas (${codsVenda}), orçamentos (${codsOrcamento}) e devoluções de venda ('2.3.') em TMOV; movimentações de compras/entradas (1.x.xx) não estão autorizadas.`;

  const itemCostCols = allowCostColumns
    ? `, CUSTOMEDIO, CUSTOUNITARIO (custo histórico registrado no momento da venda)`
    : '';

  sections.push(`
1. VENDAS, ORÇAMENTOS, CONDIÇÕES DE PAGAMENTO E CONVERSÃO:
- REGRA DE FILIAIS TGA: o sistema trabalha com 1 empresa única e separa unidades/lojas pelo campo CODFILIAL nas tabelas de processo (ex.: filial 1 = CODFILIAL = 1, filial 2 = CODFILIAL = 2).
- TMOV (cabeçalho): IDMOV (PK), CODEMPRESA, CODFILIAL (código da filial: 1, 2...), CODLOC (FK TLOCALEST), CODTMV (código do tipo de movimento), NUMEROMOV, DATAEMISSAO (DATE), DATASAIDA (DATE — em devoluções 2.3.xx pode indicar entrada na loja), HORARIOEMISSAO (TIMESTAMP com hora/minuto real da venda — use para horários de pico), VALORBRUTO, VALORDESC, VALORDESCSERV, VALORDESCITENS, VALORFRETE, VALORDESP, VALORTROCA, VALORLIQUIDO, STATUS ('N'=Normal, 'F'=Faturado, 'P'=Parc. Quitado, 'Q'=Quitado, 'A'=A Faturar, 'R'=Refaturado [venda válida cujos títulos FLAN foram refaturados], 'C'=Cancelado), DATACANCELAMENTOMOV, STATUSPEDIDO ('D' ou vazio=Pendente, 'P'=Parcialmente Atendido, 'A'=Atendido), STATUS2 (Ordens de Serviço: 'A'=Em Aberto, 'S'=Em Serviço, 'E'=Encerrado), REGISTRADA (NULL=não config., 1=pendente registro, 2=registrada), NFEFINALIDADEEMISSAO (0/1=Normal, 2=Complementar, 3=Ajuste, 4=Devolução), CODCFO (FK FCFO), NOMECONSUMIDOR (nome real digitado quando cliente for C00000 CONSUMIDOR), CODVEN1 (FK TVENDEDOR.CODVEN), CODVEN2, PERCCOMISSAO, CODCPG (FK TCONDPGTO.CODCONDPGTO), CODCCUSTO (FK FCCUSTO.COD), CODDEPARTAMENTO (FK GDEPARTAMENTO), IDSESSAO (FK FSESSAOCAIXA), ID_PROP (FK FPROPRIEDADE), NUMPARCELAS.
  * VENDAS VÁLIDAS: (v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (${codsVenda}). JAMAIS use CODTMV STARTING WITH '2.2.' para somar faturamento (evita duplicar Pedido + NF-e + Permuta).
  * DESCONTO TOTAL CABEÇALHO: (COALESCE(v.VALORDESC, 0) + COALESCE(v.VALORDESCSERV, 0)).
  * DEVOLUÇÕES (2.3.xx e 1.3.xx): são gravadas com valores/quantidades POSITIVOS no TGA! Sempre que combinar vendas + devoluções 2.3.xx (ou compras + devoluções 1.3.xx), MULTIPLIQUE por -1 via IIF(SUBSTRING(v.CODTMV FROM 1 FOR 4) IN ('2.3.','1.3.'), -1, 1) em QUANTIDADE, VALORTOTALITEM, VALORBRUTO, VALORLIQUIDO, descontos e rateios!
  * ORÇAMENTOS VÁLIDOS: (v.STATUS IS NULL OR v.STATUS <> 'C') AND v.DATACANCELAMENTOMOV IS NULL AND v.CODTMV IN (${codsOrcamento}).
${comprasRule}
  * NÃO USE em TMOV: DATAABERTURA, DATAENCERRAMENTO, HORASAIDA (ficam vazias no TGA).
- TMOVITENS (itens): IDMOV (FK TMOV), NSEQ, CODEMPRESA, CODPRD (FK TPRODUTO), DESCRICAO (VARCHAR 100), CODUND, QUANTIDADE (sempre qualifique i.QUANTIDADE pois TMOV também tem QUANTIDADE), PRECOUNITARIO, VALORTOTALITEM (bruto do item = QTD * PRECOUNITARIO), VALORDESC, RATEIODESC, RATEIODESCSERV, VALORDESP, RATEIODESP, RATEIOSEGURO, RATEIOFRETE, STATUS ('D'=Normal, 'P'=Parcialmente Atendido, 'A'=Atendido), DATAEMISSAO, DATAHORAINCLUSAO (TIMESTAMP), IDPROMOCAO (FK TPROMOCAO; ATENÇÃO: 0 ou NULL = preço normal; para promoção filtre SEMPRE COALESCE(i.IDPROMOCAO, 0) > 0), CODVEN1, PERCCOM1, CODDEPARTAMENTO${itemCostCols}.
  * Receita líquida do item (padrão TGA): (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0)) [aplicar * -1 em 2.3./1.3.].
  * Departamento efetivo do item: IIF(COALESCE(v.CODDEPARTAMENTO, '') = '', p.CODDEPARTAMENTO, v.CODDEPARTAMENTO).
  * NÃO USE em TMOVITENS: VALORLIQUIDO e MARGEMLUCRO (ficam zeradas/nulas no TGA).
- TCONDPGTO (condições de pagamento): CODCONDPGTO (PK), CODEMPRESA, NOME, AVISTA ('T'=À vista, 'F' ou NULL=A prazo), QUANTASVEZES1, PRAZO1, CODFORMA (FK FFORMAPAG), COMISSAO1, COMISSAO2, INATIVO.
- TPROMOCAO (promoções): IDPROMOCAO (PK), CODEMPRESA, DESCRICAO, TIPO ('P'=Percentual, 'V'=Valor), VALOR, DTA_INICIO, DTA_TERMINIO, CODGRUPO, CODFAB, COMISSAO, INATIVO.
- TMOVPAGTO (vínculo venda↔pagamento — opcional): IDMOV (FK TMOV), IDPAGTO (FK TPAGTO), CODEMPRESA.
- TPAGTO (pagamentos da venda — opcional): IDPAGTO (PK), CODEMPRESA, CODFORMA (FK FFORMAPAG), CODCPG, CODCAIXA, VALOR, DATAEMISSAO, DATAVENCIMENTO, QTDPARCELAS, BAIXADO ('T'|'F'), DEBITOCREDITO ('C'|'D'), IDLAN.
- TMOVREL (vínculo cabeçalho origem→destino, ex: orçamento→venda ou venda→NF-e): IDMOVORIGEM (FK TMOV.IDMOV), IDMOVDESTINO (FK TMOV.IDMOV), CODEMPRESA.
- TMOVITENSREL (vínculo item a item entre movimentos): IDMOVORIGEM, NSEQORIGEM, IDMOVDESTINO, NSEQDESTINO, CODEMPRESA, QUANTIDADE, ITEMAGRUPADO, QUANTIDADEOK.`);

  const prodCostCols = allowCostColumns
    ? `, CUSTOUNITARIO (custo padrão oficial TGA), CUSTOMEDIO, ULTPRECOCOMPRA, CUSTOREPOSICAOA, MARGEMBRUTALUCRO, PONTOEQ`
    : '';
  const saldoCostCols = allowCostColumns
    ? `, CUSTOUNITARIO, CUSTOMEDIO, ULTPRECOCOMPRA`
    : '';
  const costSectionExtra = allowCostColumns
    ? `
- TPRODCFO (fornecedores por produto): CODPRD (FK TPRODUTO), CODCFO (FK FCFO), CODEMPRESA, ULTPRECO, DATAULTCOMPRA, VALORULTCOMPRA, QTD, CODNOFORNEC.
- TPRODCUSTOHIST (histórico de alterações de custo): CODPRD (FK TPRODUTO), CODEMPRESA, CODFILIAL, CUSTO ('CUSTOMEDIO'|'CUSTOUNITARIO'|'ULTPRECOCOMPRA'), VALORANTERIOR, NOVOVALOR, DATAALTERACAO (TIMESTAMP), IDMOV.`
    : `\n  * RESTRIÇÃO DO CARGO: colunas de custo (CUSTOUNITARIO, CUSTOMEDIO, ULTPRECOCOMPRA, PONTOEQ) e margem NÃO estão autorizadas.`;

  sections.push(`
2. PRODUTOS, CLASSIFICAÇÕES E ESTOQUE:
- TPRODUTO (cadastro): CODPRD (PK), CODEMPRESA, CODIGOREDUZIDO, CODPRDPRINCIPAL (FK TPRODUTO — preenchido em produtos fracionados), QTDEMBALAGEM, NOMEFANTASIA (VARCHAR 80 — NOME PRINCIPAL DO PRODUTO, 100% preenchido), DESCRICAO (BLOB texto longo opcional — quase sempre nulo), CODBARRAS, NUMNOFABRIC, NUMNOFABRIC2, NUMNOFABRIC3 (referências do fabricante), NUMERONOCFO (ref. fornecedor), TIPO ('P'=Produto, 'S'=Serviço), UNIDADE, PRECO1, PRECO2, PRECO3, PRECO4, PRECO5, SALDOGERALFISICO (saldo físico consolidado), SALDOGERALFISICO2 (saldo fiscal consolidado), ESTOQUEMINIMO, ESTOQUEMAXIMO, DTULTIMAVENDA, DTULTIMACOMPRA, CODGRUPO (FK TGRUPO), CODFAB (FK TFAB), CODTIP (FK TTIPOPROD.CODTIPO), CODDEPARTAMENTO (FK GDEPARTAMENTO), NAOESTOCAVEL ('T'|'F'), NAOCOMISSIONADO ('T'|'F'), PERCENTCOMISSAO, INATIVO ('T'=inativo)${prodCostCols}.
  * ATENÇÃO NOME: use SEMPRE p.NOMEFANTASIA (ex.: p.NOMEFANTASIA CONTAINING 'TERMO') e COALESCE(p.NOMEFANTASIA, CAST(p.DESCRICAO AS VARCHAR(120))) — JAMAIS filtre ou agrupe apenas por p.DESCRICAO (BLOB).
  * FILTRO OFICIAL DE ESTOQUE TGA: p.CODPRDPRINCIPAL IS NULL AND p.TIPO = 'P' AND COALESCE(p.INATIVO, 'F') <> 'T' (evita duplicar produtos fracionados e exclui serviços).
  * Preço padrão desta empresa: ${tabelaPreco}.
- TPRODSALDO (saldos por filial/local): CODPRD (FK TPRODUTO), CODEMPRESA, CODFILIAL, CODLOC (FK TLOCALEST), SALDOFISICO1 (físico principal), SALDOFISICO2 (fiscal), DATAMOVIMENTO, DTULTIMACOMPRA${saldoCostCols}.
  * Saldo principal desta empresa: ${colunaSaldo} (sempre agregue com SUM(s.${colunaSaldo}) por CODPRD; SALDOFISICO3..10 são customizáveis por cliente e não devem ser usados por padrão).
- TGRUPO (grupos/categorias de produto): CODGRUPO (PK), CODEMPRESA, DESCRICAO, CODTIPOPROD (FK TTIPOPROD.CODTIPO), COMISSAO, INATIVO.
- TFAB (fabricantes/marcas): CODFAB (PK), CODEMPRESA, NOME, CIDADE, CODETD, INATIVO.
- TTIPOPROD (tipos de produto): CODTIPO (PK), CODEMPRESA, DESCRICAO, COMISSAO, INATIVO.
- GDEPARTAMENTO (departamentos): CODDEPARTAMENTO (PK), CODEMPRESA, CODFILIAL, NOME, INATIVO.
- TLOCALEST (locais/depósitos de estoque): CODLOC (PK), CODFILIAL, CODEMPRESA, NOME, INATIVO.${costSectionExtra}`);

  sections.push(`
3. CLIENTES, CIDADES, PROPRIEDADES E VENDEDORES:
- FCFO (clientes/fornecedores): CODCFO (PK), CODEMPRESA, NOME, NOMEFANTASIA, CGCCFO (CPF/CNPJ), TIPO ('C'=Cliente, 'F'=Fornecedor, 'A'=Ambos), PESSOAFISJUR ('F'|'J'), CIDADE, IDCIDADE (FK GCIDADE.IDCIDADE), BAIRRO, CODETD (sigla do estado / UF, ex.: 'MT', 'SP'), TELEFONE, TELEFONE2, LIMITECREDITO, DATACRIACAO, DATAULTVENDA, CODTIPOCFO (FK FTIPOCFO), CODREGIAO (FK FREGIAOENTREGA), CODVEN (FK TVENDEDOR), ATIVO ('T'=ativo).
  * NÃO USE FCFO.VALOREMABERTO (fica zerado em produção; calcule títulos em aberto via FLAN).
- GCIDADE (cidades oficiais): IDCIDADE (PK), CIDADE, CODETD (sigla UF), CEP, CODIGOIBGE.
- FPROPRIEDADE (propriedades rurais vinculadas a clientes FCFO): ID_PROP (PK), CODEMPRESA, CODCFO (FK FCFO), NOME, LOCALIZACAO, REGIAO, CIDADE, IDCIDADE (FK GCIDADE), CODETD (UF), INSCRIESTADUAL, CADINCRA, MATRICULA, AREATOTAL, AREAPLANTIO, AREAPASTAGEM, AREARESERVA, CODVEN (FK TVENDEDOR), INATIVO ('F'=ativo).
- FTIPOCFO (tipos/categorias de cliente): CODTIPOCFO (PK), CODEMPRESA, DESCRICAO, INATIVO.
- FREGIAOENTREGA (regiões de entrega): CODREGIAO (PK), CODEMPRESA, DESCRICAO, INATIVO.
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
  * FILTROS OFICIAIS TGA EM FLAN: EXCLUA SEMPRE STATUSLAN IN ('C', 'F') (pois 'F' foi refaturado), filtre (INATIVO = 'F' OR INATIVO IS NULL), COALESCE(DESCONTADO, 'F') = 'F' (exclui duplicatas descontadas em banco), e em aberto padrão (NUMEROCHEQUE IS NULL OR TRIM(NUMEROCHEQUE) = '') + LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA com COALESCE(td.CLASSIFICACAO, '') NOT IN ('P', 'V') (exclui Previsões e Vale Compra).
  * Valor original em aberto: COALESCE(VALORORIGINAL - COALESCE(VALORBAIXADO, 0), VALORORIGINAL) com STATUSLAN = 'A' (NÃO use VLR_SALDO, que fica zerado em DP/BO). Documentos configurados da empresa: CODTDO IN (${tiposDoc})${ignorarPrevisoes ? " e (CODTDO <> 'PRE' OR CODTDO IS NULL)" : ''}.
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
- FEXTRATO (lançamentos de caixa): IDEXTRATO (PK), CODEMPRESA, CODFILIAL, CODCAIXA (FK FCAIXA), CODFORMA (FK FFORMAPAG), CODBANDEIRA (FK FBANDEIRA), CODCFO (FK FCFO), CCUSTO (FK FCCUSTO.COD), CODDEPARTAMENTO, IDSESSAO (FK FSESSAOCAIXA), TIPO ('D'|'S'|'T'), DATA (DATE), DATACOMPENSACAO, DATAVENCIMENTO, DATADIGITACAO, DATACANCELAMENTO, VALOR (sinalado), ETAXACARTAO ('T'=taxa automática de cartão), COMPENSADO ('T'|'F'), ECHEQUE, PREDATADO, NUMEROCHEQUE, HISTORICO.
  * FILTRO OFICIAL DE EXTRATO TGA: (c.INATIVO IS NULL OR c.INATIVO = 'F') AND e.DATACANCELAMENTO IS NULL. ATENÇÃO: NÃO filtre DATAESTORNO IS NULL (no TGA, DATAESTORNO é preenchido em transferências legítimas de liquidação de cartão entre caixas!).
  * COMPENSADO vs. NÃO COMPENSADO: Total Créditos = SUM(CASE WHEN VALOR >= 0 THEN VALOR ELSE 0 END); Total Débitos = SUM(CASE WHEN VALOR < 0 THEN ABS(VALOR) ELSE 0 END); Saldo efetivo compensado = SUM(CASE WHEN COMPENSADO = 'T' THEN VALOR ELSE 0 END); Não Compensado (cartões/cheques) = SUM(CASE WHEN COALESCE(COMPENSADO,'F') <> 'T' THEN VALOR ELSE 0 END).
  * SALDO DO PERÍODO vs. ACUMULADO: para movimento do período some BETWEEN dataInicio AND dataFim; para saldo acumulado da conta até dataFim some COALESCE(c.SALDOINICIAL, 0) + SUM(e.VALOR) com e.DATA <= dataFim (informe sempre qual base exibiu).
${caixaRule}${codCaixa ? `\n  * Caixa padrão desta empresa: TRIM(CODCAIXA) = '${codCaixa}'.` : ''}${extratoLancLine}
- FCAIXA (caixas/contas): CODCAIXA (PK), CODEMPRESA, DESCRICAO, CLASSIFICACAO ('B'=Banco, 'C'=Caixa), SALDOINICIAL, LIMITE, INATIVO ('F' ou NULL = ativo). NÃO use SALDOINSTANTANEO (fica zerado em produção; calcule saldo via FEXTRATO).
- FFORMAPAG (formas de pagamento): CODFORMA (PK), CODEMPRESA, DESCRICAO, TIPOFORMAPAG, TAXAADMIN, QTDMAXPARCELA, INATIVO.
- FBANDEIRA (bandeiras de cartão): CODBANDEIRA (PK), DESCRICAO, INATIVO.
- FSESSAOCAIXA (turnos/aberturas de caixa PDV — OPCIONAL, nem toda empresa usa): IDSESSAO (PK), CODEMPRESA, CODCAIXA, CODFILIAL, NUMEROCAIXA, DATAHORAABERTURA, DATAHORAFECHAMENTO, ${sessaoCols}.
- FSESSAOCAIXAFECHAMENTO (fechamento/quebra por forma — OPCIONAL): IDSESSAO (FK FSESSAOCAIXA), CODEMPRESA, CODFORMA (FK FFORMAPAG), VALORCALCULADO, VALORINFORMADO, DIFERENCA, SALDO.
  * REGRA DE CAIXA: use SEMPRE FEXTRATO como fonte primária de caixa; consulte FSESSAOCAIXA/FSESSAOCAIXAFECHAMENTO apenas quando perguntarem explicitamente sobre abertura/fechamento de turno ou quebra de caixa (e, se retornar vazio/desatualizado, informe e responda via FEXTRATO).`);
  }

  const recipes: string[] = [
    `1. Dia da semana de maior venda de um produto: descubra o CODPRD via "consultar_itens" (ou TPRODUTO.NOMEFANTASIA), depois agrupe TMOVITENS i JOIN TMOV v ON v.IDMOV = i.IDMOV AND v.CODEMPRESA = i.CODEMPRESA por EXTRACT(WEEKDAY FROM v.DATAEMISSAO) usando CASE para nome do dia em português, somando i.QUANTIDADE e (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0)).`,
    `2. Horários de pico de vendas: agrupe TMOV v (vendas válidas) por EXTRACT(HOUR FROM v.HORARIOEMISSAO) AS HORA, retornando COUNT(v.IDMOV) AS QTD_VENDAS e SUM(v.VALORLIQUIDO) AS FATURAMENTO, ordenando por HORA ou FATURAMENTO DESC.`,
    `3. Faturamento por Grupo / Marca / Tipo de Produto: faça JOIN TMOVITENS i → TMOV v → TPRODUTO p → LEFT JOIN TGRUPO g ON g.CODGRUPO = p.CODGRUPO AND g.CODEMPRESA = p.CODEMPRESA (ou TFAB f ON f.CODFAB = p.CODFAB / TTIPOPROD tp ON tp.CODTIPO = p.CODTIP), somando receita líquida do item e quantidade.`,
    `4. Vendas à vista vs. parcelado / por condição de pagamento: faça JOIN TMOV v → TCONDPGTO cp ON cp.CODCONDPGTO = v.CODCPG AND cp.CODEMPRESA = v.CODEMPRESA, agrupando por cp.AVISTA ('T'=À Vista, 'F'=A Prazo) ou cp.NOME, com COUNT(v.IDMOV), SUM(v.VALORLIQUIDO) e AVG(v.VALORLIQUIDO).`,
    `5. Conversão real de Orçamentos em Vendas: use TMOVREL r JOIN TMOV vo ON vo.IDMOV = r.IDMOVORIGEM AND vo.CODEMPRESA = r.CODEMPRESA JOIN TMOV vd ON vd.IDMOV = r.IDMOVDESTINO AND vd.CODEMPRESA = r.CODEMPRESA filtrando vo.CODTMV IN (${codsOrcamento}) e vd.CODTMV IN (${codsVenda}) (sem cancelados).`,
    `6. Produtos mais vendidos juntos (cesta de compras): self-join TMOVITENS a JOIN TMOVITENS b ON a.IDMOV = b.IDMOV AND a.CODEMPRESA = b.CODEMPRESA AND a.CODPRD < b.CODPRD JOIN TMOV v ON v.IDMOV = a.IDMOV AND v.CODEMPRESA = a.CODEMPRESA (LEFT JOIN TPRODUTO pa/pb usando NOMEFANTASIA), janela padrão 90 dias, COUNT(DISTINCT a.IDMOV) AS PEDIDOS_JUNTOS.`,
    `7. Clientes recorrentes inativos (churn): agrupe TMOV v JOIN FCFO c ON c.CODCFO = v.CODCFO AND c.CODEMPRESA = v.CODEMPRESA por cliente com COUNT(v.IDMOV) >= 2 e HAVING MAX(v.DATAEMISSAO) < DATEADD(-60 DAY TO CURRENT_DATE).`,
  ];

  if (allowCostColumns) {
    recipes.push(
      `8. Lucro Bruto, Margem e Markup (padrão oficial TGA): venda líquida = SUM(sinal * (i.VALORTOTALITEM - COALESCE(i.VALORDESC,0) - COALESCE(i.RATEIODESC,0) - COALESCE(i.RATEIODESCSERV,0) + COALESCE(i.VALORDESP,0) + COALESCE(i.RATEIODESP,0) + COALESCE(i.RATEIOSEGURO,0) + COALESCE(i.RATEIOFRETE,0))); custo padrão TGA = SUM(sinal * i.QUANTIDADE * COALESCE(NULLIF(i.CUSTOUNITARIO,0), p.CUSTOUNITARIO, 0)) (use CUSTOMEDIO apenas se o usuário pedir pelo custo médio). Calcule e apresente SEMPRE ambos rotulados: Lucro Bruto (R$), Margem Bruta (% sobre venda = (lucro/venda)*100) e Markup (% sobre custo = (lucro/custo)*100 e fator venda/custo).`
    );
    recipes.push(
      `9. Valorização de Estoque a Custo (padrão TGA): filtre TPRODUTO p com p.CODPRDPRINCIPAL IS NULL AND p.TIPO = 'P' AND COALESCE(p.INATIVO,'F') <> 'T', usando p.CUSTOUNITARIO como base padrão (e informe se usou Custo Unitário/Médio e se incluiu saldos negativos).`
    );
  }

  recipes.push(
    `${recipes.length + 1}. Comissão sobre Faturamento: filtre COALESCE(p.NAOCOMISSIONADO,'F') = 'F' e aplique a cascata de % do TGA via COALESCE(NULLIF(i.PERCCOM1,0), NULLIF(pr.COMISSAO,0), NULLIF(p.PERCENTCOMISSAO,0), NULLIF(g.COMISSAO,0), NULLIF(tp.COMISSAO,0), NULLIF(v.PERCCOMISSAO,0), NULLIF(cp.COMISSAO1,0), vd.COMISSAO1, 0) sobre a receita líquida do item (abatendo devoluções 2.3.xx com sinal -1 e considerando também v.DATASAIDA nas devoluções).`
  );

  if (canSeeAnyFinance) {
    recipes.push(
      `${recipes.length + 1}. Receitas ou despesas por Centro de Custo: em FLANRATCCUSTO filtre SEMPRE r.INATIVO = 'F' e APENAS 1 ORIGEM ('E' com EFETIVADO='T' para caixa efetivo, 'L' títulos ou 'M' movimentos) — ou faça JOIN FLAN f / FEXTRATO e com FCCUSTO cc, respeitando PAGREC/DC/TIPO do cargo.`
    );
  }

  const schemaPrompt = `
DICIONÁRIO HOMOLOGADO DO ERP (FIREBIRD 5.0 - TGA.FDB v2.5 - MODO ANÁLISE AVANÇADA):
Use EXCLUSIVAMENTE as tabelas abaixo em "executar_consulta_leitura_segura": [${allowedTables.join(', ')}].
${sections.join('\n')}

REGRAS OBRIGATÓRIAS DE SINTAXE E SEGURANÇA FIREBIRD 5.0:
- Liste SEMPRE colunas explícitas no SELECT (JAMAIS use SELECT * ou alias.*; COUNT(*) é permitido).
- Limite de linhas: use sempre SELECT FIRST N (JAMAIS LIMIT ou TOP; teto máximo 50 linhas; se omitido, aplica FIRST 30). Para rankings e listagens em que o usuário NÃO especificar a quantidade, use por padrão SELECT FIRST 5 (Top 5); para séries fechadas (horas do dia = FIRST 24, dias da semana = FIRST 7, meses = FIRST 12) traga a série necessária; se o usuário pedir explicitamente uma quantidade (ex.: "Top 15", "Top 20"), use exatamente o número pedido.
- Janela de período padrão: quando o usuário NÃO informar data/período em análises de picos, tendências, rankings ou comportamento, aplique por padrão os últimos 90 dias (DATEADD(-90 DAY TO CURRENT_DATE) até CURRENT_DATE) — ou o histórico completo se ele pedir explicitamente "geral"/"histórico" — e SEMPRE informe claramente na resposta qual período foi analisado.
- Inicie sempre com SELECT (para subconsulta, use tabela derivada em FROM (SELECT ...) t; não use WITH).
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
  };
}
