import sys
import os
import json
import time
import re
from datetime import datetime, date, timedelta
import calendar
from decimal import Decimal
import unicodedata
from firebird.driver import connect, tpb, Isolation, TraAccessMode

READ_ONLY_TPB = tpb(
    Isolation.READ_COMMITTED_READ_CONSISTENCY,
    lock_timeout=5,
    access_mode=TraAccessMode.READ,
)

# Reconfigura fluxos de E/S padrão para UTF-8 de forma segura no Windows
if hasattr(sys.stdin, 'reconfigure'):
    try:
        sys.stdin.reconfigure(encoding='utf-8', errors='replace')
    except Exception:
        pass

if hasattr(sys.stdout, 'reconfigure'):
    try:
        sys.stdout.reconfigure(encoding='utf-8')
    except Exception:
        pass

if hasattr(sys.stderr, 'reconfigure'):
    try:
        sys.stderr.reconfigure(encoding='utf-8')
    except Exception:
        pass

# Carrega configurações diretamente de voron.config.json
_base_dirs = [
    os.getcwd(),
    os.path.dirname(os.path.abspath(__file__)),
    os.path.dirname(os.path.dirname(os.path.abspath(__file__))),
    os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__)))),
    r"C:\Voron-Agente"
]

_json_cfg = {}
for _d in _base_dirs:
    _json_path = os.path.join(_d, 'voron.config.json')
    if os.path.exists(_json_path):
        try:
            with open(_json_path, 'r', encoding='utf-8') as _jf:
                _json_cfg = json.load(_jf).get('database', {})
                break
        except Exception:
            pass

HOST = os.environ.get("FIREBIRD_HOST", _json_cfg.get("host", "127.0.0.1"))
_raw_db = os.environ.get("FIREBIRD_DATABASE", _json_cfg.get("path", r"D:\TGA\Dados\R3\TGA.FDB"))
DB_PATH = _raw_db.replace("\\", "/")
USER = os.environ.get("FIREBIRD_USER", _json_cfg.get("user", "SYSDBA"))
PASSWORD = os.environ.get("FIREBIRD_PASSWORD", _json_cfg.get("password", "masterkey"))
CHARSET = os.environ.get("FIREBIRD_CHARSET", _json_cfg.get("charset", "WIN1252"))

DSN = f"{HOST}:{DB_PATH}"

def sanitize_fb_str(val, max_len=None, to_upper=True):
    """
    Sanitiza strings para o banco Firebird / ERP (codificacao WIN1252):
    - Remove caracteres surrogates orfaos e nulos
    - Normaliza caracteres Unicode compostos (NFKC)
    - Converte com seguranca para WIN1252, descartando simbolos/emojis incompativeis
    - Opcionalmente converte para maiusculo e limita comprimento
    """
    if val is None:
        return ""
    s = str(val).strip()
    if not s:
        return ""
    # Remove surrogates órfãos
    s = s.encode('utf-8', errors='ignore').decode('utf-8', errors='ignore')
    # Normalização de acentos (evita formas decompostas como e + ´)
    s = unicodedata.normalize('NFKC', s)
    # Garante compatibilidade estrita com a tabela WIN1252 (ignorando emojis e símbolos não mapeáveis)
    s = s.encode('cp1252', errors='ignore').decode('cp1252')
    if to_upper:
        s = s.upper()
    if max_len is not None:
        s = s[:max_len]
    return s

def sanitize_params(p):
    """Sanitiza recursivamente parâmetros para queries do Firebird."""
    if p is None:
        return None
    if isinstance(p, (list, tuple)):
        return [sanitize_params(x) for x in p]
    if isinstance(p, dict):
        return {k: sanitize_params(v) for k, v in p.items()}
    if isinstance(p, str):
        return sanitize_fb_str(p, to_upper=False)
    return p

class CustomEncoder(json.JSONEncoder):
    def default(self, obj):
        if isinstance(obj, (datetime, date)):
            return obj.isoformat()
        if isinstance(obj, Decimal):
            return float(obj)
        return super().default(obj)

def execute_query(sql, params=None, timeout_seconds=12):
    start_time = time.time()
    try:
        clean_params = sanitize_params(params) if params is not None else None
        with connect(DSN, user=USER, password=PASSWORD, charset=CHARSET) as con:
            # Transação estritamente READ ONLY no motor Firebird
            con.main_transaction.default_tpb = READ_ONLY_TPB
            con.begin(READ_ONLY_TPB)
            cur = con.cursor()
            if timeout_seconds and int(timeout_seconds) > 0:
                try:
                    cur.execute(f"SET STATEMENT TIMEOUT {int(timeout_seconds)} SECOND")
                except Exception:
                    # Fallback silencioso caso a instância do Firebird não suporte statement timeout
                    pass
            if clean_params:
                cur.execute(sql, clean_params)
            else:
                cur.execute(sql)
            
            if not cur.description:
                return {
                    "success": True,
                    "data": [],
                    "executionTimeMs": int((time.time() - start_time) * 1000)
                }

            cols = [desc[0] for desc in cur.description]
            rows = cur.fetchall()
            
            result = []
            for row in rows:
                item = {}
                for col_name, val in zip(cols, row):
                    item[col_name] = val
                result.append(item)
                
            return {
                "success": True,
                "data": result,
                "executionTimeMs": int((time.time() - start_time) * 1000)
            }
    except Exception as e:
        return {
            "success": False,
            "error": str(e),
            "executionTimeMs": int((time.time() - start_time) * 1000)
        }


def strip_sql_literals(sql):
    """Remove literais entre aspas simples para evitar falsos positivos em análises léxicas."""
    return re.sub(r"'(?:''|[^'])*'", "''", sql)


def extract_sql_table_names(sql):
    """
    Extrai os nomes de tabelas referenciadas em cláusulas FROM e JOIN de uma consulta SELECT,
    ignorando usos legítimos de FROM dentro de EXTRACT(... FROM ...), TRIM(... FROM ...) e SUBSTRING(... FROM ...).
    """
    cleaned = strip_sql_literals(sql).upper()
    # Neutraliza FROM dentro de funções SQL padrão do Firebird (EXTRACT, DATEDIFF, TRIM, SUBSTRING)
    cleaned = re.sub(
        r"\bEXTRACT\s*\(\s*(?:YEAR|MONTH|DAY|WEEKDAY|YEARDAY|HOUR|MINUTE|SECOND|MILLISECOND|WEEK)\s+FROM\b",
        "EXTRACT(PART IN_FUNC",
        cleaned,
    )
    cleaned = re.sub(
        r"\bDATEDIFF\s*\(\s*(?:YEAR|MONTH|WEEK|DAY|HOUR|MINUTE|SECOND|MILLISECOND)\s+FROM\b",
        "DATEDIFF(PART IN_FUNC",
        cleaned,
    )
    cleaned = re.sub(
        r"\b(TRIM|SUBSTRING)\s*\(([^()]*?)\bFROM\b",
        r"\1(\2 IN_FUNC",
        cleaned,
    )

    tables = set()

    # 1. Tabelas em cláusulas JOIN
    for match in re.finditer(r'\bJOIN\s+("?[A-Z0-9_$]+"?|\()', cleaned):
        token = match.group(1).strip('"')
        if token != "(":
            tables.add(token)

    # 2. Tabelas em cláusulas FROM (suportando subqueries derivadas e vírgula-join: FROM (SELECT ...) s, T2 b WHERE ...)
    top_level_stop = re.compile(
        r"^(?:WHERE|GROUP|ORDER|HAVING|PLAN|ROWS|UNION|INNER|LEFT|RIGHT|FULL|CROSS|JOIN|NATURAL|ON|FETCH|OFFSET)\b"
    )
    for match in re.finditer(r"\bFROM\s+", cleaned):
        rest = cleaned[match.end():]
        items = []
        current = []
        depth = 0
        for idx, ch in enumerate(rest):
            if ch == "(":
                depth += 1
                current.append(ch)
                continue
            if ch == ")":
                if depth == 0:
                    break
                depth -= 1
                current.append(ch)
                continue
            if depth == 0:
                if ch == ",":
                    items.append("".join(current))
                    current = []
                    continue
                prev_ch = " " if idx == 0 else rest[idx - 1]
                if not re.match(r"[A-Z0-9_$]", prev_ch) and top_level_stop.match(rest[idx:]):
                    break
            current.append(ch)
        if "".join(current).strip():
            items.append("".join(current))

        for raw_part in items:
            part_str = raw_part.strip()
            if not part_str or part_str.startswith("("):
                continue
            ident_match = re.match(r'^"?([A-Z0-9_$]+)"?', part_str)
            if ident_match:
                tables.add(ident_match.group(1))

    return tables


def has_select_wildcard(upper_no_literals):
    """Detecta SELECT * ou alias.* preservando COUNT(*) e multiplicação aritmética."""
    without_count_star = re.sub(r"\bCOUNT\s*\(\s*\*\s*\)", "COUNT(1)", upper_no_literals)
    if re.search(r"\.\s*\*", without_count_star):
        return True
    if re.search(
        r"(?:\bSELECT(?:\s+FIRST\s+\d+)?(?:\s+SKIP\s+\d+)?(?:\s+DISTINCT)?|,)\s*\*(?:\s*,|\s+FROM\b)",
        without_count_star,
    ):
        return True
    return False


def validate_safe_read_sql(raw_sql, allowed_tables=None, allow_cost_columns=True):
    """Valida estritamente consultas SELECT somente leitura (blindagem SQL + whitelist + RBAC)."""
    sql = str(raw_sql or "").strip()
    if not sql:
        return False, "Comando SQL vazio."

    # 1. Bloqueio de comentários SQL (impede evasão de filtros/regras)
    if "--" in sql or "/*" in sql or "*/" in sql:
        return False, "Comentários SQL (-- ou /* */) não são permitidos por segurança."

    # 2. Impede múltiplos comandos separados por ponto e vírgula
    clean_check = sql.rstrip(";").strip()
    stripped_no_literals = strip_sql_literals(clean_check)
    if ";" in stripped_no_literals:
        return False, "Múltiplos comandos SQL não são permitidos por segurança."

    upper_sql = stripped_no_literals.upper()

    # 3. Deve ser estritamente uma consulta SELECT
    if not re.match(r"^\s*SELECT\b", upper_sql):
        return False, "Apenas comandos de leitura SELECT são permitidos."

    # 4. Bloqueio de SELECT * / alias.* (preservando COUNT(*))
    if has_select_wildcard(upper_sql):
        return False, "Use colunas explícitas no SELECT (SELECT * e alias.* não são permitidos por segurança)."

    # 5. Validação estrita anti-mutação, DDL e comandos de sessão
    forbidden_keywords = [
        "INSERT", "UPDATE", "DELETE", "DROP", "ALTER", "CREATE", "RECREATE",
        "EXECUTE", "GRANT", "REVOKE", "INTO", "MERGE", "SET", "COMMIT",
        "ROLLBACK", "SAVEPOINT", "DECLARE", "COMMENT"
    ]
    for word in forbidden_keywords:
        if re.search(r"\b" + re.escape(word) + r"\b", upper_sql):
            return False, f"Comando '{word}' não permitido em modo de consulta segura."

    # 6. Bloqueio absoluto de credenciais, segredos de API/PIX/NF-e/liberação, salários, usuários e monitoramento
    sensitive_patterns = [
        r"\bSENHA[A-Z0-9_]*\b", r"\bPASSWORD[A-Z0-9_]*\b", r"\bLOGIN[A-Z0-9_]*\b",
        r"\bUSUARIO\b", r"\bUSUARIOS\b", r"\bGUSUARIO\b", r"\bGUSUARIOS\b",
        r"\bPERMISSAO\b", r"\bPERMISSOES\b",
        r"\bRDB\$[A-Z0-9_]+\b", r"\bSEC\$[A-Z0-9_]+\b", r"\bMON\$[A-Z0-9_]+\b",
        r"\bCHAVEBASIC\b", r"\bCHAVEDEVELOPER_KEY\b", r"\bCHAVEDIGITAL\b",
        r"\bAPICLIENT_ID\b", r"\bAPICLIENT_SECRET\b", r"\b[A-Z0-9_]*APIKEY\b",
        r"\bTOKEN[A-Z0-9_]*\b", r"\b(?:NUMERO|CODIGO)TOKEN\b",
        r"\bCERTIFICADOPFX\b", r"\bAPICERTIFICADO[A-Z0-9_]*\b", r"\bNUMSERCERTIFICADO\b",
        r"\bUSERNAME[A-Z0-9_]*\b", r"\bUSUARIO(?:POSCONTROLE|APIBRASIL|SCANNTECH)\b",
        r"\bSALARIO\b", r"\bCARTEIRATRABALHO\b", r"\bNUMEROPIS\b", r"\bRESERVISTA\b",
        r"\bRENDACONJUGE\b", r"\bCPFCONJUGE\b", r"\bRGCONJUGE\b",
    ]
    for pattern in sensitive_patterns:
        if re.search(pattern, upper_sql):
            return False, "Acesso a credenciais, segredos de API/certificados, dados de RH/salário, usuários ou monitoramento é estritamente proibido."

    # 7. Bloqueio de colunas de custo/margem quando não autorizadas para o cargo
    if allow_cost_columns is False:
        cost_patterns = [
            r"\bCUSTOMEDIO\b", r"\bCUSTOUNITARIO\b", r"\bULTPRECOCOMPRA\b",
            r"\bCUSTOREPOSICAO[AB]?\b", r"\bCUSTOAQUISICAO\b", r"\bCUSTOVARIAVEIS\b",
            r"\bTOTALCUSTOVAR\b", r"\bCUSTOFIXO\b", r"\bCUSTOFINANCEIRO\b",
            r"\bCUSTOESTOCAGEM\b", r"\bMARGEMBRUTALUCRO\d*\b",
            r"\bMARGEMLUCRO(?:FISC|FORNEC|\d+)?\b", r"\bMARGEMMINIMA\b",
            r"\bTAXAMARCACAO\d*\b", r"\bINDICECOMERC\d*\b",
            r"\bPONTOEQUILIBRIO\b", r"\bPONTOEQ\d*\b",
            r"\bPORCACRESCUSTO\b", r"\bULTPRECO\b", r"\bVALORULTCOMPRA\b",
        ]
        for pattern in cost_patterns:
            if re.search(pattern, upper_sql):
                return False, "Colunas de custo ou margem de lucro não autorizadas para esta consulta."

    # 8. Validação por whitelist de tabelas quando fornecida pelo backend (Copilot Avançado)
    if isinstance(allowed_tables, list) and len(allowed_tables) > 0:
        allowed_set = {str(t).strip().upper() for t in allowed_tables if str(t).strip()}
        referenced = extract_sql_table_names(clean_check)
        if not referenced:
            return False, "A consulta precisa referenciar explicitamente uma tabela autorizada."
        disallowed = sorted(t for t in referenced if t not in allowed_set)
        if disallowed:
            return False, f"Tabela(s) não autorizada(s) para esta consulta: {', '.join(disallowed)}."

    return True, None

