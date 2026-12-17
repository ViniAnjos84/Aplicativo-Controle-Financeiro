"""Testes HTTP de isolamento entre duas contas, idempotência e concorrência.

Somente homologação. A conta A deve ter o histórico dos testes anteriores.
A conta B precisa estar no Gratuito, com MFA e sem movimentos/consumo.
B receberá dados fictícios. Se o teste parar, NÃO execute novamente sem avaliar o banco.
"""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
import datetime as dt
import re
import sys
import uuid
import homologacao_api as api


def configurar():
    config = api.CONFIG.read_text(encoding="utf-8")
    host = re.search(r"const\s+SUPABASE_URL\s*=\s*['\"]([^'\"]+)['\"]", config)
    pub = re.search(r"const\s+SUPABASE_PUBLISHABLE_KEY\s*=\s*['\"](sb_publishable_[^'\"]+)['\"]", config)
    if not host or host[1].rstrip("/") != api.HOMOLOG or not pub:
        raise RuntimeError("Destino diferente da homologação; nenhuma requisição realizada.")
    api.key = pub[1]


def autenticar(rotulo):
    print(f"\nConta {rotulo}")
    email = input("E-mail: ").strip()
    password = api.hidden_input("Senha definitiva: ")
    r = api.request("POST", "/auth/v1/token?grant_type=password", body={"email": email, "password": password})
    del password
    if not api.success(r) or not isinstance(r[1], dict) or not r[1].get("access_token"):
        raise RuntimeError(f"Login {rotulo} não concluído (HTTP {r[0]}).")
    token = r[1]["access_token"]
    user = api.request("GET", "/auth/v1/user", token)
    if not api.success(user) or not isinstance(user[1], dict):
        raise RuntimeError(f"Não consultou autenticadores de {rotulo}.")
    factors = [f for f in user[1].get("factors", []) if f.get("status") == "verified" and f.get("factor_type") == "totp"]
    if not factors:
        raise RuntimeError(f"Conta {rotulo} precisa concluir o primeiro acesso e MFA no aplicativo.")
    if len(factors) > 1:
        for i, f in enumerate(factors, 1):
            print(f"{i}: {f.get('friendly_name') or 'Autenticador'}")
        indice = int(input("Autenticador: ")) - 1
        if not 0 <= indice < len(factors):
            raise RuntimeError("Autenticador inválido.")
    else:
        indice = 0
    factor = factors[indice]["id"]
    otp = api.hidden_input(f"Código atual do autenticador da conta {rotulo}: ").strip()
    if not re.fullmatch(r"\d{6}", otp):
        raise RuntimeError("Código deve conter 6 dígitos.")
    challenge = api.request("POST", f"/auth/v1/factors/{factor}/challenge", token, {})
    if not api.success(challenge) or not challenge[1].get("id"):
        raise RuntimeError(f"Desafio MFA de {rotulo} não iniciado.")
    verify = api.request("POST", f"/auth/v1/factors/{factor}/verify", token, {"challenge_id": challenge[1]["id"], "code": otp})
    del otp
    if not api.success(verify) or not isinstance(verify[1], dict) or not verify[1].get("access_token"):
        raise RuntimeError(f"MFA {rotulo} não concluído (HTTP {verify[0]}).")
    token = verify[1]["access_token"]
    claims = api.claims(token)
    api.check(f"Conta {rotulo}: AAL2", claims.get("aal") == "aal2")
    return claims["sub"], token


def linhas(tabela, conta, dono=None, **params):
    return api.table(tabela, conta[1], {"select": "id", "user_id": "eq." + (dono or conta[0]), **params})


def lista(tabela, conta, **params):
    r = linhas(tabela, conta, **params)
    if not api.success(r) or not isinstance(r[1], list):
        raise RuntimeError(f"Consulta de controle falhou: {tabela} (HTTP {r[0]}).")
    return r[1]


def franquia(conta):
    r = api.rpc("consultar_franquias", conta[1], {})
    if not api.success(r) or not isinstance(r[1], dict) or r[1].get("acesso_operacional") is not True:
        raise RuntimeError("Conta sem acesso operacional ou regularização pendente.")
    return r[1]


def conferir_estado(conta, usados, registros, rotulo):
    f = franquia(conta)
    mov = lista("movimentacoes", conta)
    eventos = lista("historico_consumo", conta, recurso="eq.movimentacao", tipo_evento="eq.consumo")
    api.check(rotulo, f["movimentacoes"]["limite"] == 100 and f["movimentacoes"]["consumidas"] == usados
              and len(mov) == registros and len(eventos) == usados)


