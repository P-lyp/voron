#!/usr/bin/env python3
"""
Introspecção automática SOMENTE-LEITURA do esquema Firebird 5.0 (TGA.FDB)
para curadoria do Dicionário Semântico do modo Análise Avançada do Voron AI.

Regras de segurança:
- Conexão exclusivamente em transação READ ONLY + SET STATEMENT TIMEOUT.
- Lê apenas metadados de catálogo (RDB$*) + verificação booleana de tabela populada
  (SELECT FIRST 1 1) + amostragem de valores distintos apenas para colunas curtas de
  status/flag (sem PII).
"""

import argparse
import json
import os
import re
import sys
from datetime import datetime
from firebird.driver import connect, tpb, Isolation, TraAccessMode

READ_ONLY_TPB = tpb(
    Isolation.READ_COMMITTED_READ_CONSISTENCY,
    lock_timeout=5,
    access_mode=TraAccessMode.READ,
)

# Reconfigura stdout/stderr para UTF-8 no Windows
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        try:
            _stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

CORE_TABLES = [
    "TMOV",
    "TMOVITENS",
    "TTIPOMOV",
    "TPRODUTO",
    "TPRODSALDO",
    "FCFO",
    "TVENDEDOR",
    "FLAN",
    "FTIPODOC",
    "FEXTRATO",
    "FCAIXA",
    "FFORMAPAG",
]

# Palavras-chave para identificar tabelas analíticas candidatas no ERP TGA
CANDIDATE_KEYWORDS = [
    "MOV",
    "PROD",
    "PRD",
    "GRUPO",
    "SUBGRUPO",
    "MARCA",
    "FABRIC",
    "SECAO",
    "DEPTO",
    "DEPART",
    "CATEG",
    "CLASSE",
    "LINHA",
    "CFO",
    "CLI",
    "FORN",
    "VEN",
    "LAN",
    "EXT",
    "CAIXA",
    "FORMA",
    "CONDPG",
    "CPG",
    "PAGTO",
    "ESTOQ",
    "SALDO",
    "LOCAL",
    "LOC",
    "CAMPANHA",
    "PROMO",
    "TABELA",
    "PRECO",
    "CUSTO",
    "COMPRA",
    "PEDIDO",
    "ORCAM",
    "DEVOL",
    "TROCA",
    "META",
    "COMISS",
    "FILIAL",
    "EMPRESA",
    "CIDADE",
    "REGIAO",
    "ROTA",
    "RAMO",
    "ATIV",
    "CCUSTO",
    "CENTRO",
    "NATUREZ",
    "PLANO",
    "CONTA",
    "FISCAL",
    "NFE",
    "NFCE",
    "CFOP",
    "NCM",
    "UNID",
]

# Colunas seguras (sem PII) para amostragem de valores distintos (flags / status / tipos)
SAFE_FLAG_COLUMN_PATTERNS = [
    r"^STATUS",
    r"^SITUAC",
    r"^TIPO",
    r"^PAGREC$",
    r"^INATIVO$",
    r"^ATIVO$",
    r"^CLASSIFIC",
    r"^COMPENSADO$",
    r"^ORIGEM",
    r"^NATUREZA$",
    r"^MODALIDADE",
    r"^GERA",
    r"^MOVIMENTA",
    r"^BAIXA",
    r"^CANCEL",
    r"^FATUR",
    r"^OPERACAO$",
    r"^SENTIDO$",
    r"^ENTRADASAIDA$",
    r"^ES$",
    r"^FISICO",
    r"^CONTROL",
    r"^VENDA",
    r"^PDV$",
    r"^CONSUMIDOR$",
    r"^TIPOPESSOA$",
    r"^PESSOAFISJUR$",
]

# Prefixos/nomes de tabelas que jamais devem ser amostrados ou expostos
BLOCKED_TABLE_PATTERNS = [
    r"USUARIO",
    r"SENHA",
    r"PERMIS",
    r"ACESSO",
    r"LOGIN",
    r"TOKEN",
    r"LOG_",
    r"AUDITOR",
    r"CERTIFIC",
    r"CHAVE",
]


