# Rodada10 Fantasy

Motor do fantasy próprio do Rodada10: regras de pontuação, escalação e valorização, mais a ingestão de estatísticas de um provedor externo.

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `motor/src/regras` | Regras do jogo, sem acesso a banco nem a rede |
| `motor/src/provedores` | Adaptadores de fonte de dados; o resto do motor não conhece o provedor |
| `motor/test` | Testes, incluindo a reprodução da temporada 2026 |
| `dados/historico-2026` | Pontuados, partidas e mercado de 2026 (fora do git) |
| `dados/precos` | Preço por rodada de 2024 a 2026 (fora do git) |
| `dados/calibracao` | Coeficientes de valorização e os scripts que os geraram |

## Rodar os testes

Exige Node 24 ou mais novo. Não há dependências a instalar.

```
npm test
```

Os testes de reprodução da temporada usam as pastas `dados/historico-2026` e `dados/precos` e são pulados quando elas não existem.

## Regras

A descrição das regras para o usuário está na página "Regras do jogo". O código em `motor/src/regras` é a referência de como elas são aplicadas.

## Dados históricos

Os arquivos em `dados/historico-2026` e `dados/precos` servem só para conferência e calibração interna. Não devem ser publicados nem entrar no repositório.
