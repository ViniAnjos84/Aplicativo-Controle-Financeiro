# Controle Financeiro — Estruturas de Dados

## 1. Apresentação

O Controle Financeiro é uma aplicação web para gerenciamento de finanças pessoais, desenvolvida com HTML, CSS e JavaScript, com persistência de dados e autenticação pelo Supabase.

O sistema permite cadastrar, editar, excluir e consultar movimentações financeiras, acompanhar entradas e saídas, utilizar filtros e visualizar indicadores, gráficos, informações de crédito e investimentos.

Esta branch acadêmica tem como objetivo demonstrar a aplicação prática de três conteúdos estudados em Estruturas de Dados: **vetor, lista encadeada e Merge Sort**. As implementações participam diretamente do funcionamento do histórico de movimentações.

## 2. Vetor de movimentações

**Arquivo:** [js/estruturas/VetorMovimentacoes.js](js/estruturas/VetorMovimentacoes.js)

O vetor é a primeira estrutura a receber os registros consultados no banco de dados. A classe utiliza um array JavaScript como armazenamento interno, com controle explícito da quantidade de elementos.

### Atributos

| Atributo | Finalidade |
| --- | --- |
| `elementos` | Armazena as movimentações. |
| `quantidade` | Controla o número de elementos e a próxima posição de inserção. |

### Principais métodos

| Método | Finalidade | Complexidade |
| --- | --- | --- |
| `adicionar()` | Insere na próxima posição e incrementa a quantidade. | O(1) amortizado |
| `tamanho()` | Retorna a quantidade. | O(1) |
| `buscarPorId()` | Busca uma movimentação pelo identificador. | O(n) |
| `atualizar()` | Atualiza um elemento em memória, preservando seu ID. | O(n) |
| `remover()` | Remove um elemento e desloca os seguintes. | O(n) |
| `limpar()` | Reinicializa o armazenamento e a quantidade. | O(1)* |
| `exibir(limite)` | Mostra os primeiros registros no console (10 por padrão). | O(k) |
| `paraArray()` | Cria um array com as referências dos elementos para os recursos existentes do painel. | O(n) |

\* Sem contabilizar a coleta de lixo. Em `exibir`, k é o número de elementos exibidos.

### Fluxo de funcionamento

```mermaid
flowchart TD
    A["app.js: solicita as movimentações"] --> B["dados.js: cria um vetor vazio"]
    B --> C["Supabase: consulta e retorna os registros"]
    C --> D["adicionar(): insere e incrementa quantidade"]
    D --> E["exibir(): mostra os 10 primeiros registros"]
    E --> F["return registros: retorna o vetor preenchido"]
    F --> G["paraArray(): alimenta indicadores e gráficos"]
    F --> H["carregarVetor(): alimenta a lista encadeada"]
```

Ao abrir o painel ou após uma inclusão, edição ou exclusão bem-sucedida no banco, o aplicativo consulta novamente os registros da tabela acadêmica e reconstrói o vetor. Os métodos de atualização e remoção em memória estão disponíveis na classe, mas não substituem as operações persistentes no banco no fluxo atual.

## 3. Lista encadeada

**Arquivo:** [js/estruturas/ListaEncadeada.js](js/estruturas/ListaEncadeada.js)

A lista simplesmente encadeada recebe as movimentações do vetor e fornece os registros exibidos no histórico do resumo financeiro.

Cada nó, representado pela classe `No`, armazena uma referência à movimentação e uma referência ao próximo nó (`proximo`). O último nó aponta para `null`.

```text
inicio
  |
  v
[ID 105] --> [ID 104] --> [ID 103] --> null
                               ^
                               |
                              fim
```

A classe `ListaEncadeada` mantém os atributos `inicio`, `fim` e `quantidade`. A referência ao último nó permite inserir novos nós sem percorrer toda a lista.

### Principais métodos

| Método | Finalidade | Complexidade |
| --- | --- | --- |
| `adicionar()` | Cria um nó, conecta-o ao final e incrementa a quantidade. | O(1) |
| `carregarVetor()` | Limpa a lista e constrói os nós a partir do vetor. | O(n) |
| `limpar()` | Reinicializa as referências e a quantidade. | O(1)* |
| `filtrar()` | Percorre os nós e cria uma nova lista com os registros selecionados. | O(n) |
| `percorrer()` | Executa uma função para cada movimentação. | O(n)** |
| `exibir(limite)` | Mostra a sequência dos IDs no console. | O(k) |
| `ordenar()` | Define a comparação, executa o Merge Sort e atualiza início e fim. | O(n log n) |