def load_db_config():
    script_dir = os.path.dirname(os.path.abspath(__file__))
    base_dirs = [
        os.getcwd(),
        os.path.join(os.getcwd(), "agent"),
        script_dir,
        os.path.dirname(script_dir),
        os.path.dirname(os.path.dirname(script_dir)),
        os.path.dirname(os.path.dirname(os.path.dirname(script_dir))),
        r"C:\Voron-Agente",
    ]
    json_cfg = {}
    config_source = "default/env"
    for d in base_dirs:
        p = os.path.join(d, "voron.config.json")
        if os.path.exists(p):
            try:
                with open(p, "r", encoding="utf-8") as f:
                    json_cfg = json.load(f).get("database", {})
                    config_source = p
                    break
            except Exception:
                pass

    host = os.environ.get("FIREBIRD_HOST", json_cfg.get("host", "127.0.0.1"))
    port = os.environ.get("FIREBIRD_PORT", str(json_cfg.get("port", 3050)))
    raw_db = os.environ.get("FIREBIRD_DATABASE", json_cfg.get("path", r"D:\TGA\Dados\R3\TGA.FDB"))
    db_path = raw_db.replace("\\", "/")
    user = os.environ.get("FIREBIRD_USER", json_cfg.get("user", "SYSDBA"))
    password = os.environ.get("FIREBIRD_PASSWORD", json_cfg.get("password", "masterkey"))
    charset = os.environ.get("FIREBIRD_CHARSET", json_cfg.get("charset", "WIN1252"))

    dsn = f"{host}/{port}:{db_path}" if port else f"{host}:{db_path}"
    return {
        "dsn": dsn,
        "host": host,
        "port": port,
        "db_path": db_path,
        "user": user,
        "password": password,
        "charset": charset,
        "config_source": config_source,
    }


def format_firebird_type(field_type, sub_type, length, char_len, precision, scale):
    scale = scale or 0
    precision = precision or 0
    sub_type = sub_type or 0

    if field_type == 7:  # SMALLINT
        if scale < 0 or sub_type in (1, 2):
            return f"NUMERIC({precision or 4}, {abs(scale)})"
        return "SMALLINT"
    if field_type == 8:  # INTEGER
        if scale < 0 or sub_type in (1, 2):
            return f"NUMERIC({precision or 9}, {abs(scale)})"
        return "INTEGER"
    if field_type == 10:
        return "FLOAT"
    if field_type == 12:
        return "DATE"
    if field_type == 13:
        return "TIME"
    if field_type == 14:
        return f"CHAR({char_len or length})"
    if field_type == 16:  # BIGINT / INT64
        if scale < 0 or sub_type in (1, 2):
            return f"NUMERIC({precision or 18}, {abs(scale)})"
        return "BIGINT"
    if field_type == 23:
        return "BOOLEAN"
    if field_type == 24:
        return "DECFLOAT(16)"
    if field_type == 25:
        return "DECFLOAT(34)"
    if field_type == 26:
        if scale < 0 or sub_type in (1, 2):
            return f"NUMERIC({precision or 38}, {abs(scale)})"
        return "INT128"
    if field_type == 27:
        if scale < 0:
            return f"NUMERIC({precision or 15}, {abs(scale)})"
        return "DOUBLE PRECISION"
    if field_type == 28:
        return "TIME WITH TIME ZONE"
    if field_type == 29:
        return "TIMESTAMP WITH TIME ZONE"
    if field_type == 35:
        return "TIMESTAMP"
    if field_type == 37:
        return f"VARCHAR({char_len or length})"
    if field_type == 261:
        if sub_type == 1:
            return "BLOB SUB_TYPE TEXT"
        return f"BLOB SUB_TYPE {sub_type}"
    return f"TYPE_{field_type}"


def is_blocked_table(table_name):
    upper = table_name.upper()
    return any(re.search(pat, upper) for pat in BLOCKED_TABLE_PATTERNS)


def is_candidate_table(table_name):
    upper = table_name.upper()
    if upper in CORE_TABLES:
        return True
    if is_blocked_table(upper):
        return False
    return any(kw in upper for kw in CANDIDATE_KEYWORDS)


def is_safe_flag_column(col_name, sql_type, char_len):
    upper = col_name.upper()
    if not any(re.search(pat, upper) for pat in SAFE_FLAG_COLUMN_PATTERNS):
        return False
    if sql_type.startswith(("CHAR(", "VARCHAR(")):
        return (char_len or 999) <= 12
    if sql_type in ("SMALLINT", "INTEGER", "BOOLEAN"):
        return True
    return False


