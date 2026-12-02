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

    ordenar(campo = 'data', direcao = 'desc') {
        if (!['valor', 'data', 'descricao'].includes(campo) ||
            !['asc', 'desc'].includes(direcao)) {
            throw new Error('Ordenação inválida.');
        }

        // Define a comparação conforme o campo e a direção escolhidos.
        const comparar = (a, b) => {
            let resultado;

            if (campo === 'valor') {
                resultado = Number(a.valor) - Number(b.valor);
            } else {
                resultado = String(a[campo] ?? '').localeCompare(
                    String(b[campo] ?? ''), 'pt-BR'
                );
            }

            return direcao === 'asc' ? resultado : -resultado;
        };

        // Envia o primeiro nó e a quantidade ao algoritmo e recebe o novo início.
        this.inicio = MergeSort.ordenar(this.inicio, this.quantidade, comparar);

        // Atualiza o último nó após a ordenação. A quantidade não muda.
        this.fim = this.inicio;

        while (this.fim !== null && this.fim.proximo !== null) {
            this.fim = this.fim.proximo;
        }
    }

    percorrer(funcao) {
        let atual = this.inicio;

        while (atual !== null) {
            funcao(atual.movimentacao);
            atual = atual.proximo;
        }
    }

    exibir(limite = 10) {
        let atual = this.inicio;
        let quantidadeExibida = 0;
        let representacao = 'INÍCIO';

        while (atual !== null && quantidadeExibida < limite) {
            representacao += ' → [' + atual.movimentacao.id + ']';
            atual = atual.proximo;
            quantidadeExibida++;
        }

        representacao += atual === null ? ' → null' : ' → ...';

        console.log('LISTA ENCADEADA DE MOVIMENTAÇÕES');
        console.log('Total de nós:', this.quantidade);
        console.log('Exibindo:', quantidadeExibida);
        console.log(representacao);
    }
}