def resolve_period_dates(params, is_financeiro=False):
    data_inicio = params.get("dataInicio")
    data_fim = params.get("dataFim")
    period = str(params.get("period", "")).lower().strip()

    if data_inicio and data_fim:
        return data_inicio, data_fim

    if period:
        if period in ("total", "geral", "todos", "all"):
            return None, None

        today = date.today()
        if period in ("dia", "hoje", "today"):
            return today.isoformat(), today.isoformat()
        elif period in ("ontem", "yesterday"):
            yesterday = today - timedelta(days=1)
            return yesterday.isoformat(), yesterday.isoformat()
        elif period in ("semana", "7d", "ultimos_7_dias", "ultimos_7"):
            if is_financeiro:
                weekday = today.weekday()
                start_week = today - timedelta(days=weekday)
                end_week = start_week + timedelta(days=6)
                return start_week.isoformat(), end_week.isoformat()
            else:
                start_date = today - timedelta(days=7)
                return start_date.isoformat(), today.isoformat()
        elif period in ("semana_passada", "semana_anterior", "last_week"):
            weekday = today.weekday()
            start_of_this_week = today - timedelta(days=weekday)
            end_of_last_week = start_of_this_week - timedelta(days=1)
            start_of_last_week = end_of_last_week - timedelta(days=6)
            return start_of_last_week.isoformat(), end_of_last_week.isoformat()
        elif period in ("mes", "este_mes", "mtd"):
            start_date = today.replace(day=1)
            if is_financeiro:
                last_day = calendar.monthrange(today.year, today.month)[1]
                end_date = today.replace(day=last_day)
                return start_date.isoformat(), end_date.isoformat()
            else:
                return start_date.isoformat(), today.isoformat()
        elif period in ("mes_anterior", "last_month"):
            # Mês anterior fechado completo
            first_this_month = today.replace(day=1)
            last_prev_month = first_this_month - timedelta(days=1)
            first_prev_month = last_prev_month.replace(day=1)
            return first_prev_month.isoformat(), last_prev_month.isoformat()
        elif period in ("30d", "ultimos_30", "ultimos_30_dias"):
            start_date = today - timedelta(days=30)
            return start_date.isoformat(), today.isoformat()
        elif period in ("ano", "este_ano", "ytd"):
            start_date = today.replace(month=1, day=1)
            if is_financeiro:
                end_date = today.replace(month=12, day=31)
                return start_date.isoformat(), end_date.isoformat()
            else:
                return start_date.isoformat(), today.isoformat()

    return data_inicio, data_fim

def resolve_codigos_tmv(params):
    # Se passado diretamente a lista de códigos
    cods = params.get("codigosMovimento")
    if isinstance(cods, list) and len(cods) > 0:
        return [str(c).strip() for c in cods if str(c).strip()]
    if isinstance(cods, str) and cods.strip():
        return [c.strip() for c in cods.split(",") if c.strip()]
        
    tipo_operacao = str(params.get("tipoOperacao", "venda")).lower().strip()
    if tipo_operacao in ("orcamento", "orcamentos", "cotacao"):
        orc_cods = params.get("codigosOrcamento")
        if isinstance(orc_cods, list) and len(orc_cods) > 0:
            return [str(c).strip() for c in orc_cods if str(c).strip()]
        return ["2.2.01"]
        
    venda_cods = params.get("codigosVenda")
    if isinstance(venda_cods, list) and len(venda_cods) > 0:
        return [str(c).strip() for c in venda_cods if str(c).strip()]
        
    return ["2.2.03"]

def resolve_cod_filiais(params):
    """Extrai e sanitiza codFilial/codFiliais estritamente como lista ordenada de inteiros positivos únicos."""
    raw_values = []
    cod_filiais = params.get("codFiliais")
    if isinstance(cod_filiais, (list, tuple)):
        raw_values.extend(cod_filiais)
    elif cod_filiais is not None and str(cod_filiais).strip() != "":
        raw_values.extend(str(cod_filiais).split(","))

    cod_filial = params.get("codFilial")
    if cod_filial is not None and str(cod_filial).strip() != "":
        raw_values.append(cod_filial)

    cleaned = set()
    for val in raw_values:
        try:
            num = int(str(val).strip())
            if num > 0:
                cleaned.add(num)
        except Exception:
            continue
    return sorted(cleaned)


def build_filial_clause(alias, cod_filiais):
    """Retorna (sql_fragment, params_list) para filtrar alias.CODFILIAL de forma parametrizada."""
    if not cod_filiais:
        return "", []
    if len(cod_filiais) == 1:
        return f"AND {alias}.CODFILIAL = ?", [int(cod_filiais[0])]
    placeholders = ", ".join(["?"] * len(cod_filiais))
    return f"AND {alias}.CODFILIAL IN ({placeholders})", [int(x) for x in cod_filiais]


