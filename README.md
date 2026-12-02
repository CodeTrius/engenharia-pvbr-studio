# PVBR Studio

Primeira versão de uma plataforma brasileira para projetos e simulações
fotovoltaicas.

## Entrega atual

- painel do portfólio com indicadores e filtros;
- projetos demonstrativos em diferentes estados brasileiros;
- área técnica de cada projeto;
- assistente em três etapas para identificação, clima e configuração inicial;
- busca de endereço no Brasil, coordenadas manuais e conferência em mapa;
- obtenção e validação de 8.760 registros horários da NASA POWER e TMY do PVGIS;
- importação estrita de arquivos oficiais INMET e SONDA, sem preenchimento silencioso;
- rastreabilidade do ano histórico, padrão temporal, versão e checksum do clima;
- catálogo local versionado de módulos e inversores, com proveniência e revisões imutáveis;
- importação auditável de arquivos PAN e OND textuais, classificando cada campo como usado, identidade, preservado sem cálculo ou desconhecido;
- snapshots dos componentes escolhidos dentro do projeto, sem substituição silenciosa por outro cadastro;
- pré-dimensionamento de strings, inversores e distribuição por MPPT;
- verificações elétricas ao vivo de tensão, corrente, potência e relação CC/CA;
- motor energético PVBR Interval 1.8 com resolução configurável de 5 a 60 minutos e integração anual auditável;
- transposição selecionável por difusa isotrópica, Hay-Davies ou Perez-Ineichen,
  com as parcelas isotrópica, circumsolar e de horizonte rastreadas separadamente;
