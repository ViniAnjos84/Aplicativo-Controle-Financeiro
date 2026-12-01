class No {
    constructor(movimentacao) {
        this.movimentacao = movimentacao;
        this.proximo = null;
    }
}

class ListaEncadeada {
    constructor() {
        this.inicio = null;
        this.fim = null;
        this.quantidade = 0;
    }

    adicionar(movimentacao) {
        const novoNo = new No(movimentacao);

        if (this.inicio === null) {
            this.inicio = novoNo;
        } else {
            this.fim.proximo = novoNo;
        }

        this.fim = novoNo;
        this.quantidade++;
    }

    carregarVetor(vetor) {
        this.limpar();
        for (let i = 0; i < vetor.quantidade; i++) {
            this.adicionar(vetor.elementos[i]);
        }
    }
    limpar() {
        this.inicio = null;
        this.fim = null;
        this.quantidade = 0;
    }

    filtrar(condicao) {
        const resultado = new ListaEncadeada();
        let atual = this.inicio;

        while (atual !== null) {
            if (condicao(atual.movimentacao)) {
                resultado.adicionar(atual.movimentacao);
            }
            atual = atual.proximo;
        }

        return resultado;
    }

    percorrer(funcao) {
        let atual = this.inicio;

        while (atual !== null) {
            funcao(atual.movimentacao);
            atual = atual.proximo;
        }
    }

    exibir(limite = 10) {
        const registros = [];
        let atual = this.inicio;

        while (atual !== null && registros.length < limite) {
            registros.push(atual.movimentacao);
            atual = atual.proximo;
        }

        console.log('LISTA ENCADEADA DE MOVIMENTAÇÕES');
        console.log('Total de nós:', this.quantidade);
        console.table(registros);
    }
}
