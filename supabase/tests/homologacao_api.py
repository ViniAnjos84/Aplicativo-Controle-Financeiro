"""Teste de segurança HTTP. Executar APENAS na branch homologacao-planos.

Usa a biblioteca padrão do Python. Não grava senhas, tokens ou códigos MFA.
As tentativas de escrita são fictícias e devem ser rejeitadas. Interrompe-se
ao primeiro resultado inesperado, deixando eventual evidência no ambiente de teste.
"""
import base64
import datetime as dt
import getpass
import json
import re
import sys
import uuid
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, build_opener, HTTPRedirectHandler

HOMOLOG = "https://fdsvncrgcineyolnjmwc.supabase.co"
CONFIG = Path(__file__).resolve().parents[2] / "js" / "config.js"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


opener = build_opener(NoRedirect())
passed = 0
key = ""


def request(method, path, token=None, body=None):
    headers = {"apikey": key, "Accept": "application/json",
               "Content-Type": "application/json", "Prefer": "return=representation"}
    if token:
        headers["Authorization"] = "Bearer " + token
    data = json.dumps(body).encode("utf-8") if body is not None else None
    req = Request(HOMOLOG + path, headers=headers, data=data, method=method)
    try:
        with opener.open(req, timeout=25) as response:
            status, raw = response.status, response.read()
    except HTTPError as error:
        status, raw = error.code, error.read()
    try:
        obj = json.loads(raw) if raw else None
    except (ValueError, UnicodeDecodeError):
        obj = None
    return status, obj


def code(result):
    return (result[1] or {}).get("code", "") if isinstance(result[1], dict) else ""


def msg(result):
    if not isinstance(result[1], dict):
        return ""
    return str(result[1].get("message", ""))


def success(result):
    return 200 <= result[0] < 300


def denied(result):
    return result[0] in (401, 403) or code(result) in ("42501", "PGRST202")


def no_rows(result):
    return denied(result) or (success(result) and result[1] == [])


def blocked_limit(result, words):
    return result[0] >= 400 and code(result) == "P0001" and all(
        w.casefold() in msg(result).casefold() for w in words
    )


def check(name, condition, result=None):
    global passed
    status = f" (HTTP {result[0]}{', ' + code(result) if code(result) else ''})" if result else ""
    if not condition:
        print(f"FALHOU | {name}{status}")
        raise RuntimeError("Interrompido para investigar. Envie somente o resultado dos testes.")
    passed += 1
    print(f"OK     | {name}{status}")


def rpc(name, token, args):
    return request("POST", "/rest/v1/rpc/" + name, token, args)


def table(name, token, params=None, method="GET", body=None):
    query = "?" + urlencode(params or {}, safe=".,*") if params else ""
    return request(method, "/rest/v1/" + name + query, token, body)


def claims(token):
    payload = token.split(".")[1]
    return json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))


def one(result, description):
    if not success(result) or not isinstance(result[1], list) or len(result[1]) != 1:
        raise RuntimeError(f"Pré-requisito não satisfeito: {description} (HTTP {result[0]}).")
    return result[1][0]


def hidden_input(label):
    # Evita fallback inseguro do getpass quando chamado fora de um terminal real.
    if not sys.stdin.isatty():
        raise RuntimeError("Execute no terminal integrado do VS Code, não na saída do Code Runner.")
    return getpass.getpass(label)