- divisão auditável de strings e inversores entre múltiplos campos fotovoltaicos;
- estruturas fixas, trackers de eixo único e trackers de dois eixos, com limites mecânicos, backtracking pvlib/NREL, descanso noturno e wind stow por intervalo;
- modelo bifacial 2D de fileiras regulares, com albedo mensal, IAM e sujidade traseiros, bifacialidade, transparência/sombreamento da estrutura e mismatch traseiro;
- modelo one-diode para módulos c-Si quando os parâmetros PAN estão completos, com fallback linear declarado;
- ponto de operação horário resolvido sobre a curva I–V e confrontado com a janela MPPT, a corrente máxima de entrada e a tensão CC máxima do inversor;
- temperatura iterativa do módulo e curva de eficiência/limiar do inversor quando disponíveis no cadastro;
- curvas OND de eficiência em até três tensões CC, com interpolação parabólica pela tensão de operação de cada hora;
- editor de horizonte distante por azimute e elevação, com importação CSV e conversão da convenção PVsyst;
- perdas mensais por sujidade, IAM, modelo térmico Faiman, qualidade, LID/LeTID e mismatch;
- perdas elétricas I²R em CC/CA e nas interconexões dos módulos, circuito CA por trechos e rede radial MT/AT com R/X, ampacidade, queda de tensão, transformadores multinível, reserva reativa no limite kVA, auxiliares, indisponibilidade e limite de injeção;
- estúdio de cena geométrica com relevo triangular, malhas OBJ, campo FV, prédios, muros, árvores e prévia da sombra pela posição solar;
- sombreamento próximo separado entre perda geométrica de irradiância e efeito elétrico aproximado por strings;
- processamento anual em Web Worker, com traçado geométrico do feixe por posição solar e fingerprint estável da cena;
- cenário climático demonstrativo, NASA POWER e importação de CSV meteorológico;
- resultados mensais, PR, produtividade específica, geração FV, autoconsumo, exportação, importação, saldo da rede e diagrama de perdas rastreável;
- perfis de carga, bateria em rede, sistemas autônomos, gerador auxiliar e bombeamento com curva H-Q-eta e balanços separados;
- avaliação econômica preliminar com CAPEX, OPEX, LCOE, VPL, TIR, payback, orçamento de incertezas P50/P75/P90 e projeção energética plurianual;
- importação assistida de fatura em PDF, com fallback OCR local para digitalizações, evidência por campo e conferência contra tarifas homologadas da ANEEL;
- distribuição climática PXX por anos históricos independentes, com P50/P75/P90 empíricos anuais, variabilidade interanual, exclusões auditáveis e convolução das incertezas não climáticas;
- balanço de carbono com emissões evitadas, entradas de carbono incorporado, crédito de fim de vida e payback de carbono;
- diagrama unifilar funcional derivado do mesmo arranjo elétrico usado no cálculo, incluindo proteções, medição, bateria e resultados por trecho CA;
- relatório técnico de pré-viabilidade em cinco páginas A4, com validação, comparação de variantes e impressão/salvamento em PDF pelo navegador;
- fingerprints de entrada, clima e cena registrados no relatório para impedir emissão com premissas desatualizadas;
- laboratório de validação com importação mensal e horária medida/PVsyst, convenção temporal explícita, cobertura, checksum, bias, MAE, nRMSE, correlação, R² e tolerância por estágio;
- trilha horária transitória de GHI, POA, POA efetiva, DC, inversor e rede, com partição cronológica 70/30 entre calibração exploratória e validação fora da amostra;
- batch de sensibilidade que recalcula as 8.760 horas em Web Worker, com candidato de calibração apresentado sem alterar o projeto silenciosamente;
- Simulação Avançada em Web Worker com modo rápido coordenado e busca global limitada que combina potência instalável pela área, orientação, relação CC/CA, limite de exportação e bateria; ela declara tamanho do espaço, orçamento e cobertura, preserva interações multidimensionais por seleção determinística quando necessário, reexecuta as 8.760 horas de cada candidato físico válido e ajusta VPL/LCOE pelas diferenças marginais de módulos, estrutura, inversores e bateria;
- simulação física plurianual de até 30 anos, com anos climáticos independentes ou repetição declarada, recalculando temperatura, curva I-V, MPPT, clipping, bateria, autoconsumo, reativo e rede após a degradação anual;
- Module Layout elétrico 1.0 por célula e seção de bypass, com mapas full-cell/half-cut, caminhos paralelos, diodos compartilhados, característica reversa PAN, clamp `VRevDiode`/`RDiode`/`VBreakdown`, triagem térmica de hot-spot, interconexão I²R, string e MPPT, inclusive em fileiras fixas, trackers e bifaciais;
- triagem de curto-circuito e proteção CC/AC, capacidade de interrupção, DPS e seletividade por curvas tempo-corrente;
- projetos autenticados em D1 com revisão otimista e trilha imutável, mantendo backup local de recuperação;
- governança profissional em D1 com organizações, convites, membros, papéis, compartilhamento efetivo, comentários, aprovações por revisão, anexos, trilha de auditoria, retenção registrada, exportação integral e evidências de qualificação de componentes;
- séries climáticas normalizadas em R2 para contas autenticadas; em modo anônimo, o arquivo continua local;
- interface responsiva em português e metadados de compartilhamento.

## Próximas fases

O programa completo está descrito em [docs/ROADMAP.md](docs/ROADMAP.md). As
próximas entregas concentram-se nas limitações científicas que ainda exigem
validação externa: máscara difusa espacial sobre terreno complexo, mapas
de fabricante licenciados para ampliar o catálogo, validação térmica por ensaio, rede
desequilibrada e harmônicos, química/temperatura interna de baterias e certificação independente
dos resultados e do banco de componentes.
Funções já presentes continuam classificadas como pré-viabilidade até passarem
por validação independente e pelos critérios de aceite do roadmap.

## Desenvolvimento

Para preparar uma cópia local, execute `npm ci`. Na ausência de `.openai/hosting.json`, o Vite usa `DB` para o banco D1 e `CLIMATE_FILES` para o bucket R2 local. Se o arquivo de hospedagem estiver presente, seus nomes de binding têm precedência.

- `npm run dev`: inicia a aplicação local;
- `npm run build`: gera a versão de produção;
- `npm run typecheck`: valida os tipos TypeScript e os contratos do Worker;
- `npm test`: compila e executa os testes de renderização, clima, planta, simulação, sombreamento, perdas avançadas, engenharia elétrica e a regressão científica contra o pvlib.

