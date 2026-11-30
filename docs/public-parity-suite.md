# Suíte pública de paridade PVsyst

Versão do contrato: `PVBR Public Parity 1.0`.

Esta suíte é a porta P0 para comparações reproduzíveis entre PVBR e PVsyst. Ela não cria um selo de equivalência global. Um resultado elegível sustenta somente o `caseId`, a `revision`, o CSV, a entrada PVBR, o clima e as versões de motor congelados no manifesto.

## Exportação no PVsyst

Exporte valores horários em CSV e inclua, sempre que o caso permitir, os seis estágios:

| Estágio | Variável PVsyst |
| --- | --- |
| Irradiância horizontal | `GlobHor` |
| Irradiância no plano | `GlobInc` |
| Irradiância efetiva | `GlobEff` |
| Energia CC do arranjo | `EArray` |
| Energia AC do inversor | `EOutInv` |
| Energia injetada na rede | `E_Grid` |

O PVsyst documenta a [criação do CSV horário](https://www.pvsyst.com/help/project-design/simulation/create-a-csv-file-of-hourly-daily-values.html), as [variáveis de rede](https://www.pvsyst.com/help-pvsyst7/simulation_variables_grid.htm), as [variáveis meteorológicas e de irradiância](https://www.pvsyst.com/help-pvsyst7/simulation_variables_meteo.htm) e informa que variáveis instantâneas representam o [meio do intervalo](https://www.pvsyst.com/help-pvsyst7/simulation_variables_geometry.htm). Registre no manifesto a convenção realmente usada no arquivo.

## Fluxo auditável

1. Congele a configuração do projeto e a série climática.
2. Execute PVsyst e exporte o CSV horário sem editar as linhas.
3. Importe o CSV no Laboratório de validação do PVBR.
4. Gere ou preencha um manifesto a partir de `examples/public-parity-case.json`, copiando os checksums, o fingerprint de entrada e as versões exatas.
5. Importe o manifesto e execute **Executar caso público P0**. A execução sempre recalcula o ano completo.
6. Publique CSV, manifesto, resultado e procedimento de revisão sob URLs permanentes.
7. Somente depois de revisão independente, licença pública da referência e nova execução aprovada, altere `review.status` para `independently-reviewed`.

## Portas que não podem ser relaxadas no manifesto

- checksum exato do CSV;
- convenção temporal e grandeza de energia;
- cobertura mínima de 99% do ano canônico;
- fingerprint exato da entrada PVBR;
- checksum exato do clima;
- versão exata do motor PVBR;
- presença de todos os estágios exigidos;
- limites fixos por estágio para bias anual, bias e nRMSE na validação final de 30%, e R²;
- evidência pública e redistribuição permitida para revisão independente.

Os limites vivem no código em `PUBLIC_PVSYST_STAGE_GATES`. O manifesto referencia apenas o perfil fixo `pvsyst-hourly-stage-gates-v1`; tolerâncias escolhidas pelo autor do caso são rejeitadas.

## Interpretação

- `blocked`: integridade, cobertura, versão ou estágio obrigatório não conferiu;
- `failed`: o caso íntegro ultrapassou ao menos uma porta numérica;
- `passed` + `candidate`: numericamente aprovado, mas sem autorização de alegação;
- `passed` + `independently-reviewed`: alegação elegível somente para aquele caso e revisão.

A própria documentação de [validações do PVsyst](https://www.pvsyst.com/help/validations/index.html) enfatiza processo claramente definido e comparações horárias. Ela reporta ordem de grandeza de 1–2% para MBE anual em algumas validações, mas também alerta que clima e parâmetros dominam a incerteza. Por isso a suíte PVBR usa essas referências para portas conservadoras e não como prova automática de identidade entre motores.
