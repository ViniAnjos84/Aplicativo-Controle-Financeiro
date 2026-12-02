class MergeSort {
    static ordenar(inicio, comparar) {
        if (inicio === null || inicio.proximo === null) {
            return inicio;
        }

        const direita = this.dividir(inicio);
        const esquerdaOrdenada = this.ordenar(inicio, comparar);
        const direitaOrdenada = this.ordenar(direita, comparar);

        return this.intercalar(esquerdaOrdenada, direitaOrdenada, comparar);
    }

    static dividir(inicio) {
        let lento = inicio;
        let rapido = inicio.proximo;

        while (rapido !== null && rapido.proximo !== null) {
            lento = lento.proximo;
            rapido = rapido.proximo.proximo;
        }

        const direita = lento.proximo;
        lento.proximo = null;
        return direita;
    }

    static intercalar(esquerda, direita, comparar) {
        let inicio = null;
        let fim = null;

        while (esquerda !== null && direita !== null) {
            let escolhido;

            if (comparar(esquerda.movimentacao, direita.movimentacao) <= 0) {
                escolhido = esquerda;
                esquerda = esquerda.proximo;
            } else {
                escolhido = direita;
                direita = direita.proximo;
            }

            if (inicio === null) {
                inicio = escolhido;
            } else {
                fim.proximo = escolhido;
            }
            fim = escolhido;
        }

        const restante = esquerda || direita;
        if (fim === null) return restante;

        fim.proximo = restante;
        return inicio;
    }
}