A regressão contra o pvlib roda em Node puro, a partir de um fixture versionado
de referência; a suíte não depende de Python. Como regenerá-lo está em
[tests/pvlib/README.md](tests/pvlib/README.md).

## Campos, trackers e bifacialidade

A configuração da planta separa campos e perdas globais. Cada campo possui seu
próprio banco de inversores nesta versão; strings e inversores não são
compartilhados entre orientações ou MPPTs. Trackers de eixo único usam a
convenção angular e o backtracking do pvlib/NREL; trackers de dois eixos seguem
o Sol dentro dos limites mecânicos e das posições de segurança. A contribuição
traseira bifacial é calculada por um modelo 2D de fileiras infinitas, com IAM e
sujidade traseiros, ponderada pela bifacialidade do módulo e reduzida por
transparência/sombra estrutural e mismatch traseiro antes de entrar no modelo
elétrico.

O modelo não representa backtracking por zonas sobre terreno irregular,
efeitos de borda, compartilhamento de inversores entre campos nem obstáculos
externos completos em trackers ou plantas multicampo. Nesses casos a cena
externa é desativada e o
relatório registra a limitação; não há promessa de paridade integral com o
PVsyst.

## Modelo de perdas e horizonte

O horizonte representa obstáculos distantes como uma linha de elevação por
azimute. A cena da Fase 6 representa objetos próximos por primitivas 2.5D em
coordenadas locais ENU. O motor aplica a fração geométrica ao feixe, integra
visibilidade difusa e albedo e contabiliza separadamente o efeito elétrico.
Em campo único, fixo e monofacial, a cena gera automaticamente a máscara beam
por submódulo e alimenta as curvas I–V, diodos e MPPT do Module Layout. O editor
manual continua disponível para casos isolados. As demais perdas são calculadas
hora a hora: cabeamento e cobre do transformador variam com a corrente, a
indisponibilidade desliga horas equivalentes e o limite de rede corta a potência
no ponto de conexão. O diagrama mantém o balanço entre cada estágio para tornar
as premissas auditáveis. A energia anual principal é a geração FV no ponto de
conexão. Exportação, importação, saldo líquido, autoconsumo e consumo atendido
são métricas separadas; assim PR e produtividade não são contaminados pelo
perfil de carga ou por consumos noturnos.

## Ponto de operação e janela MPPT

Versões históricas convertiam potência CC em potência CA sem nunca
resolver o par tensão/corrente: a janela MPPT só era conferida estaticamente,
no pré-dimensionamento, contra as temperaturas declaradas pelo usuário. A
versão Interval 1.8 resolve o ponto de operação a cada intervalo sobre a curva I-V do
módulo e o confronta com a janela de tensão, a corrente máxima por entrada e a
tensão CC máxima do inversor.

A conferência estática continua sendo a primeira barreira e é mais rígida:
ela usa a temperatura ambiente mínima e a temperatura de célula máxima
declaradas, então bloqueia qualquer projeto que possa violar os limites. O
passo horário existe para o caso em que essas temperaturas declaradas não
correspondem ao clima simulado — aí ele encontra as horas que a conferência
deixou passar, conta-as e registra a perda no diagrama.

A etapa exige parâmetros one-diode completos. Módulos que caem no modelo
linear-gamma não têm tensão definida, então a etapa aparece explicitamente
como não aplicada em vez de ser aproximada. Os módulos de referência
embarcados são linear-gamma: hoje o modelo só atua com módulos importados de
arquivos PAN completos.

A tensão resolvida a cada hora tem um segundo consumidor: a eficiência do
inversor. Arquivos OND publicam a curva de eficiência em até três tensões CC
(`VNomEff` e os perfis `ProfilPIOV1..3`). O importador lê o conjunto completo
e o motor usa interpolação parabólica quando há três curvas (linear quando há
duas);
fora da faixa declarada a curva mais próxima vale inteira, sem extrapolar para
tensões que o fabricante não mediu. Um conjunto parcial é descartado por
inteiro e registrado como problema, em vez de aproveitar as curvas que
sobraram. Sem tensão, ou com uma curva única, o resultado é idêntico ao
anterior.

