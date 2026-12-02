class MergeSort {
    static ordenar(inicio, quantidade, comparar) {
        // Caso base: uma lista vazia ou com um único nó já está ordenada.
        if (quantidade <= 1) {
            return inicio;
        }

        // Calcula quantos nós ficarão na metade esquerda.
        const meio = Math.floor(quantidade / 2);

        // Separa a lista em duas metades, mantendo a referência de cada uma.
        const direita = this.dividir(inicio, meio);

        // Ordena recursivamente cada metade até chegar ao caso base.
        const esquerdaOrdenada = this.ordenar(inicio, meio, comparar);
        const direitaOrdenada = this.ordenar(direita, quantidade - meio, comparar);

        // Une as duas metades ordenadas e retorna o primeiro nó.
        return this.intercalar(esquerdaOrdenada, direitaOrdenada, comparar);
    }

    static dividir(inicio, meio) {
        let atual = inicio;

        // Percorre até o último nó da metade esquerda.
        // Começa em 1 porque atual já aponta para o primeiro nó.
        for (let i = 1; i < meio; i++) {
            atual = atual.proximo;
        }

        // Guarda o início da direita antes de romper a ligação.
        const direita = atual.proximo;
        atual.proximo = null;

        return direita;
    }

    static intercalar(esquerda, direita, comparar) {
        // Referências para o primeiro e o último nó da sequência resultante.
        let inicio = null;
        let fim = null;

        // Compara os primeiros nós enquanto ambas as metades possuem elementos.
        while (esquerda !== null && direita !== null) {
            let escolhido;

            // Seleciona o nó que deve vir primeiro e avança na metade correspondente.
            // Em caso de empate, escolhe a esquerda para preservar a ordem original.
            if (comparar(esquerda.movimentacao, direita.movimentacao) <= 0) {
                escolhido = esquerda;
                esquerda = esquerda.proximo;
            } else {
                escolhido = direita;
                direita = direita.proximo;
            }

            // Conecta o nó escolhido ao resultado, sem criar novos nós.
            if (inicio === null) {
                inicio = escolhido;
            } else {
                fim.proximo = escolhido;
            }
            fim = escolhido;
        }

        // Quando uma metade termina, a outra já está ordenada.
        // Basta conectar os nós restantes ao final do resultado.
        const restante = esquerda || direita;
        if (fim === null) return restante;

        fim.proximo = restante;
        return inicio;
    }
}
