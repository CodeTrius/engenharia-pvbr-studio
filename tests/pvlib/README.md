# Regressão científica contra o pvlib

`pvlib-reference.json` é a referência independente usada por
[`tests/pvlib-regression.test.mjs`](../pvlib-regression.test.mjs). O arquivo
guarda **entradas e a resposta do pvlib**; nenhum resultado do PVBR entra nele.
Quem confronta os dois lados é o teste, que roda em Node puro — a suíte não
depende de Python.

## O que está sendo comparado

| Bloco | Isola | Referência | Resultado |
|---|---|---|---|
| `oneDiode` | o solver da curva I–V | `pvlib.pvsystem.singlediode`, Lambert-W | concordância exata |
| `transposition` | a equação de transposição | `get_sky_diffuse` e `get_ground_diffuse` | concordância exata |
| `solarPosition` | as equações NOAA | `pvlib.solarposition.spa_python` | envelope de ~0,4° |
| `cellTemperature` | o balanço térmico | `pvlib.temperature.faiman` | exato no núcleo |
| `singleAxis` | o tracker de eixo único | `pvlib.tracking.singleaxis` | exato (~1e-13°) |
| `infiniteSheds` | a bifacialidade 2D | `pvlib.bifacial.infinite_sheds` | frontal exata, traseira 0,03% |

Os dois últimos blocos existem porque o código **afirma conformidade** com essas
implementações. Uma afirmação dessas precisa de teste, não de comentário.

Dois blocos não buscam igualdade, e isso é deliberado:

- **posição solar**: as equações NOAA do PVBR não dependem do ano; o SPA depende.
  O desvio de zênite chega a ~0,4° perto dos equinócios, onde a declinação varia
  mais rápido, e cai a ~0,05° nos solstícios. O teste afirma esse envelope **e**
  a assinatura (equinócio pior que solstício). O azimute é mal-condicionado com
  o sol a pino, então é conferido apenas com zênite acima de 20°, onde fica
  abaixo de 1°;
- **temperatura de célula**: o PVBR estende Faiman com o fator de absorção e a
  subtração da energia elétrica extraída, como o PVsyst. Zerando as duas
  extensões, o núcleo reproduz `Ta + G/U` exatamente. Com elas, a célula fica
  até ~10 °C mais fria que o Faiman puro — diferença grande o bastante para
  mudar o rendimento, e por isso fixada em teste;
- **infinite-sheds**: a irradiância frontal é exata e a traseira concorda em
  0,03%, resíduo da quadratura sobre o solo, cujas malhas não coincidem ponto a
  ponto. A *fração sombreada* frontal diverge em um único regime — com o sol
  atrás do plano, o PVBR relata face totalmente sombreada e o pvlib relata
  zero. Como a irradiância frontal continua exata ali, a divergência não
  propaga para energia; o teste fixa que ela ocorre **exatamente** no conjunto
  de casos com o sol atrás, para que não se espalhe para outro regime sem aviso.

Duas escolhas deliberadas mantêm a comparação honesta:

- os cinco parâmetros de um diodo (`IL`, `I0`, `nNsVth`, `Rs`, `Rsh`) passados ao
  pvlib são os que o PVBR calcula. O que está sob teste é a busca do MPP e da
  tensão de circuito aberto, não o modelo de parâmetros;
- a irradiância extraterrestre e a massa de ar passadas ao pvlib também são as
  do PVBR, para que uma diferença de órbita ou de modelo de massa de ar não
  contamine a comparação da transposição.

O teste inclui uma **guarda de obsolescência**: se o modelo de parâmetros mudar,
ele falha pedindo a regeneração do fixture, em vez de comparar contra uma
referência que deixou de corresponder às entradas.

## Regenerar

Requer Python com `pvlib`. Use um ambiente isolado para não instalar nada no
Python do sistema:

```bash
python -m venv .venv && .venv/Scripts/pip install pvlib && .venv/Scripts/python tests/pvlib/build-fixture.py
```

No POSIX troque `.venv/Scripts` por `.venv/bin`. O script executa
`dump-cases.mjs` no motor do PVBR, pergunta a resposta ao pvlib e reescreve o
fixture registrando a versão do pvlib usada.

Regenere quando o modelo de parâmetros de um diodo, o modelo de massa de ar ou a
irradiância extraterrestre mudarem — nunca para "fazer o teste passar" depois de
uma alteração de física. Uma divergência nova é resultado, não ruído: investigue
antes de regenerar.