def safe_trim(val):
    if val is None:
        return None
    if isinstance(val, bytes):
        try:
            return val.decode("cp1252", errors="replace").strip()
        except Exception:
            return repr(val)
    return str(val).strip()


def run_introspection(selected_tables=None, sample_flags=True, check_populated=True, include_all_candidates=True):
    cfg = load_db_config()
    print(f"[Introspect] Conectando READ ONLY em {cfg['host']}:{cfg['port']} (fonte: {cfg['config_source']})")

    with connect(
        cfg["dsn"],
        user=cfg["user"],
        password=cfg["password"],
        charset=cfg["charset"],
    ) as con:
        con.main_transaction.default_tpb = READ_ONLY_TPB
        con.begin(READ_ONLY_TPB)
        cur = con.cursor()
        try:
            cur.execute("SET STATEMENT TIMEOUT 15 SECOND")
        except Exception:
            pass

        # 1. Versão do engine Firebird
        fb_version = "unknown"
        try:
            cur.execute("SELECT RDB$GET_CONTEXT('SYSTEM', 'ENGINE_VERSION') FROM RDB$DATABASE")
            row = cur.fetchone()
            if row and row[0]:
                fb_version = safe_trim(row[0])
        except Exception:
            pass

        # 2. Todas as tabelas de usuário (RDB$RELATIONS)
        cur.execute("""
            SELECT
                TRIM(RDB$RELATION_NAME) AS TABELA,
                RDB$DESCRIPTION AS DESCRICAO
            FROM RDB$RELATIONS
            WHERE RDB$SYSTEM_FLAG = 0
              AND RDB$VIEW_BLR IS NULL
            ORDER BY RDB$RELATION_NAME
        """)
        all_tables_raw = cur.fetchall()
        all_tables = []
        table_descriptions = {}
        for tname, desc in all_tables_raw:
            name = safe_trim(tname)
            if name:
                all_tables.append(name)
                if desc:
                    table_descriptions[name] = safe_trim(desc)

        # 2b. Views também podem ser úteis de saber que existem (apenas lista)
        cur.execute("""
            SELECT TRIM(RDB$RELATION_NAME) AS VIEW_NAME
            FROM RDB$RELATIONS
            WHERE RDB$SYSTEM_FLAG = 0
              AND RDB$VIEW_BLR IS NOT NULL
            ORDER BY RDB$RELATION_NAME
        """)
        all_views = [safe_trim(r[0]) for r in cur.fetchall() if r and r[0]]

        # Determina quais tabelas detalhar
        if selected_tables:
            target_tables = [t.strip().upper() for t in selected_tables if t.strip().upper() in all_tables]
        else:
            target_tables = []
            for t in all_tables:
                if t in CORE_TABLES or (include_all_candidates and is_candidate_table(t)):
                    target_tables.append(t)

        print(f"[Introspect] Firebird {fb_version} | Total tabelas: {len(all_tables)} | Views: {len(all_views)} | Alvos para inspeção: {len(target_tables)}")

        # 3. Chaves primárias (todas as tabelas alvo)
        cur.execute("""
            SELECT
                TRIM(rc.RDB$RELATION_NAME) AS TABELA,
                TRIM(iseg.RDB$FIELD_NAME) AS COLUNA,
                iseg.RDB$FIELD_POSITION AS POS
            FROM RDB$RELATION_CONSTRAINTS rc
            JOIN RDB$INDEX_SEGMENTS iseg ON iseg.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
            WHERE rc.RDB$CONSTRAINT_TYPE = 'PRIMARY KEY'
            ORDER BY rc.RDB$RELATION_NAME, iseg.RDB$FIELD_POSITION
        """)
        pk_map = {}
        for tname, col, _pos in cur.fetchall():
            t = safe_trim(tname)
            pk_map.setdefault(t, []).append(safe_trim(col))

        # 4. Chaves estrangeiras (de/para)
        cur.execute("""
            SELECT
                TRIM(rc.RDB$RELATION_NAME) AS TABELA_ORIGEM,
                TRIM(rc.RDB$CONSTRAINT_NAME) AS FK_NAME,
                TRIM(iseg.RDB$FIELD_NAME) AS COLUNA_ORIGEM,
                TRIM(rc2.RDB$RELATION_NAME) AS TABELA_DESTINO,
                TRIM(iseg2.RDB$FIELD_NAME) AS COLUNA_DESTINO,
                iseg.RDB$FIELD_POSITION AS POS
            FROM RDB$RELATION_CONSTRAINTS rc
            JOIN RDB$REF_CONSTRAINTS refc ON refc.RDB$CONSTRAINT_NAME = rc.RDB$CONSTRAINT_NAME
            JOIN RDB$RELATION_CONSTRAINTS rc2 ON rc2.RDB$CONSTRAINT_NAME = refc.RDB$CONST_NAME_UQ
            JOIN RDB$INDEX_SEGMENTS iseg ON iseg.RDB$INDEX_NAME = rc.RDB$INDEX_NAME
            JOIN RDB$INDEX_SEGMENTS iseg2
              ON iseg2.RDB$INDEX_NAME = rc2.RDB$INDEX_NAME
             AND iseg2.RDB$FIELD_POSITION = iseg.RDB$FIELD_POSITION
            WHERE rc.RDB$CONSTRAINT_TYPE = 'FOREIGN KEY'
            ORDER BY rc.RDB$RELATION_NAME, rc.RDB$CONSTRAINT_NAME, iseg.RDB$FIELD_POSITION
        """)
        fk_map = {}
        fk_incoming_map = {}
        for t_orig, fk_name, c_orig, t_dest, c_dest, _pos in cur.fetchall():
            t_orig = safe_trim(t_orig)
            t_dest = safe_trim(t_dest)
            fk_name = safe_trim(fk_name)
            c_orig = safe_trim(c_orig)
            c_dest = safe_trim(c_dest)

            fk_entry = fk_map.setdefault(t_orig, {}).setdefault(
                fk_name, {"targetTable": t_dest, "columns": [], "targetColumns": []}
            )
            fk_entry["columns"].append(c_orig)
            fk_entry["targetColumns"].append(c_dest)

            fk_incoming_map.setdefault(t_dest, []).append(
                {"fromTable": t_orig, "fromColumn": c_orig, "toColumn": c_dest, "fkName": fk_name}
            )

        # 5. Índices (ajuda a identificar colunas mais eficientes para filtros/joins)
        cur.execute("""
            SELECT
                TRIM(idx.RDB$RELATION_NAME) AS TABELA,
                TRIM(idx.RDB$INDEX_NAME) AS IDX_NAME,
                COALESCE(idx.RDB$UNIQUE_FLAG, 0) AS IS_UNIQUE,
                TRIM(iseg.RDB$FIELD_NAME) AS COLUNA,
                iseg.RDB$FIELD_POSITION AS POS
            FROM RDB$INDICES idx
            JOIN RDB$INDEX_SEGMENTS iseg ON iseg.RDB$INDEX_NAME = idx.RDB$INDEX_NAME
            WHERE COALESCE(idx.RDB$SYSTEM_FLAG, 0) = 0
              AND COALESCE(idx.RDB$INDEX_INACTIVE, 0) = 0
            ORDER BY idx.RDB$RELATION_NAME, idx.RDB$INDEX_NAME, iseg.RDB$FIELD_POSITION
        """)
        idx_map = {}
        for tname, iname, is_uniq, col, _pos in cur.fetchall():
            t = safe_trim(tname)
            iname = safe_trim(iname)
            entry = idx_map.setdefault(t, {}).setdefault(
                iname, {"unique": bool(is_uniq), "columns": []}
            )
            entry["columns"].append(safe_trim(col))

        # 6. Colunas e tipos reais de todas as tabelas alvo
        cur.execute("""
            SELECT
                TRIM(rf.RDB$RELATION_NAME) AS TABELA,
                TRIM(rf.RDB$FIELD_NAME) AS COLUNA,
                rf.RDB$FIELD_POSITION AS POS,
                COALESCE(rf.RDB$NULL_FLAG, 0) AS NOT_NULL,
                f.RDB$FIELD_TYPE,
                f.RDB$FIELD_SUB_TYPE,
                f.RDB$FIELD_LENGTH,
                f.RDB$CHARACTER_LENGTH,
                f.RDB$FIELD_PRECISION,
                f.RDB$FIELD_SCALE,
                rf.RDB$DESCRIPTION AS COL_DESC
            FROM RDB$RELATION_FIELDS rf
            JOIN RDB$FIELDS f ON f.RDB$FIELD_NAME = rf.RDB$FIELD_SOURCE
            JOIN RDB$RELATIONS r ON r.RDB$RELATION_NAME = rf.RDB$RELATION_NAME
            WHERE r.RDB$SYSTEM_FLAG = 0
              AND r.RDB$VIEW_BLR IS NULL
            ORDER BY rf.RDB$RELATION_NAME, rf.RDB$FIELD_POSITION
        """)
        cols_by_table = {}
        for row in cur.fetchall():
            tname = safe_trim(row[0])
            if tname not in target_tables:
                continue
            cname = safe_trim(row[1])
            sql_type = format_firebird_type(row[4], row[5], row[6], row[7], row[8], row[9])
            col_info = {
                "name": cname,
                "type": sql_type,
                "notNull": bool(row[3]),
                "charLen": row[7],
            }
            if row[10]:
                col_info["description"] = safe_trim(row[10])
            cols_by_table.setdefault(tname, []).append(col_info)

        # 7. Verifica se cada tabela alvo tem dados (SELECT FIRST 1 1) e amostra flags categóricas
        tables_detail = {}
        for tname in target_tables:
            has_rows = None
            approx_status = "unknown"
            if check_populated and not is_blocked_table(tname):
                try:
                    cur.execute(f'SELECT FIRST 1 1 FROM "{tname}"')
                    has_rows = cur.fetchone() is not None
                    approx_status = "populated" if has_rows else "empty"
                except Exception as e:
                    approx_status = f"error: {e}"

            cols = cols_by_table.get(tname, [])
            flag_samples = {}
            if sample_flags and has_rows and not is_blocked_table(tname):
                # Amostra flags apenas nas tabelas core ou se selecionado explicitamente,
                # para manter o tempo de execução muito baixo
                should_sample_table = (tname in CORE_TABLES) or bool(selected_tables)
                if should_sample_table:
                    for c in cols:
                        if is_safe_flag_column(c["name"], c["type"], c.get("charLen")):
                            try:
                                cur.execute(
                                    f'SELECT FIRST 20 DISTINCT "{c["name"]}" FROM "{tname}" '
                                    f'WHERE "{c["name"]}" IS NOT NULL ORDER BY 1'
                                )
                                vals = [safe_trim(r[0]) for r in cur.fetchall()]
                                if vals:
                                    flag_samples[c["name"]] = vals
                            except Exception:
                                pass

            # Limpa campo interno charLen antes de serializar
            clean_cols = []
            for c in cols:
                entry = {"name": c["name"], "type": c["type"], "notNull": c["notNull"]}
                if "description" in c:
                    entry["description"] = c["description"]
                clean_cols.append(entry)

            fks_out = []
            for fk_name, fk_data in fk_map.get(tname, {}).items():
                fks_out.append({
                    "name": fk_name,
                    "columns": fk_data["columns"],
                    "targetTable": fk_data["targetTable"],
                    "targetColumns": fk_data["targetColumns"],
                })

            tables_detail[tname] = {
                "isCore": tname in CORE_TABLES,
                "status": approx_status,
                "hasRows": has_rows,
                "description": table_descriptions.get(tname),
                "primaryKey": pk_map.get(tname, []),
                "foreignKeys": fks_out,
                "referencedBy": fk_incoming_map.get(tname, []),
                "indexes": list(idx_map.get(tname, {}).values()),
                "columnCount": len(clean_cols),
                "columns": clean_cols,
                "flagSamples": flag_samples,
            }

        # Também adiciona resumo rápido de todas as tabelas (população das não-alvo não é consultada)
        return {
            "generatedAt": datetime.now().isoformat(),
            "firebirdVersion": fb_version,
            "totalUserTables": len(all_tables),
            "totalViews": len(all_views),
            "allTables": all_tables,
            "allViews": all_views,
            "coreTables": CORE_TABLES,
            "inspectedTableCount": len(tables_detail),
            "tables": tables_detail,
        }