Os limites especiais de entrada do OND também participam do mesmo ponto de
operação. `VMpp_PMax` é convertido em corrente implícita por
`PnomDC / VMpp_PMax`, e `IdcMax`, quando positivo, é tratado como teto CC global
e distribuído igualmente entre os MPPT. O motor usa sempre o menor valor entre
esses limites e a corrente máxima explicitamente declarada por MPPT. O valor
`IdcMax=0`, encontrado em catálogos como marcador de campo não informado, é
preservado na proveniência sem criar um limite físico nulo.

Nos módulos PAN, `PNomTolLow` e `PNomTolUp` são preservados como a faixa de
tolerância da potência nominal e alimentam a recomendação inicial de qualidade
do módulo. A regra compatível com o PVsyst é o oposto de
`TolLow + ¼ × (TolUp − TolLow)`, pois a configuração representa perda: uma
faixa `−3…+3%` sugere `+1,5%` de perda, enquanto `0…+3%` sugere `−0,75%`, isto
é, ganho. A recomendação só inicializa uma configuração nova; projetos já
salvos mantêm a premissa anterior e podem reaplicá-la explicitamente. LID e
mismatch continuam sendo etapas separadas.

`AirMassRef` e `SandiaAMCorr` também são reconhecidos no PAN, mas permanecem
como referência auditável: os dois escalares não contêm os cinco coeficientes
Sandia `A0…A4`, então o importador não inventa uma curva. Quando um módulo traz
uma curva espectral explícita e rastreável, o motor Interval 1.8 corrige somente
a componente beam frontal; difusa, albedo e face traseira não são multiplicados.

O laboratório possui distribuição explícita de strings por MPPT e resolve o
sombreamento desigual entre strings. Em campo único, fixo e monofacial, a cena
2.5D agora projeta automaticamente uma máscara beam por célula em cada hora
sombreada e alimenta o mesmo solver de diodos de bypass, strings e MPPT. A perda
geométrica permanece na POA e somente o mismatch elétrico adicional é aplicado,
evitando dupla contagem.

Para manter a execução anual dentro do Worker, a geometria usa o centro do intervalo
em grade angular de 0,25° e o fator elétrico é tabelado em STC por padrão de
sombra e cinco classes de fração difusa. A difusa espacial continua uniforme por
módulo; a resistência de interconexão entra como perda I²R. O conjunto PAN
`ARev`/`BRev`, `RDiode` e `VRevDiode` alimenta a região reversa quadrática e o
clamp de bypass e o Zener quando completos. Mapas full-cell/half-cut ligam
células em caminhos de série/paralelo e a dissipação reversa gera uma triagem
de hot-spot por Rth·P; mapas inferidos ainda exigem conferência de datasheet e
a temperatura local não substitui CFD, termografia ou ensaio do fabricante. O
Module Layout regular já atende campos fixos, trackers e
bifaciais; obstáculos externos complexos continuam restritos pelo escopo da
cena. O resultado, o relatório e o fingerprint declaram esse limite.

## Catálogo e interoperabilidade

O catálogo da Fase 8 é armazenado somente neste navegador. Arquivos PAN/OND
são lidos de forma conservadora: versões binárias antigas são rejeitadas,
campos desconhecidos são preservados e a importação não comprova registro
Inmetro nem equivalência integral com o PVsyst. Cada sistema salva um snapshot
normalizado do módulo e do inversor usados, além da revisão e do fingerprint de
origem. Parâmetros avançados que o motor ainda não aplica aparecem como
metadados, sem alterar a simulação.

## Fontes climáticas

A integração direta usa anos históricos da NASA POWER Hourly e TMY do PVGIS. O
núcleo da Fase 10 também possui importadores conservadores para arquivos anuais
oficiais de estações automáticas do INMET e séries horárias SONDA. O INMET
converte a energia horária de kJ/m² para
W/m², interpreta o timestamp UTC no centro do intervalo e rejeita lacunas ou
duplicatas em vez de preenchê-las silenciosamente. DNI e DHI ausentes permanecem
identificados como componentes derivadas pelo motor. Quando a sessão possui
identidade, a série normalizada de 8.760 horas é guardada em R2 e recuperada
automaticamente pela simulação.