\* Sem contabilizar a coleta de lixo. ** Considerando uma operação de custo constante por nó.

### Lista completa e lista filtrada

- `listaMovimentacoes`: contém todas as movimentações recebidas do vetor.
- `historico`: contém somente as movimentações que atendem aos filtros selecionados na interface.

A lista filtrada possui nós próprios, mas referencia os mesmos objetos de movimentação. Isso permite reorganizar seus nós sem modificar a ordem do vetor ou da lista completa.

### Fluxo de funcionamento

```mermaid
flowchart TD
    A["app.js: recebe o vetor preenchido"] --> B["carregarVetor()"]
    B --> C["limpar(): reinicializa a lista"]
    C --> D["adicionar(): cria e conecta os nós"]
    D --> E["listaMovimentacoes: lista completa"]
    E --> F["exibir(): mostra os 10 primeiros IDs"]
    F --> G["atualizar(): identifica os filtros"]
    G --> H["filtrar(): cria uma nova lista"]
    H --> I["historico: lista filtrada"]
    I --> J["ordenar(): aplica Merge Sort"]
    J --> K["percorrer(): constrói as linhas HTML"]
    K --> L["innerHTML: exibe o histórico"]
```

Ao alterar somente um filtro, o fluxo recomeça em `atualizar()`, sem consultar novamente o banco ou reconstruir a lista completa.

## 4. Merge Sort

**Arquivo:** [js/algoritmos/MergeSort.js](js/algoritmos/MergeSort.js)

O Merge Sort é um algoritmo de ordenação baseado na estratégia de **dividir e conquistar**. A implementação foi adaptada para operar diretamente sobre os nós da lista encadeada, sem converter a lista em array, criar vetores auxiliares ou utilizar a ordenação nativa do JavaScript.

O algoritmo calcula o tamanho da metade esquerda por meio da quantidade de nós:

```javascript
const meio = Math.floor(quantidade / 2);
```

A metade direita possui `quantidade - meio` nós. Para efetuar a divisão, o algoritmo percorre as referências `proximo` até o último nó da esquerda e rompe a ligação com a direita.

### Métodos do algoritmo

| Método | Responsabilidade |
| --- | --- |
| `ordenar(inicio, quantidade, comparar)` | Controla a recursividade, calcula o meio e solicita a divisão e a intercalação. |
| `dividir(inicio, meio)` | Percorre a lista até o ponto de divisão e retorna o início da metade direita. |
| `intercalar(esquerda, direita, comparar)` | Compara os primeiros nós das metades ordenadas e reconecta os nós na ordem correta. |

A condição de parada ocorre quando a quantidade é menor ou igual a um. Na intercalação, em caso de empate, o nó da esquerda é escolhido primeiro, preservando a ordem relativa dos elementos equivalentes.

### Exemplo de ordenação crescente

```text
              80 -> 20 -> 50 -> 10
                    /        \
               80 -> 20    50 -> 10
                /    \      /    \
              80     20    50     10
                \    /      \    /
               20 -> 80    10 -> 50
                    \        /
              10 -> 20 -> 50 -> 80
```

### Integração com o histórico

O botão **Ordenar** permite selecionar o campo e a direção:

| Campo | Crescente | Decrescente |
| --- | --- | --- |
| Valor | Menor para maior | Maior para menor |
| Data | Mais antiga primeiro | Mais recente primeiro |
| Descrição | A–Z | Z–A |

A classe `ListaEncadeada` define a função de comparação e chama o algoritmo:

```javascript
this.inicio = MergeSort.ordenar(
    this.inicio,
    this.quantidade,
    comparar
);
```

Depois, atualiza a referência `fim`, mantendo a quantidade de nós. O método `percorrer()` utiliza a nova sequência para construir o HTML do histórico.