def build_markdown_summary(data):
    lines = []
    lines.append("# Rascunho de Introspecção do Esquema Firebird (`TGA.FDB`)")
    lines.append("")
    lines.append(f"- **Gerado em:** `{data['generatedAt']}`")
    lines.append(f"- **Versão do Firebird:** `{data['firebirdVersion']}`")
    lines.append(f"- **Total de tabelas de usuário:** `{data['totalUserTables']}` | **Views:** `{data['totalViews']}`")
    lines.append(f"- **Tabelas inspecionadas em detalhe:** `{data['inspectedTableCount']}`")
    lines.append("")

    # Tabelas populadas vs vazias
    populated_new = []
    empty_new = []
    for tname, info in data["tables"].items():
        if not info["isCore"]:
            if info["hasRows"]:
                populated_new.append((tname, info["columnCount"], info["primaryKey"], len(info["foreignKeys"])))
            else:
                empty_new.append(tname)

    lines.append(f"## 1. Tabelas Candidatas Populadas (Fora das 12 Core): {len(populated_new)}")
    lines.append("")
    lines.append("| Tabela | Colunas | PK | FKs | Descrição / Destaque |")
    lines.append("| :--- | :---: | :--- | :---: | :--- |")
    for tname, ccount, pk, fk_cnt in populated_new:
        desc = (data["tables"][tname].get("description") or "").replace("\n", " ")[:80]
        lines.append(f"| `{tname}` | {ccount} | `{', '.join(pk) or '-'}` | {fk_cnt} | {desc} |")
    lines.append("")
    lines.append(f"<details><summary>Tabelas candidatas vazias ({len(empty_new)})</summary>\n\n`{', '.join(empty_new)}`\n\n</details>")
    lines.append("")

    lines.append("## 2. Detalhamento das 12 Tabelas Core Homologadas")
    lines.append("")
    for tname in data["coreTables"]:
        info = data["tables"].get(tname)
        if not info:
            lines.append(f"### `{tname}` (NÃO ENCONTRADA)")
            continue
        lines.append(f"### `{tname}` ({info['columnCount']} colunas | status: `{info['status']}`)")
        lines.append(f"- **PK:** `{', '.join(info['primaryKey']) or 'Nenhuma'}`")
        if info["foreignKeys"]:
            fk_strs = [
                f"`{','.join(fk['columns'])}` → `{fk['targetTable']}({','.join(fk['targetColumns'])})`"
                for fk in info["foreignKeys"]
            ]
            lines.append(f"- **FKs:** {' ; '.join(fk_strs)}")
        if info["flagSamples"]:
            lines.append("- **Flags amostradas:**")
            for col, vals in info["flagSamples"].items():
                lines.append(f"  - `{col}`: `{vals}`")
        lines.append("- **Colunas:**")
        col_list = [f"`{c['name']}` ({c['type']})" for c in info["columns"]]
        lines.append("  " + ", ".join(col_list))
        lines.append("")

    return "\n".join(lines)