Toda série selecionada passa também pelo `PVBR Climate QC 1.0`: limites
fisicamente possíveis e extremamente raros BSRN, fechamento
`GHI = DHI + DNI cos(Z)`, razão difusa, completude anual e domínio
meteorológico. O resultado agregado, a versão do controle e os bloqueios
ficam no projeto e no relatório. O núcleo inclui ainda preenchimento explícito
por série de referência, com uma entrada de auditoria por instante e variável,
e ajuste mensal estação–satélite que registra checksums, amostras e viés de
GHI antes/depois. O Climate Studio oferece o fluxo assistido de referência +
estação, bloqueia ano ou padrão temporal incompatível, exige revisão de
distância e exporta a série reconciliada em CSV. Nesta etapa, a série ajustada
permanece local e não é persistida. O rótulo `bankable-candidate` significa
candidato para validação independente, não certificação automática.

A etapa MCP (Measure–Correlate–Predict) usa esse ano simultâneo para ajustar de
10 a 20 anos PVGIS completos no mesmo ponto. Ela calcula Pearson r/R², viés,
RMSE e nRMSE na amostra simultânea, aplica o modelo mensal a cada ano, mede a
variabilidade interanual e publica GHI P50/P75/P90 empírico. Os percentis são de
**recurso solar**, não de energia: P75 e P90 correspondem aos quantis inferiores
de 25% e 10%. A interface registra exclusões por ano, mostra a composição mensal
do TMY Finkelstein-Schafer corrigido e permite baixar localmente o resumo, o TMY
e qualquer ano corrigido. Nenhum desses artefatos MCP é persistido nesta etapa.

O núcleo funcional `PVBR MCP Energy PXX 0.1` já valida essa proveniência e
simula eletricamente cada ano corrigido com a mesma configuração de planta. O
resultado vincula os fingerprints climático e elétrico, calcula P50/P75/P90 de
energia, correlação GHI–energia e exclusões por fase, e pode ser convoluído com
as incertezas residuais sem contar a variabilidade interanual duas vezes. A
função de CSV é pura e não persiste dados; a interface desse fluxo fica para a
etapa seguinte.

Quando existem vários anos simultâneos de estação e referência, o núcleo também
faz calibração agregada, holdout por ano independente e validação
leave-one-year-out. Cada fold treina somente nos demais anos, aplica gates
configuráveis de cobertura, viés, nRMSE, Pearson r e R² e preserva o pior ano e
os fingerprints. Uma aprovação é apenas triagem técnica:
`certificationEligible` permanece falso até revisão externa e evidência da
campanha de medição. Essa validação ainda não possui interface.

O núcleo `PVBR multi-source climate consensus 0.1` normaliza o CSV horário
NSRDB e pontos horários ERA5 já decodificados do GRIB/NetCDF para o mesmo
`ClimateDataset` usado pelo PVGIS. Ele verifica calendário, localização,
unidades e base temporal; compara cada par de fontes; forma um consenso
ponderado; calcula a dispersão mensal/anual como incerteza de fonte; e executa
leave-one-provider-out sem usar o provedor retido no ajuste. A ponte multi-ano
preserva esses fingerprints no MCP e no PXX de energia e não mistura a
dispersão entre fontes com a variabilidade interanual. Conectores de rede,
interface e persistência desse fluxo continuam fora desta etapa, e
`certificationEligible` permanece falso.

## Persistência e identidade

Usuários autenticados salvam projetos em D1. Cada alteração exige a revisão que
o navegador leu, impedindo sobrescrita silenciosa quando outro dispositivo já
modificou o projeto; criações, atualizações, exclusões e migrações locais deixam
trilha de auditoria. O `localStorage` permanece somente como cópia de
recuperação e como modo local para sessões anônimas. Séries climáticas ficam no
R2 sob uma chave isolada por usuário, projeto e checksum.

