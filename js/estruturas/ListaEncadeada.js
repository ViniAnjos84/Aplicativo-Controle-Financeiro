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
        for (let i = 0; i < vetor.quantidade; i++) {
            this.adicionar(vetor.elementos[i]);
        }
    }
}