def handle_tool(tool_name, params):
    if tool_name == "consultar_filiais_erp":
        # Consulta segura exclusivamente de colunas não sensíveis da GFILIAL
        sql_primary = """
            SELECT
                f.CODFILIAL,
                COALESCE(NULLIF(TRIM(f.NOMEFANTASIA), ''), NULLIF(TRIM(f.NOME), ''), 'Filial ' || CAST(f.CODFILIAL AS VARCHAR(10))) AS NOMEFANTASIA,
                TRIM(COALESCE(f.NOME, '')) AS NOME,
                TRIM(COALESCE(f.CIDADE, '')) AS CIDADE,
                f.INATIVO
            FROM GFILIAL f
            WHERE (f.INATIVO IS NULL OR f.INATIVO <> 'T')
            ORDER BY f.CODFILIAL ASC
        """
        res = execute_query(sql_primary)
        if res.get("success") and isinstance(res.get("data"), list):
            return res

        # Fallback para versões TGA sem colunas INATIVO/CIDADE
        sql_fallback = """
            SELECT
                f.CODFILIAL,
                COALESCE(NULLIF(TRIM(f.NOMEFANTASIA), ''), NULLIF(TRIM(f.NOME), ''), 'Filial ' || CAST(f.CODFILIAL AS VARCHAR(10))) AS NOMEFANTASIA,
                TRIM(COALESCE(f.NOME, '')) AS NOME
            FROM GFILIAL f
            ORDER BY f.CODFILIAL ASC
        """
        res_fb = execute_query(sql_fallback)
        if res_fb.get("success") and isinstance(res_fb.get("data"), list):
            return res_fb

        # Último fallback via TMOV
        return execute_query("""
            SELECT DISTINCT
                v.CODFILIAL,
                'Filial ' || CAST(v.CODFILIAL AS VARCHAR(10)) AS NOMEFANTASIA
            FROM TMOV v
            WHERE v.CODFILIAL IS NOT NULL
            ORDER BY 1 ASC
        """)

    elif tool_name == "consultar_resumo_vendas":
        data_inicio, data_fim = resolve_period_dates(params)
        codigos_tmv = resolve_codigos_tmv(params)
        vendedor_id = params.get("vendedorId")
        tipo_operacao = str(params.get("tipoOperacao", "venda")).lower().strip()
        status_pedido = params.get("statusPedido")
        cod_filiais = resolve_cod_filiais(params)
        agrupar_por_filial = bool(params.get("agruparPorFilial", False))
        if isinstance(params.get("agruparPorFilial"), str):
            agrupar_por_filial = params.get("agruparPorFilial").lower().strip() in ("true", "1", "s", "sim")
        
        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        sql_params = list(codigos_tmv)
        
        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            sql_params.append(str(vendedor_id))

        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        if filial_clause:
            where_tmv += f" {filial_clause}"
            sql_params.extend(filial_params)
        
        where_date = ""
        if data_inicio and data_fim:
            where_date = "AND v.DATAEMISSAO BETWEEN ? AND ?"
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            where_date = "AND v.DATAEMISSAO = ?"
            sql_params.append(data_inicio)
            
        if tipo_operacao in ("orcamento", "orcamentos", "cotacao"):
            where_status = ""
            if status_pedido:
                st = str(status_pedido).upper().strip()
                if st in ("A", "FATURADO", "FATURADOS", "CONCLUIDO"):
                    where_status = "AND v.STATUSPEDIDO = 'A'"
                elif st in ("D", "ABERTO", "ABERTOS", "PENDENTE"):
                    where_status = "AND (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO = 'D')"
                elif st in ("P", "PARCIAL", "PARCIAIS"):
                    where_status = "AND v.STATUSPEDIDO = 'P'"
                elif st in ("TODOS", "ALL"):
                    where_status = ""
                elif st in ("ATIVO", "ATIVOS", "PIPELINE"):
                    where_status = "AND (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P'))"
                else:
                    where_status = "AND v.STATUSPEDIDO = ?"
                    sql_params.append(st)

            if where_status:
                sql = f"""
                    SELECT 
                        COUNT(v.IDMOV) AS TOTAL_VENDAS,
                        COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_TOTAL,
                        COALESCE(AVG(v.VALORLIQUIDO), 0) AS TICKET_MEDIO,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'A' THEN 1 ELSE NULL END) AS TOTAL_FATURADOS,
                        COALESCE(SUM(CASE WHEN v.STATUSPEDIDO = 'A' THEN v.VALORLIQUIDO ELSE 0 END), 0) AS VALOR_FATURADOS,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'P' THEN 1 ELSE NULL END) AS TOTAL_PARCIAIS,
                        COUNT(v.IDMOV) AS TOTAL_EMITIDOS,
                        COALESCE(SUM(v.VALORLIQUIDO), 0) AS VALOR_EMITIDO
                    FROM TMOV v
                    WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
                      AND v.DATACANCELAMENTOMOV IS NULL
                      {where_tmv}
                      {where_date}
                      {where_status}
                """
            elif agrupar_por_filial:
                sql = f"""
                    SELECT
                        v.CODFILIAL,
                        COUNT(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN 1 ELSE NULL END) AS TOTAL_VENDAS,
                        COALESCE(SUM(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN v.VALORLIQUIDO ELSE 0 END), 0) AS FATURAMENTO_TOTAL,
                        COALESCE(AVG(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN v.VALORLIQUIDO ELSE NULL END), 0) AS TICKET_MEDIO,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'A' THEN 1 ELSE NULL END) AS TOTAL_FATURADOS,
                        COALESCE(SUM(CASE WHEN v.STATUSPEDIDO = 'A' THEN v.VALORLIQUIDO ELSE 0 END), 0) AS VALOR_FATURADOS,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'P' THEN 1 ELSE NULL END) AS TOTAL_PARCIAIS,
                        COUNT(v.IDMOV) AS TOTAL_EMITIDOS,
                        COALESCE(SUM(v.VALORLIQUIDO), 0) AS VALOR_EMITIDO
                    FROM TMOV v
                    WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
                      AND v.DATACANCELAMENTOMOV IS NULL
                      {where_tmv}
                      {where_date}
                    GROUP BY v.CODFILIAL
                    ORDER BY FATURAMENTO_TOTAL DESC
                """
            else:
                # Por padrão para orçamentos: TOTAL_VENDAS e FATURAMENTO_TOTAL refletem o pipeline em aberto (D e P)
                sql = f"""
                    SELECT 
                        COUNT(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN 1 ELSE NULL END) AS TOTAL_VENDAS,
                        COALESCE(SUM(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN v.VALORLIQUIDO ELSE 0 END), 0) AS FATURAMENTO_TOTAL,
                        COALESCE(AVG(CASE WHEN (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P')) THEN v.VALORLIQUIDO ELSE NULL END), 0) AS TICKET_MEDIO,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'A' THEN 1 ELSE NULL END) AS TOTAL_FATURADOS,
                        COALESCE(SUM(CASE WHEN v.STATUSPEDIDO = 'A' THEN v.VALORLIQUIDO ELSE 0 END), 0) AS VALOR_FATURADOS,
                        COUNT(CASE WHEN v.STATUSPEDIDO = 'P' THEN 1 ELSE NULL END) AS TOTAL_PARCIAIS,
                        COUNT(v.IDMOV) AS TOTAL_EMITIDOS,
                        COALESCE(SUM(v.VALORLIQUIDO), 0) AS VALOR_EMITIDO
                    FROM TMOV v
                    WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
                      AND v.DATACANCELAMENTOMOV IS NULL
                      {where_tmv}
                      {where_date}
                """
        elif agrupar_por_filial:
            sql = f"""
                SELECT
                    v.CODFILIAL,
                    COUNT(v.IDMOV) AS TOTAL_VENDAS,
                    COALESCE(SUM(v.VALORBRUTO), 0) AS FATURAMENTO_BRUTO,
                    COALESCE(SUM(COALESCE(v.VALORDESC, 0) + COALESCE(v.VALORDESCSERV, 0)), 0) AS TOTAL_DESCONTOS,
                    COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_TOTAL,
                    COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_LIQUIDO,
                    COALESCE(AVG(v.VALORLIQUIDO), 0) AS TICKET_MEDIO
                FROM TMOV v
                WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
                  AND v.DATACANCELAMENTOMOV IS NULL
                  {where_tmv}
                  {where_date}
                GROUP BY v.CODFILIAL
                ORDER BY FATURAMENTO_TOTAL DESC
            """
        else:
            sql = f"""
                SELECT 
                    COUNT(v.IDMOV) AS TOTAL_VENDAS,
                    COALESCE(SUM(v.VALORBRUTO), 0) AS FATURAMENTO_BRUTO,
                    COALESCE(SUM(COALESCE(v.VALORDESC, 0) + COALESCE(v.VALORDESCSERV, 0)), 0) AS TOTAL_DESCONTOS,
                    COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_TOTAL,
                    COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_LIQUIDO,
                    COALESCE(AVG(v.VALORLIQUIDO), 0) AS TICKET_MEDIO
                FROM TMOV v
                WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
                  AND v.DATACANCELAMENTOMOV IS NULL
                  {where_tmv}
                  {where_date}
            """
        rows = execute_query(sql, sql_params if sql_params else None)
        return rows

    elif tool_name == "consultar_vendas_por_mes":
        ano = params.get("ano")
        data_inicio, data_fim = resolve_period_dates(params)
        codigos_tmv = resolve_codigos_tmv(params)
        vendedor_id = params.get("vendedorId")
        cod_filiais = resolve_cod_filiais(params)
        tipo_operacao = str(params.get("tipoOperacao", "venda")).lower().strip()
        ordenar_por = str(params.get("ordenarPor", "valor")).lower().strip()
        limite = params.get("limite")

        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        sql_params = list(codigos_tmv)

        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            sql_params.append(str(vendedor_id))

        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        if filial_clause:
            where_tmv += f" {filial_clause}"
            sql_params.extend(filial_params)

        where_date = ""
        if data_inicio and data_fim:
            where_date = "AND v.DATAEMISSAO BETWEEN ? AND ?"
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            where_date = "AND v.DATAEMISSAO >= ?"
            sql_params.append(data_inicio)
        elif ano:
            where_date = "AND EXTRACT(YEAR FROM v.DATAEMISSAO) = ?"
            sql_params.append(int(ano))
        else:
            # Padrão: ano corrente (ex: 2026)
            where_date = "AND EXTRACT(YEAR FROM v.DATAEMISSAO) = ?"
            sql_params.append(date.today().year)

        order_clause = "ORDER BY FATURAMENTO_LIQUIDO DESC" if ordenar_por in ("valor", "faturamento", "ranking") else "ORDER BY ANO ASC, MES ASC"
        first_clause = f"FIRST {int(limite)} " if limite else ""

        sql = f"""
            SELECT {first_clause}
                EXTRACT(YEAR FROM v.DATAEMISSAO) AS ANO,
                EXTRACT(MONTH FROM v.DATAEMISSAO) AS MES,
                COUNT(v.IDMOV) AS TOTAL_VENDAS,
                COALESCE(SUM(v.VALORBRUTO), 0) AS VALOR_BRUTO,
                COALESCE(SUM(COALESCE(v.VALORDESC, 0) + COALESCE(v.VALORDESCSERV, 0)), 0) AS TOTAL_DESCONTOS,
                COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_LIQUIDO,
                COALESCE(SUM(v.VALORLIQUIDO), 0) AS FATURAMENTO_TOTAL,
                COALESCE(AVG(v.VALORLIQUIDO), 0) AS TICKET_MEDIO
            FROM TMOV v
            WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
              {where_date}
            GROUP BY 1, 2
            {order_clause}
        """

        rows = execute_query(sql, sql_params if sql_params else None)
        if rows.get("success") and isinstance(rows.get("data"), list):
            meses_nomes = [
                "", "Janeiro", "Fevereiro", "Março", "Abril", "Maio", "Junho",
                "Julho", "Agosto", "Setembro", "Outubro", "Novembro", "Dezembro"
            ]
            for item in rows["data"]:
                m = int(item.get("MES") or 0)
                item["NOME_MES"] = meses_nomes[m] if 1 <= m <= 12 else f"Mês {m}"
                item["PERIODO"] = f"{item['NOME_MES']}/{item.get('ANO')}"
        return rows

    elif tool_name == "consultar_ranking_produtos":
        limite = int(params.get("limite", 5))
        data_inicio, data_fim = resolve_period_dates(params)
        codigos_tmv = resolve_codigos_tmv(params)
        vendedor_id = params.get("vendedorId")
        cod_filiais = resolve_cod_filiais(params)
        
        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        sql_params = list(codigos_tmv)
        
        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            sql_params.append(str(vendedor_id))

        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        if filial_clause:
            where_tmv += f" {filial_clause}"
            sql_params.extend(filial_params)
        
        where_date = ""
        if data_inicio and data_fim:
            where_date = "AND v.DATAEMISSAO BETWEEN ? AND ?"
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            where_date = "AND v.DATAEMISSAO >= ?"
            sql_params.append(data_inicio)
        elif data_fim:
            where_date = "AND v.DATAEMISSAO <= ?"
            sql_params.append(data_fim)

        # Relacionamento estrito: TMOVITENS i vinculado à TMOV v por (IDMOV, CODEMPRESA).
        # Nome oficial do produto no TGA é TPRODUTO.NOMEFANTASIA (p.DESCRICAO é BLOB de ficha técnica/aplicações).
        # Receita líquida oficial do item abate descontos/rateios e soma despesas/frete/seguro rateados.
        sql = f"""
            SELECT FIRST {limite}
                i.CODPRD,
                COALESCE(NULLIF(TRIM(p.NOMEFANTASIA), ''), NULLIF(TRIM(i.DESCRICAO), ''), 'Produto ' || i.CODPRD) AS DESCRICAO,
                COALESCE(i.CODUND, p.UNIDADE, 'UN') AS UNIDADE,
                SUM(i.QUANTIDADE) AS QTD_TOTAL,
                SUM(
                    i.VALORTOTALITEM
                    - COALESCE(i.VALORDESC, 0)
                    - COALESCE(i.RATEIODESC, 0)
                    - COALESCE(i.RATEIODESCSERV, 0)
                    + COALESCE(i.VALORDESP, 0)
                    + COALESCE(i.RATEIODESP, 0)
                    + COALESCE(i.RATEIOSEGURO, 0)
                    + COALESCE(i.RATEIOFRETE, 0)
                ) AS VALOR_TOTAL,
                SUM(i.VALORTOTALITEM) AS VALOR_BRUTO
            FROM TMOVITENS i
            JOIN TMOV v ON v.IDMOV = i.IDMOV AND v.CODEMPRESA = i.CODEMPRESA
            LEFT JOIN TPRODUTO p ON p.CODPRD = i.CODPRD AND p.CODEMPRESA = i.CODEMPRESA
            WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
              {where_date}
            GROUP BY 1, 2, 3
            ORDER BY 5 DESC
        """
        rows = execute_query(sql, sql_params if sql_params else None)
        return rows

    elif tool_name == "consultar_ranking_clientes":
        limite = int(params.get("limite", 5))
        data_inicio = params.get("dataInicio")
        data_fim = params.get("dataFim")
        codigos_tmv = resolve_codigos_tmv(params)
        vendedor_id = params.get("vendedorId")
        cod_filiais = resolve_cod_filiais(params)

        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        sql_params = list(codigos_tmv)
        
        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            sql_params.append(str(vendedor_id))

        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        if filial_clause:
            where_tmv += f" {filial_clause}"
            sql_params.extend(filial_params)

        where_date = ""
        if data_inicio and data_fim:
            where_date = "AND v.DATAEMISSAO BETWEEN ? AND ?"
            sql_params.extend([data_inicio, data_fim])

        sql = f"""
            SELECT FIRST {limite}
                c.CODCFO,
                COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME, 'Cliente sem nome') AS NOME_CLIENTE,
                c.CIDADE,
                COUNT(v.IDMOV) AS TOTAL_COMPRAS,
                SUM(v.VALORLIQUIDO) AS VALOR_TOTAL
            FROM TMOV v
            JOIN FCFO c ON c.CODCFO = v.CODCFO AND c.CODEMPRESA = v.CODEMPRESA
            WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
              {where_date}
            GROUP BY 1, 2, 3
            ORDER BY 5 DESC
        """
        return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "consultar_pedidos_orcamentos":
        limite = int(params.get("limite", 500))
        if limite > 2000:
            limite = 2000
        elif limite < 1:
            limite = 500
        data_inicio, data_fim = resolve_period_dates(params)
        codigos_tmv = resolve_codigos_tmv(params)
        tipo_operacao = str(params.get("tipoOperacao", "venda")).lower().strip()
        is_orcamento = tipo_operacao in ("orcamento", "orcamentos", "cotacao")
        vendedor_id = params.get("vendedorId")
        cod_filiais = resolve_cod_filiais(params)
        status_pedido = params.get("statusPedido")
        ordenar_por = str(params.get("ordenarPor", "data") or "data").lower().strip()
        busca = str(params.get("busca", "")).strip()

        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        sql_params = list(codigos_tmv)

        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            sql_params.append(str(vendedor_id))

        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        if filial_clause:
            where_tmv += f" {filial_clause}"
            sql_params.extend(filial_params)

        where_date = ""
        if data_inicio and data_fim:
            where_date = "AND v.DATAEMISSAO BETWEEN ? AND ?"
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            where_date = "AND v.DATAEMISSAO = ?"
            sql_params.append(data_inicio)
        elif data_fim:
            where_date = "AND v.DATAEMISSAO <= ?"
            sql_params.append(data_fim)

        # No ERP TGA, STATUSPEDIDO ('D'/'P'/'A') controla apenas o atendimento de orçamentos/propostas.
        # Vendas efetivas (ex.: 2.2.03) podem permanecer com STATUSPEDIDO = 'D' mesmo já quitadas (STATUS = 'Q').
        where_status = ""
        if is_orcamento and status_pedido:
            st = str(status_pedido).upper().strip()
            if st in ("A", "FATURADO", "FATURADOS", "CONCLUIDO"):
                where_status = "AND v.STATUSPEDIDO = 'A'"
            elif st in ("D", "ABERTO", "ABERTOS", "PENDENTE"):
                where_status = "AND (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO = 'D')"
            elif st in ("P", "PARCIAL", "PARCIAIS"):
                where_status = "AND v.STATUSPEDIDO = 'P'"
            elif st in ("TODOS", "ALL"):
                where_status = ""
            elif st in ("ATIVO", "ATIVOS", "PIPELINE"):
                where_status = "AND (v.STATUSPEDIDO IS NULL OR v.STATUSPEDIDO IN ('D', 'P'))"
            else:
                where_status = "AND v.STATUSPEDIDO = ?"
                sql_params.append(st)

        where_busca = ""
        if busca:
            where_busca = "AND (v.NUMEROMOV STARTING WITH ? OR UPPER(c.NOMEFANTASIA) LIKE UPPER(?) OR UPPER(c.NOME) LIKE UPPER(?))"
            like_busca = f"%{busca}%"
            sql_params.extend([busca, like_busca, like_busca])

        if is_orcamento:
            status_desc_expr = """CASE
                    WHEN v.STATUSPEDIDO = 'A' THEN 'Faturado'
                    WHEN v.STATUSPEDIDO = 'P' THEN 'Parcial'
                    WHEN v.STATUSPEDIDO = 'D' THEN 'Em Aberto'
                    ELSE 'Sem Status'
                END"""
        else:
            status_desc_expr = """CASE
                    WHEN v.STATUS = 'Q' THEN 'Quitado'
                    WHEN v.STATUS = 'F' THEN 'Faturado'
                    WHEN v.STATUS = 'P' THEN 'Parc. Quitado'
                    WHEN v.STATUS = 'R' THEN 'Refaturado'
                    WHEN v.STATUS = 'A' THEN 'A Faturar'
                    ELSE 'Faturado'
                END"""

        if ordenar_por in ("valor", "maior_valor", "valor_desc", "faturamento", "ranking", "maiores"):
            order_clause = "ORDER BY v.VALORLIQUIDO DESC, v.DATAEMISSAO DESC, v.IDMOV DESC"
        elif ordenar_por in ("menor_valor", "valor_asc", "menores"):
            order_clause = "ORDER BY v.VALORLIQUIDO ASC, v.DATAEMISSAO DESC, v.IDMOV DESC"
        else:
            order_clause = "ORDER BY v.DATAEMISSAO DESC, v.IDMOV DESC"

        sql = f"""
            SELECT FIRST {limite}
                v.IDMOV,
                v.NUMEROMOV,
                v.CODTMV,
                tm.NOME AS TIPO_MOVIMENTO,
                v.DATAEMISSAO,
                v.VALORLIQUIDO,
                v.STATUSPEDIDO,
                TRIM({status_desc_expr}) AS DESCRICAO_STATUS_PEDIDO,
                v.STATUS,
                COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME, 'Cliente sem nome') AS NOME_CLIENTE,
                c.CODCFO,
                v.CODVEN1 AS VENDEDOR,
                v.CODFILIAL
            FROM TMOV v
            LEFT JOIN TTIPOMOV tm ON tm.CODTIPOMOV = v.CODTMV AND tm.CODEMPRESA = v.CODEMPRESA
            LEFT JOIN FCFO c ON c.CODCFO = v.CODCFO AND c.CODEMPRESA = v.CODEMPRESA
            WHERE (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
              {where_date}
              {where_status}
              {where_busca}
            {order_clause}
        """
        return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "consultar_fluxo_financeiro":
        data_inicio, data_fim = resolve_period_dates(params, is_financeiro=True)
        if not data_inicio and not data_fim:
            data_inicio = params.get("dataVencimentoDe")
            data_fim = params.get("dataVencimentoAte")
        tipo = str(params.get("tipo", "")).strip().upper()
        apenas_pendentes = params.get("apenasPendentes", True)
        excluir_previsao = params.get("excluirPrevisao", True)
        tipos_doc = params.get("tiposDocumento")
        status = params.get("status")
        consolidado = params.get("consolidado", False)
        cod_filiais = resolve_cod_filiais(params)

        conditions = []
        sql_params = []

        if cod_filiais:
            if len(cod_filiais) == 1:
                conditions.append("f.CODFILIAL = ?")
                sql_params.append(int(cod_filiais[0]))
            else:
                placeholders = ", ".join(["?"] * len(cod_filiais))
                conditions.append(f"f.CODFILIAL IN ({placeholders})")
                sql_params.extend([int(x) for x in cod_filiais])

        # Regra de negócio: STATUSLAN = 'A' para pendentes; quando todos, excluir sempre 'C' (Cancelado) e 'F' (Faturado/Substituído)
        if status:
            conditions.append("f.STATUSLAN = ?")
            sql_params.append(status)
        elif apenas_pendentes:
            conditions.append("f.STATUSLAN = 'A'")
        else:
            conditions.append("f.STATUSLAN NOT IN ('C', 'F')")

        # Regra de negócio oficial TGA: excluir títulos inativos e duplicatas descontadas em banco
        conditions.append("(f.INATIVO = 'F' OR f.INATIVO IS NULL)")
        conditions.append("COALESCE(f.DESCONTADO, 'F') = 'F'")

        # Em títulos abertos padrão (sem status explícito diferente de 'A'), excluir títulos com cheque vinculado
        if apenas_pendentes and (not status or str(status).upper().strip() == 'A'):
            conditions.append("(f.NUMEROCHEQUE IS NULL OR TRIM(f.NUMEROCHEQUE) = '')")

        # Regra oficial TGA: excluir Previsões ('P') e Vale Compra ('V') via FTIPODOC.CLASSIFICACAO
        # (cobre 'PRE', 'PRV' e qualquer código customizado pelo cliente)
        if excluir_previsao:
            conditions.append("COALESCE(TRIM(td.CLASSIFICACAO), '') NOT IN ('P', 'V')")
            conditions.append("(f.CODTDO IS NULL OR UPPER(TRIM(f.CODTDO)) NOT IN ('PRE', 'PRV'))")

        # Tipos de documento permitidos (ex: DP, BO, CH)
        if isinstance(tipos_doc, list) and len(tipos_doc) > 0:
            placeholders = ", ".join(["?"] * len(tipos_doc))
            conditions.append(f"UPPER(TRIM(f.CODTDO)) IN ({placeholders})")
            sql_params.extend([str(td).strip().upper() for td in tipos_doc])

        # Regra de negócio: TIPO = 'P' (Pagar) e 'R' (Receber)
        if tipo in ("P", "PAGAR"):
            conditions.append("f.PAGREC = 'P'")
        elif tipo in ("R", "RECEBER"):
            conditions.append("f.PAGREC = 'R'")

        # Filtro dinâmico por data de vencimento (DATAVENCIMENTO)
        if data_inicio and data_fim:
            conditions.append("f.DATAVENCIMENTO BETWEEN ? AND ?")
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            conditions.append("f.DATAVENCIMENTO >= ?")
            sql_params.append(data_inicio)
        elif data_fim:
            conditions.append("f.DATAVENCIMENTO <= ?")
            sql_params.append(data_fim)

        where_clause = "WHERE " + " AND ".join(conditions) if conditions else ""

        if consolidado:
            agrupar_por_filial = bool(params.get("agruparPorFilial", False))
            if isinstance(params.get("agruparPorFilial"), str):
                agrupar_por_filial = params.get("agruparPorFilial").lower().strip() in ("true", "1", "s", "sim")
            if agrupar_por_filial:
                sql = f"""
                    SELECT
                        f.CODFILIAL,
                        f.PAGREC AS TIPO,
                        COUNT(f.IDLAN) AS TOTAL_TITULOS,
                        COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS VALORABERTO,
                        COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS TOTAL_ABERTO,
                        COALESCE(SUM(f.VALORORIGINAL), 0) AS VALORORIGINAL,
                        COALESCE(SUM(f.VALORORIGINAL), 0) AS TOTAL_ORIGINAL
                    FROM FLAN f
                    LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
                    {where_clause}
                    GROUP BY f.CODFILIAL, f.PAGREC
                """
            else:
                sql = f"""
                    SELECT
                        f.PAGREC AS TIPO,
                        COUNT(f.IDLAN) AS TOTAL_TITULOS,
                        COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS VALORABERTO,
                        COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS TOTAL_ABERTO,
                        COALESCE(SUM(f.VALORORIGINAL), 0) AS VALORORIGINAL,
                        COALESCE(SUM(f.VALORORIGINAL), 0) AS TOTAL_ORIGINAL
                    FROM FLAN f
                    LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
                    {where_clause}
                    GROUP BY f.PAGREC
                """
            return execute_query(sql, sql_params if sql_params else None)
        else:
            limite = int(params.get("limite", 500))
            if limite > 2000:
                limite = 2000
            elif limite < 1:
                limite = 500
            sql = f"""
                SELECT FIRST {limite}
                    f.IDLAN,
                    f.PAGREC AS TIPO,
                    COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME, f.HISTORICO, 'Diversos') AS NOMECFO,
                    f.DATAVENCIMENTO,
                    f.VALORORIGINAL,
                    f.VALORORIGINAL AS TOTAL_ORIGINAL,
                    COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL) AS VALORABERTO,
                    COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL) AS TOTAL_ABERTO,
                    f.STATUSLAN,
                    f.CODFILIAL
                FROM FLAN f
                LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
                LEFT JOIN FCFO c ON c.CODCFO = f.CODCFO AND c.CODEMPRESA = f.CODEMPRESA
                {where_clause}
                ORDER BY f.DATAVENCIMENTO ASC, f.VALORORIGINAL DESC
            """
            return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "consultar_tipos_movimento_erp":
        # No Firebird do ERP TGA a tabela TTIPOMOV possui CODTIPOMOV, NOME e INATIVO
        # Retorna compras (1.2), devoluções de compra (1.3), orçamentos (2.1), vendas (2.2) e devoluções de venda (2.3)
        sql = """
            SELECT 
                tm.CODTIPOMOV AS CODTMV, 
                COALESCE(tm.NOME, 'Sem Descricao') AS DESCRICAO
            FROM TTIPOMOV tm
            WHERE (
                tm.CODTIPOMOV STARTING WITH '1.2'
                OR tm.CODTIPOMOV STARTING WITH '1.3'
                OR tm.CODTIPOMOV STARTING WITH '2.1'
                OR tm.CODTIPOMOV STARTING WITH '2.2'
                OR tm.CODTIPOMOV STARTING WITH '2.3'
            )
              AND (tm.INATIVO IS NULL OR tm.INATIVO <> 'T')
            ORDER BY tm.CODTIPOMOV ASC
        """
        return execute_query(sql)

    elif tool_name == "consultar_vendedores_erp":
        # Tabela TVENDEDOR no ERP TGA usa CODVEN, NOME e INATIVO
        busca = str(params.get("busca", "") or "").strip()
        try:
            where_extra = ""
            sql_params = None
            if busca:
                busca_sem_acento = "".join(
                    ch for ch in unicodedata.normalize("NFKD", busca) if not unicodedata.combining(ch)
                )
                or_parts = ["UPPER(v.NOME) CONTAINING UPPER(?)"]
                sql_params = [busca]
                if busca_sem_acento and busca_sem_acento.upper() != busca.upper():
                    or_parts.append("UPPER(v.NOME) CONTAINING UPPER(?)")
                    sql_params.append(busca_sem_acento)
                if len(busca) <= 15:
                    or_parts.append("TRIM(v.CODVEN) = ?")
                    sql_params.append(busca)
                where_extra = f" AND ({' OR '.join(or_parts)})"
            sql = f"""
                SELECT 
                    TRIM(v.CODVEN) AS CODVEN, 
                    TRIM(COALESCE(v.NOME, 'Vendedor ' || v.CODVEN)) AS NOME 
                FROM TVENDEDOR v 
                WHERE (v.INATIVO IS NULL OR v.INATIVO <> 'T')
                {where_extra}
                ORDER BY v.NOME ASC
            """
            res = execute_query(sql, sql_params)
            if res.get("success") and (len(res.get("data", [])) > 0 or bool(busca)):
                return res
        except Exception:
            pass
        if busca:
            return {"success": True, "data": [], "executionTimeMs": 0}
        # Fallback para distintos vendedores registrados em TMOV
        cod_filiais = resolve_cod_filiais(params)
        filial_clause, filial_params = build_filial_clause("v", cod_filiais)
        sql = f"""
            SELECT DISTINCT 
                TRIM(v.CODVEN1) AS CODVEN, 
                'Vendedor ' || TRIM(v.CODVEN1) AS NOME 
            FROM TMOV v 
            WHERE v.CODVEN1 IS NOT NULL AND v.CODVEN1 <> ''
              {filial_clause}
            ORDER BY 1 ASC
        """
        return execute_query(sql, filial_params if filial_params else None)

    elif tool_name == "consultar_formas_pagamento_erp":
        sql = """
            SELECT 
                TRIM(fp.CODFORMA) AS CODFORMA, 
                TRIM(fp.DESCRICAO) AS DESCRICAO,
                fp.INATIVO
            FROM FFORMAPAG fp
            WHERE (fp.INATIVO IS NULL OR fp.INATIVO <> 'T')
            ORDER BY fp.DESCRICAO ASC
        """
        return execute_query(sql)

    elif tool_name == "consultar_caixas_erp":
        sql = """
            SELECT
                TRIM(c.CODCAIXA) AS CODCAIXA,
                TRIM(c.DESCRICAO) AS DESCRICAO,
                c.INATIVO
            FROM FCAIXA c
            WHERE (c.INATIVO IS NULL OR c.INATIVO = 'F')
            ORDER BY c.CODCAIXA ASC
        """
        return execute_query(sql)

    elif tool_name == "consultar_tipos_documento_erp":
        sql = """
            SELECT
                TRIM(CODTIPODOC) AS CODTIPODOC,
                TRIM(DESCRICAO) AS DESCRICAO,
                TRIM(PAGREC) AS PAGREC,
                TRIM(CLASSIFICACAO) AS CLASSIFICACAO,
                INATIVO
            FROM FTIPODOC
            WHERE (INATIVO = 'F' OR INATIVO IS NULL)
            ORDER BY CODTIPODOC ASC
        """
        return execute_query(sql)

    elif tool_name == "consultar_extratos_formas_pagamento":
        data_inicio, data_fim = resolve_period_dates(params, is_financeiro=False)
        consolidado = params.get("consolidado", True)
        if isinstance(consolidado, str):
            consolidado = consolidado.lower() in ("true", "1", "s", "sim")
        cod_forma_filtro = params.get("codForma")
        cod_caixa_filtro = params.get("codCaixa")
        tipo_operacao = str(params.get("tipoOperacao") or "todos").strip().lower()
        excluir_transferencias_raw = params.get("excluirTransferencias", False)
        if isinstance(excluir_transferencias_raw, str):
            excluir_transferencias = excluir_transferencias_raw.lower() in ("true", "1", "s", "sim")
        else:
            excluir_transferencias = bool(excluir_transferencias_raw)

        # Consulta na tabela FEXTRATO (entradas 'D', saídas 'S' e transferências 'T' no caixa)
        # IMPORTANTE (validado contra relatório oficial TGA): NÃO filtrar DATAESTORNO IS NULL,
        # pois o TGA grava DATAESTORNO em transferências legítimas de liquidação de cartão entre caixas.
        conditions = [
            "(C.INATIVO IS NULL OR C.INATIVO = 'F')",
            "E.DATACANCELAMENTO IS NULL",
        ]
        sql_params = []

        if tipo_operacao in ("entradas", "entrada", "recebimentos", "recebimento", "d"):
            conditions.append("TRIM(E.TIPO) = 'D' AND E.VALOR >= 0")
        elif tipo_operacao in ("saidas", "saida", "pagamentos", "pagamento", "s"):
            conditions.append("((TRIM(E.TIPO) = 'S') OR (TRIM(E.TIPO) <> 'D' AND TRIM(E.TIPO) <> 'T' AND E.VALOR < 0) OR (COALESCE(E.ETAXACARTAO, 'F') = 'T' AND E.VALOR < 0))")

        if excluir_transferencias:
            conditions.append("TRIM(COALESCE(E.TIPO, '')) <> 'T'")

        if cod_caixa_filtro and str(cod_caixa_filtro).strip():
            conditions.append("TRIM(E.CODCAIXA) = ?")
            sql_params.append(str(cod_caixa_filtro).strip())

        cod_filiais = resolve_cod_filiais(params)
        if cod_filiais:
            if len(cod_filiais) == 1:
                conditions.append("E.CODFILIAL = ?")
                sql_params.append(int(cod_filiais[0]))
            else:
                placeholders = ", ".join(["?"] * len(cod_filiais))
                conditions.append(f"E.CODFILIAL IN ({placeholders})")
                sql_params.extend([int(x) for x in cod_filiais])

        if data_inicio and data_fim:
            conditions.append("E.DATA BETWEEN ? AND ?")
            sql_params.extend([data_inicio, data_fim])
        elif data_inicio:
            conditions.append("E.DATA = ?")
            sql_params.append(data_inicio)

        if cod_forma_filtro:
            cod_limpo = str(cod_forma_filtro).strip()
            if cod_limpo.upper() in ("OUTRAS", "OUTROS", "SEM_FORMA", "NULL"):
                formas_marcadas = params.get("formasMarcadas")
                if isinstance(formas_marcadas, list) and len(formas_marcadas) > 0:
                    placeholders = ", ".join(["?"] * len(formas_marcadas))
                    conditions.append(f"(E.CODFORMA IS NULL OR TRIM(E.CODFORMA) NOT IN ({placeholders}))")
                    sql_params.extend([str(f).strip() for f in formas_marcadas])
                else:
                    conditions.append("E.CODFORMA IS NULL")
            else:
                conditions.append("TRIM(E.CODFORMA) = ?")
                sql_params.append(cod_limpo)

        where_clause = "WHERE " + " AND ".join(conditions)

        if consolidado:
            agrupar_por_filial = bool(params.get("agruparPorFilial", False))
            if isinstance(params.get("agruparPorFilial"), str):
                agrupar_por_filial = params.get("agruparPorFilial").lower().strip() in ("true", "1", "s", "sim")
            if agrupar_por_filial:
                sql = f"""
                    SELECT
                        E.CODFILIAL,
                        TRIM(E.CODCAIXA) AS CODCAIXA,
                        COALESCE(TRIM(C.DESCRICAO), 'CAIXA') AS NOME_CAIXA,
                        TRIM(E.TIPO) AS TIPO,
                        TRIM(E.CODFORMA) AS CODFORMA,
                        COALESCE(TRIM(F.DESCRICAO), 'NÃO IDENTIFICADO') AS NOME_FORMA,
                        COUNT(E.IDEXTRATO) AS QTD_RECEBIMENTOS,
                        COUNT(E.IDEXTRATO) AS QTD_LANCAMENTOS,
                        COALESCE(SUM(E.VALOR), 0) AS TOTAL_RECEBIDO,
                        COALESCE(SUM(E.VALOR), 0) AS TOTAL_VALOR
                    FROM FEXTRATO E
                    LEFT JOIN FCAIXA C ON (C.CODEMPRESA = E.CODEMPRESA AND C.CODCAIXA = E.CODCAIXA)
                    LEFT JOIN FFORMAPAG F ON (E.CODEMPRESA = F.CODEMPRESA AND E.CODFORMA = F.CODFORMA)
                    {where_clause}
                    GROUP BY E.CODFILIAL, E.CODCAIXA, C.DESCRICAO, E.TIPO, E.CODFORMA, F.DESCRICAO
                    ORDER BY ABS(COALESCE(SUM(E.VALOR), 0)) DESC
                """
            else:
                sql = f"""
                    SELECT
                        TRIM(E.CODCAIXA) AS CODCAIXA,
                        COALESCE(TRIM(C.DESCRICAO), 'CAIXA') AS NOME_CAIXA,
                        TRIM(E.TIPO) AS TIPO,
                        TRIM(E.CODFORMA) AS CODFORMA,
                        COALESCE(TRIM(F.DESCRICAO), 'NÃO IDENTIFICADO') AS NOME_FORMA,
                        COUNT(E.IDEXTRATO) AS QTD_RECEBIMENTOS,
                        COUNT(E.IDEXTRATO) AS QTD_LANCAMENTOS,
                        COALESCE(SUM(E.VALOR), 0) AS TOTAL_RECEBIDO,
                        COALESCE(SUM(E.VALOR), 0) AS TOTAL_VALOR
                    FROM FEXTRATO E
                    LEFT JOIN FCAIXA C ON (C.CODEMPRESA = E.CODEMPRESA AND C.CODCAIXA = E.CODCAIXA)
                    LEFT JOIN FFORMAPAG F ON (E.CODEMPRESA = F.CODEMPRESA AND E.CODFORMA = F.CODFORMA)
                    {where_clause}
                    GROUP BY E.CODCAIXA, C.DESCRICAO, E.TIPO, E.CODFORMA, F.DESCRICAO
                    ORDER BY ABS(COALESCE(SUM(E.VALOR), 0)) DESC
                """
            return execute_query(sql, sql_params if sql_params else None)
        else:
            limite = int(params.get("limite", 300))
            if limite > 1000:
                limite = 1000
            elif limite < 1:
                limite = 300
            sql = f"""
                SELECT FIRST {limite}
                    E.IDEXTRATO,
                    TRIM(E.CODCAIXA) AS CODCAIXA,
                    COALESCE(TRIM(C.DESCRICAO), 'CAIXA') AS NOME_CAIXA,
                    TRIM(E.CODFORMA) AS CODFORMA,
                    COALESCE(TRIM(F.DESCRICAO), 'NÃO IDENTIFICADO') AS NOME_FORMA,
                    COALESCE(TRIM(E.HISTORICO), 'Lançamento em Caixa') AS HISTORICO,
                    E.DATA,
                    E.DATADIGITACAO,
                    E.VALOR,
                    E.TIPO,
                    E.COMPENSADO,
                    E.CODFILIAL
                FROM FEXTRATO E
                LEFT JOIN FCAIXA C ON (C.CODEMPRESA = E.CODEMPRESA AND C.CODCAIXA = E.CODCAIXA)
                LEFT JOIN FFORMAPAG F ON (E.CODEMPRESA = F.CODEMPRESA AND E.CODFORMA = F.CODFORMA)
                {where_clause}
                ORDER BY E.DATA DESC, E.IDEXTRATO DESC
            """
            return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "consultar_itens":
        termo = str(params.get("busca", "")).strip()
        filtro_estoque = str(params.get("filtroEstoque", "todos")).strip().lower()
        tabela_saldo = str(params.get("tabelaSaldo", "saldo1")).strip().lower()
        cod_filiais = resolve_cod_filiais(params)
        incluir_saldos_filiais = bool(params.get("incluirSaldosFiliais", False))
        if isinstance(params.get("incluirSaldosFiliais"), str):
            incluir_saldos_filiais = params.get("incluirSaldosFiliais").lower().strip() in ("true", "1", "s", "sim")
        limite = int(params.get("limite", 40))
        if limite > 100:
            limite = 100
        elif limite < 1:
            limite = 40

        # Proteção contra sobrecarga do servidor: não busca todos os itens se não houver termo pesquisado
        if not termo:
            return {
                "success": True,
                "data": [],
                "executionTimeMs": 0
            }

        conditions = [
            "(p.INATIVO IS NULL OR p.INATIVO <> 'T')",
            "p.CODPRDPRINCIPAL IS NULL",
            "(p.TIPO IS NULL OR p.TIPO = 'P')",
        ]
        sql_params = []

        # cod_filiais é estritamente uma lista de inteiros positivos validados por resolve_cod_filiais
        if len(cod_filiais) == 1:
            filial_saldo_filter = f" AND s.CODFILIAL = {int(cod_filiais[0])}"
        elif len(cod_filiais) > 1:
            filial_saldo_filter = f" AND s.CODFILIAL IN ({', '.join(str(int(x)) for x in cod_filiais)})"
        else:
            filial_saldo_filter = ""

        saldo_subquery = (
            f"(SELECT SUM(s.SALDOFISICO2) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_filter})"
            if tabela_saldo == "saldo2"
            else f"(SELECT SUM(s.SALDOFISICO1) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_filter})"
        )

        if filtro_estoque == "com_estoque":
            conditions.append(f"COALESCE({saldo_subquery}, 0) > 0")
        elif filtro_estoque in ("sem_estoque", "zerado", "negativo"):
            conditions.append(f"COALESCE({saldo_subquery}, 0) <= 0")

        or_clauses = [
            "p.CODPRD STARTING WITH ?",
            "TRIM(p.CODBARRAS) = ?",
            "UPPER(COALESCE(p.NUMNOFABRIC, '')) CONTAINING UPPER(?)",
            "UPPER(p.NOMEFANTASIA) LIKE UPPER(?)",
            "p.DESCRICAO CONTAINING ?"
        ]
        like_term = f"%{termo}%"
        sql_params.extend([termo, termo, termo, like_term, termo])

        if termo.isdigit() and len(termo) <= 10 and int(termo) <= 2147483647:
            or_clauses.append("p.CODIGOREDUZIDO = ?")
            sql_params.append(int(termo))

        conditions.append(f"({' OR '.join(or_clauses)})")

        where_clause = "WHERE " + " AND ".join(conditions)
        sql = f"""
            SELECT FIRST {limite}
                p.CODPRD AS CODIGO,
                COALESCE(NULLIF(TRIM(p.NOMEFANTASIA), ''), CAST(SUBSTRING(p.DESCRICAO FROM 1 FOR 120) AS VARCHAR(120)), 'Produto ' || p.CODPRD) AS NOME,
                COALESCE(p.UNIDADE, 'UN') AS UNIDADE,
                COALESCE(p.PRECO1, 0) AS PRECO1,
                COALESCE(p.PRECO2, 0) AS PRECO2,
                COALESCE((SELECT SUM(s.SALDOFISICO1) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_filter}), 0) AS SALDO_FISICO,
                COALESCE((SELECT SUM(s.SALDOFISICO2) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_filter}), 0) AS SALDO_FISCAL,
                p.CODBARRAS AS CODIGO_BARRAS
            FROM TPRODUTO p
            {where_clause}
            ORDER BY 2 ASC
        """
        res = execute_query(sql, sql_params if sql_params else None)
        if incluir_saldos_filiais and res.get("success") and isinstance(res.get("data"), list) and len(res["data"]) > 0:
            cods = [str(r.get("CODIGO") or "").strip() for r in res["data"] if str(r.get("CODIGO") or "").strip()]
            if cods:
                placeholders = ", ".join(["?"] * len(cods))
                saldos_sql = f"""
                    SELECT
                        TRIM(s.CODPRD) AS CODIGO,
                        s.CODFILIAL,
                        COALESCE(SUM(s.SALDOFISICO1), 0) AS SALDO_FISICO,
                        COALESCE(SUM(s.SALDOFISICO2), 0) AS SALDO_FISCAL
                    FROM TPRODSALDO s
                    WHERE TRIM(s.CODPRD) IN ({placeholders}){filial_saldo_filter}
                    GROUP BY 1, 2
                    ORDER BY 1, 2
                """
                saldos_res = execute_query(saldos_sql, cods)
                if saldos_res.get("success") and isinstance(saldos_res.get("data"), list):
                    grouped = {}
                    for sr in saldos_res["data"]:
                        code = str(sr.get("CODIGO") or "").strip()
                        grouped.setdefault(code, []).append({
                            "CODFILIAL": int(sr.get("CODFILIAL") or 0),
                            "SALDO_FISICO": float(sr.get("SALDO_FISICO") or 0),
                            "SALDO_FISCAL": float(sr.get("SALDO_FISCAL") or 0),
                        })
                    for row in res["data"]:
                        code = str(row.get("CODIGO") or "").strip()
                        row["SALDOS_FILIAIS"] = grouped.get(code, [])
        return res

    elif tool_name == "consultar_clientes_erp":
        busca = str(params.get("busca", "")).strip()
        limite = int(params.get("limite", 30))
        if limite > 100:
            limite = 100
        elif limite < 1:
            limite = 30

        conditions = ["(c.TIPO IN ('C', 'A') OR c.CODCFO STARTING WITH 'C')"]
        sql_params = []

        if busca:
            clean_busca = busca.strip()
            digits = re.sub(r'\D', '', clean_busca)

            or_clauses = [
                "c.NOME CONTAINING ?",
                "c.NOMEFANTASIA CONTAINING ?",
                "c.CIDADE CONTAINING ?"
            ]
            sql_params.extend([clean_busca, clean_busca, clean_busca])
            if len(clean_busca) <= 15:
                or_clauses.insert(0, "c.CODCFO STARTING WITH ?")
                sql_params.insert(0, clean_busca)

            if len(digits) >= 3:
                or_clauses.append("REPLACE(REPLACE(REPLACE(c.CGCCFO, '.', ''), '-', ''), '/', '') STARTING WITH ?")
                sql_params.append(digits)
                if len(clean_busca) <= 20:
                    or_clauses.append("c.CGCCFO STARTING WITH ?")
                    sql_params.append(clean_busca)
            elif len(clean_busca) >= 3 and len(clean_busca) <= 20:
                or_clauses.append("c.CGCCFO CONTAINING ?")
                sql_params.append(clean_busca)

            conditions.append(f"({' OR '.join(or_clauses)})")

            escaped_busca = clean_busca.replace("'", "''")
            if len(clean_busca) <= 15:
                order_by = f"""
                    CASE 
                        WHEN c.CODCFO = '{escaped_busca}' THEN 1
                        WHEN c.CODCFO STARTING WITH '{escaped_busca}' THEN 2
                        WHEN UPPER(c.NOMEFANTASIA) STARTING WITH UPPER('{escaped_busca}') THEN 3
                        WHEN UPPER(c.NOME) STARTING WITH UPPER('{escaped_busca}') THEN 4
                        ELSE 5
                    END, c.NOME ASC
                """
            else:
                order_by = f"""
                    CASE 
                        WHEN UPPER(c.NOMEFANTASIA) STARTING WITH UPPER('{escaped_busca}') THEN 1
                        WHEN UPPER(c.NOME) STARTING WITH UPPER('{escaped_busca}') THEN 2
                        ELSE 3
                    END, c.NOME ASC
                """
        else:
            order_by = "c.DATAHORAATUALIZACAO DESC NULLS LAST, c.NOME ASC"

        where_clause = "WHERE " + " AND ".join(conditions)

        sql = f"""
            SELECT FIRST {limite}
                c.CODCFO,
                COALESCE(c.NOME, 'Cliente sem Nome') AS NOME,
                COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME) AS NOMEFANTASIA,
                c.CGCCFO,
                c.TELEFONE,
                c.CIDADE,
                c.CODETD AS UF,
                c.ATIVO
            FROM FCFO c
            {where_clause}
            ORDER BY {order_by}
        """
        return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "cadastrar_cliente_erp":
        start_time = time.time()
        tipo_pessoa = sanitize_fb_str(params.get("tipoPessoa", "F"), 1) or "F"
        nome = sanitize_fb_str(params.get("nome", ""), 60)
        nome_fantasia = sanitize_fb_str(params.get("nomeFantasia", "") or nome, 60)
        cpf_cnpj = sanitize_fb_str(params.get("cpfCnpj") or params.get("cpf_cnpj") or params.get("cpf") or params.get("cnpj") or "", 20)
        # RG não é necessário (campo no Firebird seria CI_NUMERO, omitido/NULL).
        # Inscrição Estadual (IE) é opcional para CNPJ (campo INSCRESTADUAL no Firebird).
        # Campo indicador na tabela FCFO: INDICADORIE ('C' = Contribuinte, 'N' = Não Contribuinte, 'I' = Contribuinte Isento)
        raw_ie = sanitize_fb_str(params.get("inscricaoEstadual") or params.get("rgIe") or "", 20)
        explicit_ind = sanitize_fb_str(params.get("indicadorIe") or "", 1)

        if tipo_pessoa == "J" and raw_ie and raw_ie != "ISENTO":
            inscricao_estadual = raw_ie[:20]
            indicador_ie = explicit_ind if explicit_ind in ["C", "N", "I"] else "C"
        else:
            # Se não for informado IE para CNPJ (ou for PF), deixa como ' ' mesmo
            inscricao_estadual = " "
            indicador_ie = explicit_ind if explicit_ind in ["C", "N", "I"] else "N"
            
        raw_email = str(params.get("email", "") or "").strip()
        email = sanitize_fb_str(raw_email, 120, to_upper=False).lower() if raw_email else None
        telefone = sanitize_fb_str(params.get("telefone", ""), 15)
        cep = sanitize_fb_str(params.get("cep", ""), 9)
        logradouro = sanitize_fb_str(params.get("logradouro", ""), 80)
        numero = sanitize_fb_str(params.get("numero", ""), 8)
        raw_comp = params.get("complemento")
        complemento = sanitize_fb_str(raw_comp, 80) if raw_comp else None
        bairro = sanitize_fb_str(params.get("bairro", ""), 40)
        cidade = sanitize_fb_str(params.get("cidade", ""), 32)
        uf = sanitize_fb_str(params.get("uf", ""), 2)
        cod_empresa = int(params.get("codEmpresa", 1))
        cod_filial = int(params.get("codFilial", 1))

        if not nome:
            return {"success": False, "error": "Nome/Razão Social é obrigatório."}
        if not cpf_cnpj:
            return {"success": False, "error": "CPF/CNPJ é obrigatório."}

        raw_doc = re.sub(r'\D', '', cpf_cnpj)
        # Formata documento com máscara padrão se vier limpo
        if len(raw_doc) == 11:
            doc_formatado = f"{raw_doc[:3]}.{raw_doc[3:6]}.{raw_doc[6:9]}-{raw_doc[9:]}"
        elif len(raw_doc) == 14:
            doc_formatado = f"{raw_doc[:2]}.{raw_doc[2:5]}.{raw_doc[5:8]}/{raw_doc[8:12]}-{raw_doc[12:]}"
        else:
            doc_formatado = cpf_cnpj

        try:
            with connect(DSN, user=USER, password=PASSWORD, charset=CHARSET) as con:
                cur = con.cursor()
                
                # 1. Checagem anti-duplicidade em CGCCFO (Opção 1)
                check_sql = """
                    SELECT FIRST 1 CODCFO, NOME, CGCCFO, TELEFONE, EMAIL
                    FROM FCFO
                    WHERE CGCCFO = ? OR CGCCFO = ?
                """
                cur.execute(check_sql, (cpf_cnpj, doc_formatado))
                existing = cur.fetchone()
                if not existing and raw_doc:
                    cur.execute("""
                        SELECT FIRST 1 CODCFO, NOME, CGCCFO, TELEFONE, EMAIL
                        FROM FCFO
                        WHERE REPLACE(REPLACE(REPLACE(CGCCFO, '.', ''), '-', ''), '/', '') = ?
                    """, (raw_doc,))
                    existing = cur.fetchone()

                if existing:
                    cod_exist = existing[0].strip() if existing[0] else ""
                    nome_exist = existing[1].strip() if existing[1] else ""
                    msg = f"Este CPF/CNPJ já possui cadastro ativo no ERP (Código: {cod_exist} - {nome_exist})."
                    return {
                        "success": False,
                        "code": "DOCUMENT_ALREADY_EXISTS",
                        "error": msg,
                        "message": msg,
                        "existingClient": {
                            "codcfo": cod_exist,
                            "nome": nome_exist,
                            "documento": existing[2].strip() if existing[2] else ""
                        }
                    }

                # 2. Geração de próximo CODCFO sequencial sincronizado com GAUTOINC (ERP TGA)
                cur.execute(
                    "SELECT VALOR FROM GAUTOINC WHERE CODEMPRESA = ? AND TABELA = 'FCFO' AND CAMPO = 'C'",
                    (cod_empresa,)
                )
                row_auto = cur.fetchone()
                val_auto = int(row_auto[0]) if row_auto and row_auto[0] is not None else 0

                cur.execute(
                    "SELECT FIRST 1 CODCFO FROM FCFO WHERE CODEMPRESA = ? AND CODCFO STARTING WITH 'C' ORDER BY CODCFO DESC",
                    (cod_empresa,)
                )
                row_fcfo = cur.fetchone()
                last_code = row_fcfo[0].strip() if row_fcfo and row_fcfo[0] else 'C00000'
                last_num = int(re.sub(r'\D', '', last_code)) if re.sub(r'\D', '', last_code) else 0

                next_num = max(val_auto + 1, last_num + 1)
                new_cod = f"C{next_num:05d}"

                # 3. Resolução de IDCIDADE (Código IBGE) se não informado
                id_cidade = params.get("idCidade")
                if id_cidade:
                    try:
                        id_cidade = int(id_cidade)
                    except:
                        id_cidade = None
                if not id_cidade and cidade and uf:
                    try:
                        cur.execute("SELECT FIRST 1 IDCIDADE FROM FCFO WHERE UPPER(CIDADE) = UPPER(?) AND CODETD = ? AND IDCIDADE IS NOT NULL", (cidade, uf))
                        row_cid = cur.fetchone()
                        if row_cid and row_cid[0]:
                            id_cidade = int(row_cid[0])
                    except:
                        pass

                # 4. Inserção na tabela FCFO conforme padrão oficial
                insert_sql = """
                    INSERT INTO FCFO (
                        CODEMPRESA,
                        CODFILIAL,
                        CODCFO,
                        NOMEFANTASIA,
                        NOME,
                        CGCCFO,
                        PESSOAFISJUR,
                        TIPO,
                        CODTIPOCFO,
                        ATIVO,
                        DATACRIACAO,
                        DATAHORAATUALIZACAO,
                        USUARIOINCLUSAO,
                        RUA,
                        NUMERO,
                        COMPLEMENTO,
                        BAIRRO,
                        CIDADE,
                        CODETD,
                        CEP,
                        IDCIDADE,
                        TELEFONE,
                        EMAIL,
                        INSCRESTADUAL,
                        INDICADORIE,
                        CODPAIS,
                        CODETDPGTO,
                        CODETDENTREGA,
                        SOVENDAAVISTA,
                        TIPODIAVENCIMENTO,
                        NAOENVIARCARTACOBR,
                        NAOCONSIDERADESCLAN,
                        DIADOFATURAMENTO
                    ) VALUES (
                        ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?, ?, ?, ?
                    )
                """

                insert_params = (
                    cod_empresa,
                    cod_filial,
                    new_cod,
                    nome_fantasia[:60],
                    nome[:60],
                    doc_formatado[:20],
                    tipo_pessoa[:1],
                    'A',
                    '01',
                    'T',
                    date.today(),
                    datetime.now(),
                    'MARCELIA',
                    logradouro[:80],
                    numero[:8],
                    complemento[:80] if complemento else None,
                    bairro[:40],
                    cidade[:32],
                    uf[:2],
                    cep[:9],
                    id_cidade,
                    telefone[:15],
                    email[:120] if email else None,
                    inscricao_estadual,
                    indicador_ie,
                    '1058',
                    uf[:2],
                    uf[:2],
                    'F',
                    'N',
                    'F',
                    'F',
                    0
                )

                cur.execute(insert_sql, insert_params)

                # 5. Atualização atômica do sequenciador GAUTOINC (evita colisão de chave primária no ERP)
                try:
                    cur.execute(
                        "UPDATE GAUTOINC SET VALOR = ? WHERE CODEMPRESA = ? AND TABELA = 'FCFO' AND CAMPO = 'C'",
                        (next_num, cod_empresa)
                    )
                except Exception as auto_err:
                    print(f"[WARN] Falha ao atualizar GAUTOINC: {auto_err}", file=sys.stderr)

                # 6. Gravação de log de auditoria em GAUDITORIA (Conformidade oficial do ERP TGA)
                try:
                    audit_sql = """
                        INSERT INTO GAUDITORIA (
                            USUARIO, COMPUTADOR, DATAHORA, OPERACAO, TABELA, 
                            TEXTO, CAMPOSALTERADOS, USUARIOWINDOWS, CAMPOCHAVE, CODEMPRESA
                        ) VALUES (
                            ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
                        )
                    """
                    cur.execute(audit_sql, (
                        'MARCELIA',
                        'APP_INTEGRADOR',
                        datetime.now(),
                        'INCLUSAO',
                        'FCFO',
                        f'EMPRESA={cod_empresa},CODIGO={new_cod},NOMEFANTASIA={nome_fantasia[:60]}',
                        None,
                        'App',
                        -1,
                        cod_empresa
                    ))
                except Exception as audit_err:
                    print(f"[WARN] Falha ao registrar GAUDITORIA: {audit_err}", file=sys.stderr)

                con.commit()

                return {
                    "success": True,
                    "codcfo": new_cod,
                    "nome": nome,
                    "documento": doc_formatado,
                    "executionTimeMs": int((time.time() - start_time) * 1000),
                    "message": f"Cliente {new_cod} cadastrado com sucesso no ERP com usuária MARCELIA."
                }

        except Exception as e:
            return {
                "success": False,
                "error": f"Erro ao cadastrar cliente no Firebird: {str(e)}",
                "executionTimeMs": int((time.time() - start_time) * 1000)
            }

    elif tool_name == "consultar_historico_cliente":
        start_time = time.time()
        codcfo = str(params.get("codcfo", "") or "").strip()
        busca = str(params.get("busca", "") or "").strip()
        limite = int(params.get("limite", 8))
        if limite > 20:
            limite = 20
        elif limite < 1:
            limite = 8
        codigos_tmv = resolve_codigos_tmv(params)
        vendedor_id = params.get("vendedorId")
        cod_filiais = resolve_cod_filiais(params)
        filial_clause_f, filial_params_f = build_filial_clause("f", cod_filiais)
        filial_clause_v, filial_params_v = build_filial_clause("v", cod_filiais)

        if not codcfo and not busca:
            return {
                "success": False,
                "error": "Informe o código (codcfo) ou o nome/CPF/CNPJ (busca) do cliente.",
                "executionTimeMs": 0
            }

        # 1. Localiza o cliente na tabela FCFO
        if codcfo:
            cli_res = execute_query(
                """
                SELECT FIRST 1
                    c.CODCFO,
                    COALESCE(c.NOME, 'Cliente sem Nome') AS NOME,
                    COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME) AS NOMEFANTASIA,
                    c.CGCCFO,
                    c.TELEFONE,
                    c.CIDADE,
                    c.CODETD AS UF,
                    c.ATIVO
                FROM FCFO c
                WHERE c.CODCFO = ?
                """,
                [codcfo]
            )
        else:
            digits = re.sub(r'\D', '', busca)
            or_clauses = [
                "c.NOME CONTAINING ?",
                "c.NOMEFANTASIA CONTAINING ?"
            ]
            cli_params = [busca, busca]
            if len(busca) <= 15:
                or_clauses.insert(0, "c.CODCFO STARTING WITH ?")
                cli_params.insert(0, busca)
            if len(digits) >= 3:
                or_clauses.append("REPLACE(REPLACE(REPLACE(c.CGCCFO, '.', ''), '-', ''), '/', '') STARTING WITH ?")
                cli_params.append(digits)
                if len(busca) <= 20:
                    or_clauses.append("c.CGCCFO STARTING WITH ?")
                    cli_params.append(busca)
            escaped_busca = busca.replace("'", "''")
            order_case_sql = (
                f"""CASE
                        WHEN c.CODCFO = '{escaped_busca}' THEN 1
                        WHEN UPPER(c.NOMEFANTASIA) STARTING WITH UPPER('{escaped_busca}') THEN 2
                        WHEN UPPER(c.NOME) STARTING WITH UPPER('{escaped_busca}') THEN 3
                        ELSE 4
                    END"""
                if len(busca) <= 15
                else f"""CASE
                        WHEN UPPER(c.NOMEFANTASIA) STARTING WITH UPPER('{escaped_busca}') THEN 1
                        WHEN UPPER(c.NOME) STARTING WITH UPPER('{escaped_busca}') THEN 2
                        ELSE 3
                    END"""
            )
            cli_sql = f"""
                SELECT FIRST 8
                    c.CODCFO,
                    COALESCE(c.NOME, 'Cliente sem Nome') AS NOME,
                    COALESCE(NULLIF(TRIM(c.NOMEFANTASIA), ''), c.NOME) AS NOMEFANTASIA,
                    c.CGCCFO,
                    c.TELEFONE,
                    c.CIDADE,
                    c.CODETD AS UF,
                    c.ATIVO
                FROM FCFO c
                WHERE (c.TIPO IN ('C', 'A') OR c.CODCFO STARTING WITH 'C')
                  AND ({' OR '.join(or_clauses)})
                ORDER BY
                    {order_case_sql}, c.NOME ASC
            """
            cli_res = execute_query(cli_sql, cli_params)

        if not cli_res.get("success"):
            return cli_res

        cli_rows = cli_res.get("data") or []
        if len(cli_rows) == 0:
            return {
                "success": True,
                "data": [],
                "executionTimeMs": int((time.time() - start_time) * 1000)
            }

        incluir_financeiro = params.get("incluirFinanceiro", True)
        digits_busca = re.sub(r'\D', '', busca)
        is_exact_match = bool(codcfo) or any(
            str(r.get("CODCFO") or "").strip().upper() == busca.upper()
            or (len(digits_busca) >= 11 and re.sub(r'\D', '', str(r.get("CGCCFO") or "")) == digits_busca)
            for r in cli_rows
        )

        homonimos_info = []
        cliente = cli_rows[0]
        if len(cli_rows) > 1 and not is_exact_match:
            candidate_codes = [str(r.get("CODCFO") or "").strip() for r in cli_rows if r.get("CODCFO")]
            fin_by_cfo = {}
            if incluir_financeiro and candidate_codes:
                placeholders = ", ".join(["?"] * len(candidate_codes))
                batch_fin_res = execute_query(
                    f"""
                    SELECT
                        TRIM(f.CODCFO) AS CODCFO,
                        COUNT(f.IDLAN) AS TITULOS_ABERTOS,
                        COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS VALOR_EM_ABERTO,
                        COUNT(CASE WHEN f.DATAVENCIMENTO < CURRENT_DATE THEN 1 ELSE NULL END) AS TITULOS_VENCIDOS,
                        COALESCE(SUM(CASE WHEN f.DATAVENCIMENTO < CURRENT_DATE THEN COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL) ELSE 0 END), 0) AS VALOR_VENCIDO
                    FROM FLAN f
                    LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
                    WHERE TRIM(f.CODCFO) IN ({placeholders})
                      AND f.PAGREC = 'R'
                      AND f.STATUSLAN = 'A'
                      AND (f.INATIVO = 'F' OR f.INATIVO IS NULL)
                      AND COALESCE(f.DESCONTADO, 'F') = 'F'
                      AND (f.NUMEROCHEQUE IS NULL OR TRIM(f.NUMEROCHEQUE) = '')
                      AND COALESCE(TRIM(td.CLASSIFICACAO), '') NOT IN ('P', 'V', 'A', 'D')
                      AND (f.CODTDO IS NULL OR UPPER(TRIM(f.CODTDO)) NOT IN ('PRE', 'PRV'))
                      {filial_clause_f}
                    GROUP BY 1
                    """,
                    candidate_codes + filial_params_f
                )
                if batch_fin_res.get("success"):
                    for frow in batch_fin_res.get("data") or []:
                        fin_by_cfo[str(frow.get("CODCFO") or "").strip()] = frow

            best_val = -1.0
            for r in cli_rows:
                cc = str(r.get("CODCFO") or "").strip()
                finfo = fin_by_cfo.get(cc, {})
                val_ab = float(finfo.get("VALOR_EM_ABERTO") or 0)
                item_info = {
                    "CODCFO": cc,
                    "NOME": str(r.get("NOMEFANTASIA") or r.get("NOME") or "").strip(),
                    "CIDADE": str(r.get("CIDADE") or "").strip() or None,
                    "UF": str(r.get("UF") or "").strip() or None,
                }
                if incluir_financeiro:
                    item_info["TITULOS_ABERTOS"] = int(finfo.get("TITULOS_ABERTOS") or 0)
                    item_info["VALOR_EM_ABERTO"] = val_ab
                    item_info["VALOR_VENCIDO"] = float(finfo.get("VALOR_VENCIDO") or 0)
                    if val_ab > 0 and val_ab > best_val:
                        best_val = val_ab
                        cliente = r
                homonimos_info.append(item_info)

        target_codcfo = str(cliente.get("CODCFO") or "").strip()

        # 2. Resumo de compras e últimas vendas do cliente em TMOV
        where_tmv = f"AND v.CODTMV IN ({', '.join(['?'] * len(codigos_tmv))})"
        venda_params = [target_codcfo] + list(codigos_tmv)
        if vendedor_id:
            where_tmv += " AND v.CODVEN1 = ?"
            venda_params.append(str(vendedor_id))
        if filial_clause_v:
            where_tmv += f" {filial_clause_v}"
            venda_params.extend(filial_params_v)

        resumo_res = execute_query(
            f"""
            SELECT
                COUNT(v.IDMOV) AS TOTAL_COMPRAS,
                COALESCE(SUM(v.VALORLIQUIDO), 0) AS VALOR_TOTAL,
                COALESCE(AVG(v.VALORLIQUIDO), 0) AS TICKET_MEDIO,
                MAX(v.DATAEMISSAO) AS ULTIMA_COMPRA,
                MIN(v.DATAEMISSAO) AS PRIMEIRA_COMPRA
            FROM TMOV v
            WHERE v.CODCFO = ?
              AND (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
            """,
            venda_params
        )

        ultimas_res = execute_query(
            f"""
            SELECT FIRST {limite}
                v.IDMOV,
                v.NUMEROMOV,
                v.DATAEMISSAO,
                v.VALORLIQUIDO,
                v.CODVEN1 AS VENDEDOR,
                v.CODFILIAL
            FROM TMOV v
            WHERE v.CODCFO = ?
              AND (v.STATUS IS NULL OR v.STATUS <> 'C')
              AND v.DATACANCELAMENTOMOV IS NULL
              {where_tmv}
            ORDER BY v.DATAEMISSAO DESC, v.IDMOV DESC
            """,
            venda_params
        )

        # 3. Títulos em aberto e vencidos em FLAN (filtros oficiais TGA via FTIPODOC.CLASSIFICACAO)
        fin_res = execute_query(
            f"""
            SELECT
                COUNT(f.IDLAN) AS TITULOS_ABERTOS,
                COALESCE(SUM(COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL)), 0) AS VALOR_EM_ABERTO,
                COUNT(CASE WHEN f.DATAVENCIMENTO < CURRENT_DATE THEN 1 ELSE NULL END) AS TITULOS_VENCIDOS,
                COALESCE(SUM(CASE WHEN f.DATAVENCIMENTO < CURRENT_DATE THEN COALESCE(f.VALORORIGINAL - COALESCE(f.VALORBAIXADO, 0), f.VALORORIGINAL) ELSE 0 END), 0) AS VALOR_VENCIDO
            FROM FLAN f
            LEFT JOIN FTIPODOC td ON td.CODTIPODOC = f.CODTDO AND td.CODEMPRESA = f.CODEMPRESA
            WHERE f.CODCFO = ?
              AND f.PAGREC = 'R'
              AND f.STATUSLAN = 'A'
              AND (f.INATIVO = 'F' OR f.INATIVO IS NULL)
              AND COALESCE(f.DESCONTADO, 'F') = 'F'
              AND (f.NUMEROCHEQUE IS NULL OR TRIM(f.NUMEROCHEQUE) = '')
              AND COALESCE(TRIM(td.CLASSIFICACAO), '') NOT IN ('P', 'V', 'A', 'D')
              AND (f.CODTDO IS NULL OR UPPER(TRIM(f.CODTDO)) NOT IN ('PRE', 'PRV'))
              {filial_clause_f}
            """,
            [target_codcfo] + filial_params_f
        )

        resumo = (resumo_res.get("data") or [{}])[0] if resumo_res.get("success") else {}
        fin = (fin_res.get("data") or [{}])[0] if fin_res.get("success") else {}
        ultimas = ultimas_res.get("data") or [] if ultimas_res.get("success") else []

        payload = {
            "CODCFO": target_codcfo,
            "NOME": str(cliente.get("NOME") or "").strip(),
            "NOMEFANTASIA": str(cliente.get("NOMEFANTASIA") or cliente.get("NOME") or "").strip(),
            "CGCCFO": str(cliente.get("CGCCFO") or "").strip(),
            "TELEFONE": str(cliente.get("TELEFONE") or "").strip() or None,
            "CIDADE": str(cliente.get("CIDADE") or "").strip() or None,
            "UF": str(cliente.get("UF") or "").strip() or None,
            "ATIVO": str(cliente.get("ATIVO") or "T").strip(),
            "TOTAL_COMPRAS": int(resumo.get("TOTAL_COMPRAS") or 0),
            "VALOR_TOTAL": float(resumo.get("VALOR_TOTAL") or 0),
            "TICKET_MEDIO": float(resumo.get("TICKET_MEDIO") or 0),
            "ULTIMA_COMPRA": resumo.get("ULTIMA_COMPRA"),
            "PRIMEIRA_COMPRA": resumo.get("PRIMEIRA_COMPRA"),
            "ULTIMAS_COMPRAS": ultimas,
        }
        if incluir_financeiro:
            payload["TITULOS_ABERTOS"] = int(fin.get("TITULOS_ABERTOS") or 0)
            payload["VALOR_EM_ABERTO"] = float(fin.get("VALOR_EM_ABERTO") or 0)
            payload["TITULOS_VENCIDOS"] = int(fin.get("TITULOS_VENCIDOS") or 0)
            payload["VALOR_VENCIDO"] = float(fin.get("VALOR_VENCIDO") or 0)
        if len(homonimos_info) > 1:
            payload["TOTAL_CLIENTES_CORRESPONDENTES"] = len(homonimos_info)
            payload["CLIENTES_HOMONIMOS"] = homonimos_info

        return {
            "success": True,
            "data": [payload],
            "executionTimeMs": int((time.time() - start_time) * 1000)
        }

    elif tool_name == "consultar_posicao_estoque":
        modo = str(params.get("modo", "resumo") or "resumo").strip().lower()
        tabela_saldo = str(params.get("tabelaSaldo", "saldo1") or "saldo1").strip().lower()
        raw_tabela_preco = str(params.get("tabelaPreco", "PRECO1") or "PRECO1").strip().upper()
        col_preco = raw_tabela_preco if raw_tabela_preco in ("PRECO1", "PRECO2", "PRECO3", "PRECO4", "PRECO5") else "PRECO1"
        busca = str(params.get("busca", "") or "").strip()
        limite = int(params.get("limite", 15))
        if limite > 50:
            limite = 50
        elif limite < 1:
            limite = 15

        cod_filiais = resolve_cod_filiais(params)
        filial_saldo_cond = ""
        if cod_filiais:
            if len(cod_filiais) == 1:
                filial_saldo_cond = f" AND s.CODFILIAL = {int(cod_filiais[0])}"
            else:
                filial_saldo_cond = f" AND s.CODFILIAL IN ({', '.join(str(int(c)) for c in cod_filiais)})"

        col_saldo = "SALDOFISICO2" if tabela_saldo == "saldo2" else "SALDOFISICO1"
        saldo_expr = f"COALESCE((SELECT SUM(s.{col_saldo}) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_cond}), 0)"

        conditions = [
            "(p.INATIVO IS NULL OR p.INATIVO <> 'T')",
            "p.CODPRDPRINCIPAL IS NULL",
            "(p.TIPO IS NULL OR p.TIPO = 'P')",
        ]
        sql_params = []

        if busca:
            or_clauses = [
                "p.CODPRD STARTING WITH ?",
                "UPPER(p.NOMEFANTASIA) LIKE UPPER(?)",
                "p.DESCRICAO CONTAINING ?"
            ]
            sql_params.extend([busca, f"%{busca}%", busca])
            conditions.append(f"({' OR '.join(or_clauses)})")

        if modo == "resumo":
            where_clause = "WHERE " + " AND ".join(conditions)
            sql = f"""
                SELECT
                    COUNT(p.CODPRD) AS TOTAL_PRODUTOS_ATIVOS,
                    SUM(CASE WHEN {saldo_expr} > 0 THEN 1 ELSE 0 END) AS PRODUTOS_COM_ESTOQUE,
                    SUM(CASE WHEN {saldo_expr} = 0 THEN 1 ELSE 0 END) AS PRODUTOS_ZERADOS,
                    SUM(CASE WHEN {saldo_expr} < 0 THEN 1 ELSE 0 END) AS PRODUTOS_NEGATIVOS,
                    COALESCE(SUM(CASE WHEN {saldo_expr} > 0 THEN {saldo_expr} * COALESCE(p.{col_preco}, 0) ELSE 0 END), 0) AS VALOR_ESTOQUE_VENDA
                FROM TPRODUTO p
                {where_clause}
            """
            return execute_query(sql, sql_params if sql_params else None)

        order_by = "2 ASC"
        if modo == "negativo":
            conditions.append(f"{saldo_expr} < 0")
            order_by = f"{saldo_expr} ASC"
        elif modo == "zerado":
            conditions.append(f"{saldo_expr} <= 0")
            order_by = f"{saldo_expr} ASC, 2 ASC"
        elif modo == "critico":
            conditions.append(f"{saldo_expr} > 0 AND {saldo_expr} <= 5")
            order_by = f"{saldo_expr} ASC"
        elif modo == "valorizacao":
            conditions.append(f"{saldo_expr} > 0")
            order_by = f"({saldo_expr} * COALESCE(p.{col_preco}, 0)) DESC"
        elif modo == "maior_saldo":
            conditions.append(f"{saldo_expr} > 0")
            order_by = f"{saldo_expr} DESC"

        where_clause = "WHERE " + " AND ".join(conditions)
        sql = f"""
            SELECT FIRST {limite}
                p.CODPRD AS CODIGO,
                COALESCE(NULLIF(TRIM(p.NOMEFANTASIA), ''), CAST(SUBSTRING(p.DESCRICAO FROM 1 FOR 120) AS VARCHAR(120)), 'Produto ' || p.CODPRD) AS NOME,
                COALESCE(p.UNIDADE, 'UN') AS UNIDADE,
                COALESCE(p.PRECO1, 0) AS PRECO1,
                COALESCE(p.PRECO2, 0) AS PRECO2,
                COALESCE((SELECT SUM(s.SALDOFISICO1) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_cond}), 0) AS SALDO_FISICO,
                COALESCE((SELECT SUM(s.SALDOFISICO2) FROM TPRODSALDO s WHERE s.CODPRD = p.CODPRD{filial_saldo_cond}), 0) AS SALDO_FISCAL,
                p.CODBARRAS AS CODIGO_BARRAS,
                CASE WHEN {saldo_expr} > 0 THEN {saldo_expr} * COALESCE(p.{col_preco}, 0) ELSE 0 END AS VALOR_ESTOQUE
            FROM TPRODUTO p
            {where_clause}
            ORDER BY {order_by}
        """
        return execute_query(sql, sql_params if sql_params else None)

    elif tool_name == "executar_consulta_leitura_segura":
        raw_sql = params.get("sql", "").strip()
        allowed_tables = params.get("allowedTables")
        allow_cost_columns = params.get("allowCostColumns", True)
        raw_timeout = params.get("timeoutSeconds")
        try:
            timeout_seconds = min(max(int(raw_timeout), 3), 20) if raw_timeout is not None else 12
        except Exception:
            timeout_seconds = 12

        is_valid, err_msg = validate_safe_read_sql(raw_sql, allowed_tables, allow_cost_columns)
        if not is_valid:
            return {"success": False, "error": err_msg}

        return execute_query(raw_sql.rstrip(";").strip(), timeout_seconds=timeout_seconds)

    else:
        return {"success": False, "error": f"Ferramenta desconhecida: {tool_name}"}


if __name__ == "__main__":
    if len(sys.argv) > 1:
        payload_str = sys.argv[1]
    else:
        # Lê os bytes brutos do stdin e decodifica explicitamente em UTF-8
        if hasattr(sys.stdin, 'buffer'):
            try:
                payload_str = sys.stdin.buffer.read().decode('utf-8', errors='replace')
            except Exception:
                payload_str = sys.stdin.read()
        else:
            payload_str = sys.stdin.read()
        
    try:
        req = json.loads(payload_str)
        action = req.get("toolName")
        params = req.get("params", {}) or {}
        if req.get("timeoutMs") and "timeoutSeconds" not in params:
            try:
                params["timeoutSeconds"] = max(3, min(20, int((int(req["timeoutMs"]) - 1500) / 1000)))
            except Exception:
                pass
        result = handle_tool(action, params)
        print(json.dumps(result, cls=CustomEncoder, ensure_ascii=False))
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}, ensure_ascii=False))