def main():
    global key
    config = CONFIG.read_text(encoding="utf-8")
    host = re.search(r"const\s+SUPABASE_URL\s*=\s*['\"]([^'\"]+)['\"]", config)
    pub = re.search(r"const\s+SUPABASE_PUBLISHABLE_KEY\s*=\s*['\"](sb_publishable_[^'\"]+)['\"]", config)
    if not host or host[1].rstrip("/") != HOMOLOG or not pub:
        raise RuntimeError("Configuração não corresponde à homologação. Nenhuma requisição foi realizada.")
    key = pub[1]
    print("TESTE DE SEGURANÇA — HOMOLOGAÇÃO\nNenhum token ou senha será exibido.")
    email = input("E-mail de homologação: ").strip()
    pw = hidden_input("Senha definitiva: ")
    login = request("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": pw})
    del pw
    if not success(login) or not isinstance(login[1], dict) or not login[1].get("access_token"):
        raise RuntimeError(f"Login não concluído (HTTP {login[0]}).")
    aal1 = login[1]["access_token"]
    uid = claims(aal1)["sub"]
    if claims(aal1).get("aal") != "aal1":
        raise RuntimeError("Esperava uma sessão AAL1 antes do MFA.")
    check("S01 Login inicial AAL1", True)
    own = {"user_id": "eq." + uid}
    for name in ("assinaturas", "ciclos_assinatura", "historico_consumo", "categorias", "movimentacoes"):
        res = table(name, None, {"select": "id", **own})
        check("S02 Anônimo sem acesso a " + name, no_rows(res), res)
        res = table(name, aal1, {"select": "id", **own})
        check("S03 AAL1 sem acesso a " + name, no_rows(res), res)
    res = rpc("sincronizar_assinatura", aal1, {})
    check("S04 AAL1 não sincroniza assinatura", denied(res), res)
    user = request("GET", "/auth/v1/user", aal1)
    if not success(user) or not isinstance(user[1], dict):
        raise RuntimeError(f"Não foi possível consultar autenticadores (HTTP {user[0]}).")
    factors = [f for f in user[1].get("factors", []) if f.get("factor_type") == "totp" and f.get("status") == "verified"]
    if not factors:
        raise RuntimeError("Nenhum TOTP verificado. Configure o autenticador pelo aplicativo.")
    if len(factors) > 1:
        for i, f in enumerate(factors, 1):
            print(f"{i}: {f.get('friendly_name') or 'Autenticador'}")
        idx = int(input("Selecione o autenticador: ")) - 1
        if not 0 <= idx < len(factors):
            raise RuntimeError("Autenticador inválido.")
        factor = factors[idx]
    else:
        factor = factors[0]
    otp = hidden_input("Código atual do autenticador (6 dígitos): ").strip()
    if not re.fullmatch(r"\d{6}", otp):
        raise RuntimeError("Código deve conter 6 dígitos.")
    challenge = request("POST", f"/auth/v1/factors/{factor['id']}/challenge", aal1, {})
    if not success(challenge) or not challenge[1].get("id"):
        raise RuntimeError(f"Desafio MFA não iniciado (HTTP {challenge[0]}).")
    verify = request("POST", f"/auth/v1/factors/{factor['id']}/verify", aal1,
                     {"challenge_id": challenge[1]["id"], "code": otp})
    del otp
    if not success(verify) or not isinstance(verify[1], dict) or not verify[1].get("access_token"):
        raise RuntimeError(f"MFA não concluído (HTTP {verify[0]}). Rode novamente com um código novo.")
    aal2 = verify[1]["access_token"]
    check("S05 Sessão AAL2 válida", claims(aal2).get("aal") == "aal2")
    a = one(table("assinaturas", aal2, {"select": "id,plano_id,status,limite_audios,limite_movimentacoes,limite_categorias", "encerrada_em": "is.null", **own}), "assinatura ativa")
    cycle = one(table("ciclos_assinatura", aal2, {"select": "id,audios_consumidos,movimentacoes_consumidas,limite_movimentacoes", "encerrado_em": "is.null", **own}), "ciclo atual")
    quota = rpc("consultar_franquias", aal2, {})
    check("S06 AAL2 permite consultar franquias", success(quota) and isinstance(quota[1], dict) and quota[1].get("acesso_operacional") is True, quota)
    if a["limite_movimentacoes"] != 100 or cycle["movimentacoes_consumidas"] != 100 or a["limite_categorias"] != 10 or quota[1]["categorias"]["ativas"] != 10:
        raise RuntimeError("Pré-requisito: plano Gratuito, 100 movimentações consumidas e 10 categorias ativas.")
    print("Estado inicial validado: 100/100 movimentações e 10/10 categorias.")
    # Cada tentativa abaixo deve falhar. Uma falha inesperada interrompe o teste.
    marker = "TESTE SEGURANCA " + uuid.uuid4().hex[:12]
    res = table("movimentacoes", aal2, method="POST", body={
        "user_id": uid, "tipo_movimentacao": "saida", "descricao": marker,
        "valor": 0.01, "categoria": "", "forma_pagamento": "Pix",
        "data": dt.date.today().isoformat()})
    check("S07 Limite de 100 também no REST", blocked_limit(res, ["limite", "movimentações"]), res)
    res = table("categorias", aal2, method="POST", body={"user_id": uid, "nome": marker})
    check("S08 Limite de categoria também no REST", blocked_limit(res, ["limite", "categoria"]), res)
    inactive = table("categorias", aal2, {"select": "id,ativo", "ativo": "eq.false", **own})
    if not success(inactive) or not inactive[1]:
        raise RuntimeError("Pré-requisito: pelo menos uma categoria inativa.")
    category_id = inactive[1][0]["id"]
    res = table("categorias", aal2, {"id": "eq." + category_id, **own}, method="PATCH", body={"ativo": True})
    check("S09 Não altera ativo diretamente", no_rows(res), res)
    res = rpc("reativar_cadastro", aal2, {"p_assinatura_id": a["id"], "p_recurso": "categorias", "p_cadastro_id": category_id})
    check("S10 Não reativa categoria sem vaga", blocked_limit(res, ["sem vaga", "categoria"]), res)
    res = table("assinaturas", aal2, {"id": "eq." + a["id"], **own}, method="PATCH", body={"limite_audios": 9999})
    check("S11 Não altera limites da própria assinatura", no_rows(res), res)
    res = table("ciclos_assinatura", aal2, {"id": "eq." + cycle["id"], **own}, method="PATCH", body={"movimentacoes_consumidas": 0})
    check("S12 Não zera consumo pelo REST", no_rows(res), res)
    res = table("planos", aal2, {"codigo": "eq.plus", "vigente": "eq.true"}, method="PATCH", body={"valor_centavos": 1})
    check("S13 Não altera catálogo de preços", no_rows(res), res)
    for name, args in (
        ("preparar_cobranca_assinatura", {"p_user": uid, "p_destino": "premium", "p_condicoes": None}),
        ("confirmar_pagamento_assinatura", {"p_solicitacao": str(uuid.uuid4()), "p_referencia": marker, "p_total_centavos": 1999}),
        ("reservar_audio", {"p_user_id": uid, "p_operacao": str(uuid.uuid4()), "p_duracao_ms": 1000}),
        ("finalizar_audio", {"p_user_id": uid, "p_operacao": str(uuid.uuid4()), "p_resultado": "interpretado"}),
        ("processar_vencimentos", {"p_limite": 1}),
    ):
        res = rpc(name, aal2, args)
        check("S14 RPC administrativa bloqueada: " + name, denied(res), res)
    # Altera exclusivamente o conteúdo do JWT local; conserva assinatura original inválida.
    chunks = aal2.split(".")
    fake = claims(aal2)
    fake["role"] = "service_role"
    chunks[1] = base64.urlsafe_b64encode(json.dumps(fake).encode()).decode().rstrip("=")
    res = table("assinaturas", ".".join(chunks), {"select": "id", **own})
    check("S15 JWT adulterado rejeitado", res[0] in (401, 403), res)
    q = rpc("consultar_franquias", aal2, {})
    check("S16 Estado protegido permaneceu intacto", success(q) and q[1]["movimentacoes"]["consumidas"] == 100 and q[1]["audios"]["limite"] == 15 and q[1]["categorias"]["ativas"] == 10, q)
    # Encerra somente a sessão criada por este script, nunca todas as sessões.
    logout = request("POST", "/auth/v1/logout?scope=local", aal2)
    check("S17 Logout da sessão de teste", success(logout), logout)
    res = table("assinaturas", aal2, {"select": "id", **own})
    check("S18 Token da sessão revogada sem acesso", no_rows(res), res)
    print(f"\nRESULTADO: {passed} verificações aprovadas.")
    print("Nenhum segredo foi registrado. Envie somente o resultado acima.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, URLError, ValueError, KeyError, IndexError) as exc:
        print(f"\nTESTE INTERROMPIDO: {exc if isinstance(exc, RuntimeError) else type(exc).__name__}")
        sys.exit(1)