def movimento(conta, descricao, categoria=""):
    return {"user_id": conta[0], "tipo_movimentacao": "saida", "descricao": descricao,
            "valor": 0.01, "categoria": categoria, "forma_pagamento": "Pix",
            "data": dt.date.today().isoformat(), "identificador_operacao": str(uuid.uuid4())}


def inserir(conta, payload):
    return api.table("movimentacoes", conta[1], method="POST", body=payload)


def simultaneas(conta, payloads):
    barreira = Barrier(len(payloads))

    def tarefa(payload):
        barreira.wait(timeout=10)
        return inserir(conta, payload)

    with ThreadPoolExecutor(max_workers=len(payloads)) as executor:
        futuros = [executor.submit(tarefa, p) for p in payloads]
        return [f.result(timeout=45) for f in futuros]


def duplicado(r):
    return r[0] == 409 and api.code(r) == "23505"


def mostrar_respostas(rotulo, respostas):
    print(rotulo + ": " + " | ".join(f"HTTP {r[0]} {api.code(r)}".rstrip() for r in respostas))


def registro_por_operacao(conta, operacao):
    return lista("movimentacoes", conta, identificador_operacao="eq." + operacao, select="id,descricao,identificador_operacao")


def testar(a, b):
    if a[0] == b[0]:
        raise RuntimeError("São necessárias duas contas diferentes.")
    fa, fb = franquia(a), franquia(b)
    if fa["movimentacoes"]["limite"] != 100 or fa["movimentacoes"]["consumidas"] != 100:
        raise RuntimeError("A deve ser a conta Gratuito dos testes anteriores, com 100/100.")
    if fb["movimentacoes"]["limite"] != 100 or fb["movimentacoes"]["consumidas"] != 0 or lista("movimentacoes", b):
        raise RuntimeError("B deve ser uma conta Gratuito nova e sem movimentações.")
    registros_a = len(lista("movimentacoes", a))
    print("\nPré-requisitos satisfeitos. Apenas a conta B receberá dados fictícios.")
    if input("Digite TESTAR para iniciar: ").strip() != "TESTAR":
        raise RuntimeError("Cancelado antes de inserir os dados.")
    marca = "HOMOLOGACAO CONCORRENCIA " + uuid.uuid4().hex[:8]
    categoria = "Teste de concorrencia"

    print("\n1 — Idempotência sob concorrência (mesma operação)")
    primeiro = movimento(b, marca + " ID UNICO", categoria)
    rs = simultaneas(b, [primeiro, primeiro])
    mostrar_respostas("Mesmo identificador", rs)
    api.check("I01 Uma inserção aceita e uma duplicada rejeitada",
              sum(api.success(r) for r in rs) == 1 and sum(duplicado(r) for r in rs) == 1)
    regs = registro_por_operacao(b, primeiro["identificador_operacao"])
    api.check("I02 Existe somente o registro da operação única", len(regs) == 1)
    conferir_estado(b, 1, 1, "I03 Uma única movimentação e um único consumo")

    print("\n2 — Preparação da última vaga")
    lote = [movimento(b, f"{marca} VAGA {i:03}", categoria) for i in range(1, 99)]
    r = inserir(b, lote)
    api.check("P01 Lote de 98 registros inserido", api.success(r) and isinstance(r[1], list) and len(r[1]) == 98, r)
    conferir_estado(b, 99, 99, "P02 Conta B com exatamente 99/100")
    original_b = registro_por_operacao(b, primeiro["identificador_operacao"])[0]
    original_a = lista("movimentacoes", a, select="id,descricao", limit="1")[0]

    print("\n3 — Isolamento real entre contas")
    for conta, outra, nome in ((a, b, "A → B"), (b, a, "B → A")):
        for tab in ("assinaturas", "ciclos_assinatura", "historico_consumo", "movimentacoes", "categorias"):
            # Prova positiva de que a outra conta possui registros reais nessa tabela.
            api.check(f"{nome}: alvo real em {tab}", len(lista(tab, outra, limit="1")) == 1)
            r = linhas(tab, conta, dono=outra[0], limit="1")
            api.check(f"{nome}: não lê {tab} alheias", api.no_rows(r), r)
    for conta, outra, mov, nome in ((a, b, original_b, "A → B"), (b, a, original_a, "B → A")):
        r = api.table("movimentacoes", conta[1], {"id": "eq." + str(mov["id"]), "user_id": "eq." + outra[0]},
                      method="PATCH", body={"descricao": marca + " ALTERACAO INDEVIDA"})
        api.check(f"{nome}: não edita movimentação alheia", api.no_rows(r), r)
        propria = lista("movimentacoes", outra, id="eq." + str(mov["id"]), select="id,descricao")
        api.check(f"{nome}: descrição original preservada", len(propria) == 1 and propria[0]["descricao"] == mov["descricao"])
        r = inserir(conta, movimento(outra, marca + " INSERCAO INDEVIDA"))
        api.check(f"{nome}: não cria movimentação em nome de outro usuário", api.denied(r), r)
        alvo = api.one(linhas("assinaturas", outra, encerrada_em="is.null"), "assinatura alheia")
        r = api.table("assinaturas", conta[1], {"id": "eq." + alvo["id"], "user_id": "eq." + outra[0]},
                      method="PATCH", body={"limite_audios": 999})
        api.check(f"{nome}: não modifica assinatura alheia", api.no_rows(r), r)
    r = api.table("movimentacoes", a[1], {"id": "eq." + str(original_b["id"]), "user_id": "eq." + b[0]}, method="DELETE")
    api.check("A → B: não exclui movimentação alheia", api.no_rows(r), r)
    api.check("Registro B continua existente", len(registro_por_operacao(b, primeiro["identificador_operacao"])) == 1)
    conferir_estado(b, 99, 99, "Estado B intacto após ataques")

    print("\n4 — Idempotência mesmo depois da exclusão")
    r = api.table("movimentacoes", b[1], {"id": "eq." + str(original_b["id"]), "user_id": "eq." + b[0]}, method="DELETE")
    api.check("I04 Exclusão do registro fictício pela própria conta", api.success(r) and isinstance(r[1], list) and len(r[1]) == 1, r)
    conferir_estado(b, 99, 98, "I05 Exclusão não devolveu franquia")
    r = inserir(b, primeiro)
    api.check("I06 Reenvio do ID já excluído não recria nem cobra novamente", duplicado(r), r)
    conferir_estado(b, 99, 98, "I07 Última vaga preservada")

    print("\n5 — Concorrência pela última vaga (operações diferentes)")
    payloads = [movimento(b, marca + " ULTIMA VAGA " + str(i), categoria) for i in (1, 2)]
    rs = simultaneas(b, payloads)
    mostrar_respostas("Identificadores diferentes", rs)
    api.check("C01 Uma inserção aceita e outra bloqueada pelo limite",
              sum(api.success(r) for r in rs) == 1 and sum(api.blocked_limit(r, ["limite", "movimentações"]) for r in rs) == 1)
    vencedor = payloads[next(i for i, r in enumerate(rs) if api.success(r))]
    perdedor = payloads[next(i for i, r in enumerate(rs) if not api.success(r))]
    api.check("C02 Apenas a operação vencedora existe",
              len(registro_por_operacao(b, vencedor["identificador_operacao"])) == 1
              and not registro_por_operacao(b, perdedor["identificador_operacao"]))
    conferir_estado(b, 100, 99, "C03 Franquia final exata: 100/100; 99 registros, 100 consumos")
    r = inserir(b, vencedor)
    api.check("C04 Reenvio da operação vencedora é duplicado", duplicado(r), r)
    conferir_estado(b, 100, 99, "C05 Nenhum consumo adicional")
    api.check("Conta A continua com 100/100 e 15 áudios", franquia(a)["movimentacoes"]["consumidas"] == 100 and franquia(a)["audios"]["limite"] == 15 and len(lista("movimentacoes", a)) == registros_a)


def main():
    configurar()
    print("HOMOLOGAÇÃO — ISOLAMENTO, IDEMPOTÊNCIA E CONCORRÊNCIA\nNão exibe nem salva credenciais. Não executa em produção.")
    contas = []
    try:
        contas.append(autenticar("A (já utilizada nos testes)"))
        contas.append(autenticar("B (nova)"))
        testar(*contas)
        print(f"\nRESULTADO: {api.passed} verificações aprovadas.")
        print("Conta B: 100 movimentações consumidas, 99 registros fictícios mantidos no histórico.")
    finally:
        for conta in contas:
            try:
                api.request("POST", "/auth/v1/logout?scope=local", conta[1])
            except Exception:
                pass
        print("Envie somente os resultados, não credenciais.")


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, OSError, ValueError, KeyError, IndexError) as exc:
        print(f"\nTESTE INTERROMPIDO: {exc if isinstance(exc, RuntimeError) else type(exc).__name__}")
        print("Não repita o teste após inserir dados. Envie o resultado para avaliarmos o banco.")
        sys.exit(1)