O catálogo PAN/OND importado continua em IndexedDB neste dispositivo, embora o
projeto preserve snapshots completos dos componentes utilizados. O schema em
nuvem possui organizações, convites, membros, papéis, compartilhamento
explícito, comentários, aprovações vinculadas à revisão, anexos em R2, trilha
de auditoria, exportação integral, política de retenção e evidências de
qualificação. O laboratório expõe esses controles. A execução programada da
expiração e uma cópia de desastre fora do provedor continuam sendo
responsabilidades operacionais do ambiente de produção.

O catálogo de fontes registra ainda SONDA, LABREN/Atlas, CRESESB, PVGIS, NSRDB e
ERA5 com seus modos de acesso, variáveis, licenças e limitações. Uma fonte
listada não é automaticamente integrada nem bancável; médias mensais do Atlas e
do SunData não são tratadas como série horária ou TMY. O geocodificador público
do Nominatim é adequado apenas ao beta privado e deve ser substituído ou
coordenado globalmente antes de uso comercial em escala.

## Ano meteorológico típico

O TMY é montado a partir de vários anos completos do mesmo sítio pelo método
Finkelstein-Schafer ponderado, usado pelo ISO 15927-4 e pelo TMY3 do Sandia:
para cada mês do calendário, escolhe-se o ano cuja distribuição diária mais se
aproxima da distribuição de longo prazo. Os pesos padrão concentram na
irradiância, que é o que determina a produção — o conjunto do ISO é voltado a
conforto térmico e não serve aqui sem ajuste.

O resultado é uma composição de meses **reais medidos**. Nenhum valor é
inventado, interpolado ou suavizado; o que muda é de qual ano cada mês veio, e
isso fica registrado na proveniência junto com os checksums de cada ano
contribuinte. A série resultante não declara ano civil e avisa explicitamente
que não representa nenhum ano observado.

Fora do escopo: o filtro de persistência do TMY3, que descarta candidatos com
sequências extremas, e a suavização das emendas entre meses de anos diferentes
— a descontinuidade permanece visível em vez de mascarada. Um TMY também não
substitui análise de variabilidade interanual nem produz P90.

## Série sintética a partir de médias mensais

As fontes brasileiras de referência — LABREN/Atlas e CRESESB — publicam médias
mensais, não séries horárias. O gerador sintético produz 8.760 horas a partir
dessas médias, encadeando modelos publicados em forma fechada: índice de
claridade mensal, Kt diário amostrado da distribuição de Bendt et al. (1981),
persistência dia a dia por processo autorregressivo, perfil horário por
Collares-Pereira & Rabl (1979) e decomposição pela mesma correlação de Erbs que
o motor já usa.

**Nenhuma hora desta série foi medida.** As médias mensais informadas são
reproduzidas com erro abaixo de 2%, mas cada hora individual é fabricada. A
série se declara `synthetic-monthly`, o rótulo começa com "Série sintética", não
há ano civil, e o primeiro aviso diz que nenhuma hora foi medida. Isso mantém a
regra do projeto de nunca apresentar média mensal como se fosse observação.

A geração é determinística: a mesma semente reproduz a série inteira, e a
semente entra na proveniência.

Fora do escopo: a biblioteca de matrizes de Markov de Aguiar et al. para a
persistência diária, eventos meteorológicos em vento e temperatura, e qualquer
pretensão de sustentar afirmação bancável ou análise de variabilidade
interanual.

## Transposição da irradiância

Projetos novos usam Perez-Ineichen 1990 como padrão. Hay-Davies e a difusa
isotrópica podem ser escolhidos no estúdio de perdas. Projetos salvos antes do
schema 3 da configuração são migrados para isotrópico para preservar o
comportamento histórico. Circumsolar segue a direção do sol e participa do
horizonte, sombreamento linear e IAM; o termo empírico de brilho/escurecimento do
horizonte permanece separado. A escolha entra no fingerprint e no relatório.