```mermaid
flowchart TD
    A["Botão Ordenar: seleciona campo e direção"] --> B["app.js: armazena as preferências"]
    B --> C["atualizar(): filtra as movimentações"]
    C --> D["historico.ordenar(): define comparar"]
    D --> E["MergeSort.ordenar(): recebe início e quantidade"]
    E --> F{"Quantidade <= 1?"}
    F -->|Sim| G["Retorna o início"]
    F -->|Não| H["Calcula o meio e divide a lista"]
    H --> I["Ordena as duas metades recursivamente"]
    I --> J["intercalar(): reconecta os nós"]
    J --> K["Retorna o início ordenado"]
    G --> L["Atualiza início e fim da lista"]
    K --> L
    L --> M["percorrer(): constrói o HTML"]
    M --> N["Histórico ordenado"]
```

A ordenação padrão é por data decrescente. A escolha do usuário permanece ativa durante a execução da página, inclusive após mudanças nos filtros e operações de cadastro, edição ou exclusão.

### Complexidade

| Característica | Complexidade |
| --- | --- |
| Divisão de uma lista | O(n) |
| Intercalação de duas metades | O(n) |
| Melhor, médio e pior caso da ordenação | O(n log n) |
| Memória auxiliar (pilha recursiva) | O(log n) |

Considera-se o custo de comparação constante. O algoritmo reaproveita os nós existentes e não altera a quantidade de movimentações.

## 5. Integração das três estruturas

```mermaid
flowchart TD
    A["Supabase: movimentacoes_academicas"] --> B["VetorMovimentacoes"]
    B --> C["paraArray()"]
    C --> D["Indicadores, gráficos e demais recursos"]
    B --> E["ListaEncadeada completa"]
    E --> F["filtrar()"]
    F --> G["historico"]
    G --> H["Merge Sort"]
    H --> I["Lista filtrada e ordenada"]
    I --> J["percorrer()"]
    J --> K["Histórico na interface"]
```

O vetor recebe os dados, a lista encadeada organiza e seleciona os registros do histórico, e o Merge Sort determina a ordem de exibição. As três implementações possuem responsabilidades distintas e trabalham de forma integrada.

## 6. Execução e demonstração

1. Utilize a branch `faculdade-estruturas-dados`.
2. Configure o projeto em `js/config.js` com a URL e a chave publicável do ambiente autorizado, caso necessário. Nunca utilize chaves secretas ou `service_role` no navegador.
3. Execute o site com a extensão Live Server do VS Code ou com um servidor HTTP local (`python -m http.server 8000`).
4. Autentique-se com uma conta autorizada, incluindo MFA quando exigido.
5. Abra o console do navegador (F12) após carregar o painel.

### Comandos de demonstração

```javascript
// Primeiros 10 registros do vetor
vetorMovimentacoes.exibir();

// Primeiros 10 nós da lista completa
listaMovimentacoes.exibir();

// Primeiros 10 nós do histórico filtrado e ordenado
historico.exibir();

// Exibe todos os nós do histórico
historico.exibir(historico.quantidade);

// Testa o Merge Sort diretamente em memória
historico.ordenar('valor', 'asc');
historico.exibir();
```

O limite de 10 elementos refere-se somente à exibição no console, não à capacidade das estruturas. A chamada direta de `historico.ordenar()` não atualiza o HTML nem a preferência da interface; para ordenar também a tabela, utilize o botão **Ordenar**.

## 7. Validação

Na implementação revisada do Merge Sort, foram executados 606 casos automatizados em memória, abrangendo listas de 0 a 100 nós, os três critérios de ordenação e ambas as direções. Os casos verificaram a ordem esperada, a estabilidade em empates, a preservação dos nós, a quantidade e a referência final.

A validação da interface no navegador é uma etapa complementar: testar os filtros, as seis opções de ordenação e a atualização após cadastrar, editar ou excluir movimentações.

## 8. Organização dos arquivos

```text
js/
├── estruturas/
│   ├── VetorMovimentacoes.js
│   └── ListaEncadeada.js
├── algoritmos/
│   └── MergeSort.js
├── dados.js
└── app.js
index.html
README.md
```

A estrutura acima destaca apenas os arquivos diretamente relacionados ao trabalho acadêmico. Os demais módulos do aplicativo continuam responsáveis pelas funcionalidades complementares.