def main():
    parser = argparse.ArgumentParser(description="Introspecção READ ONLY do Firebird TGA.FDB")
    parser.add_argument("--tables", type=str, default="", help="Lista separada por vírgula de tabelas específicas")
    parser.add_argument("--out-json", type=str, default="", help="Caminho para salvar o JSON completo")
    parser.add_argument("--out-md", type=str, default="", help="Caminho para salvar resumo Markdown")
    parser.add_argument("--no-flags", action="store_true", help="Não amostrar valores distintos de flags")
    parser.add_argument("--no-populated", action="store_true", help="Não checar SELECT FIRST 1 1")
    args = parser.parse_args()

    selected = [t.strip() for t in args.tables.split(",") if t.strip()] if args.tables else None
    result = run_introspection(
        selected_tables=selected,
        sample_flags=not args.no_flags,
        check_populated=not args.no_populated,
    )

    if args.out_json:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_json)), exist_ok=True)
        with open(args.out_json, "w", encoding="utf-8") as f:
            json.dump(result, f, ensure_ascii=False, indent=2)
        print(f"[Introspect] JSON salvo em: {args.out_json}")

    if args.out_md:
        os.makedirs(os.path.dirname(os.path.abspath(args.out_md)), exist_ok=True)
        md = build_markdown_summary(result)
        with open(args.out_md, "w", encoding="utf-8") as f:
            f.write(md)
        print(f"[Introspect] Markdown salvo em: {args.out_md}")

    if not args.out_json and not args.out_md:
        print(build_markdown_summary(result))


if __name__ == "__main__":
    main()
