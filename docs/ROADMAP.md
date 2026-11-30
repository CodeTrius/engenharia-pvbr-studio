# Roadmap técnico do PVBR Studio

Este documento transforma a meta de cobrir o fluxo do PVsyst em entregas
versionadas. Uma função só sai de **planejada** quando possui contrato de dados,
validações, rastreabilidade no relatório e testes científicos ou de engenharia.

O PVBR Studio continua classificado como ferramenta de pré-viabilidade enquanto
não houver validação comparativa independente, bases meteorológicas adequadas ao
uso bancável e controle de qualidade operacional da plataforma.

## Fase 10 — Irradiância e clima

- seleção explícita de transposição isotrópica, Hay-Davies e Perez-Ineichen;
- decomposição auditável da difusa em isotrópica, circumsolar e brilho do
  horizonte;
- aplicação coerente de horizonte, IAM e sombreamento a cada componente;
- contrato climático versionado com fonte, produto, período, padrão temporal,
  unidade, checksum e avisos de qualidade;
- NASA POWER como ano histórico integrado;
- PVGIS como TMY/histórico quando o produto e a licença forem compatíveis;
- importadores validados de arquivos INMET e SONDA;
- controle radiométrico versionado BSRN/NREL, sem alterar medições;
- preenchimento por referência com limite configurável e trilha por variável;
- reconciliação mensal estação–satélite com seleção assistida, checksums, revisão espacial, diagnóstico de 12 meses, viés antes/depois e exportação local;
- MCP local sobre 10–20 anos PVGIS, com correlação e erros na amostra simultânea, exclusão auditável de anos incompletos, distribuição interanual de GHI P50/P75/P90 e TMY corrigido com composição mensal rastreável;
- contrato funcional MCP → PXX que valida a proveniência, simula cada ano corrigido, calcula P50/P75/P90 de energia e combina incertezas residuais sem dupla contagem da variabilidade climática; interface pendente;
- validação MCP temporal fora da amostra, com ajuste multi-ano, holdout anual e leave-one-year-out, gates configuráveis, pior fold e bloqueio explícito de certificação automática; interface pendente;
- núcleo climático multi-fonte com parser NSRDB, normalizador ERA5, comparação PVGIS/NSRDB/ERA5, consenso ponderado, dispersão de fonte, holdout por provedor e ponte rastreável MCP → PXX; conectores de rede, interface e persistência pendentes;
- LABREN/Atlas e CRESESB como referências mensais ou fontes de conferência,
  sem transformar médias mensais em uma série horária fictícia;
- fingerprint, relatório e migração atualizados para registrar o modelo usado.

Critério de aceite: o mesmo projeto pode ser simulado com cada modelo de
transposição, a escolha altera o fingerprint e o relatório identifica a fonte,
o produto climático e as limitações.

## Fase 11 — Orientações, trackers e bifacialidade

**Estado atual:** estruturas fixas, tracker de eixo único e tracker de dois
eixos possuem limites mecânicos, backtracking quando aplicável, descanso
noturno e wind stow por intervalo. O bifacial inclui IAM e sujidade traseiros,
transparência/sombra estrutural, mismatch e albedo mensal. Controle por zonas e
backtracking sobre terreno irregular continuam fora do escopo.

- estratégias de tracker: posição solar ideal, backtracking, sem backtracking,
  limites mecânicos, descanso noturno e posição de segurança por vento;
- eixos horizontais, inclinados e orientação de eixo configurável;
- backtracking em inclinação transversal e, depois, por zonas/terreno;
- configuração bifacial de IAM traseiro, sujidade traseira, transparência da
  estrutura, sombreamento estrutural, mismatch e albedo mensal;
- validação do modelo 2D contra casos de referência e separação explícita dos
  efeitos ainda não representados: bordas, terreno complexo e obstáculos 3D.

Critério de aceite: cada estratégia produz rotação e energia rastreáveis por
campo, e configurações incompatíveis são bloqueadas em vez de aproximadas em
silêncio.

## Fase 12 — Inversores, OND e rede CA

**Estado atual:** o motor aplica curvas OND por tensão, com interpolação
parabólica entre três perfis, janela MPPT sobre curva
I-V, fator de potência fixo, Q fixo, Q(U) e cos phi(P), círculo de capacidade
do inversor, circuito CA por trechos e rede radial MT/AT com transformadores
multinível. R, X, temperatura, paralelos, ampacidade, perdas I²R e queda de
tensão alimentam o mesmo unifilar. Tensão de rede horária, fluxo desequilibrado,
harmônicos e um estudo IEC completo de curto-circuito permanecem fora do
escopo; a proteção atual é uma triagem de engenharia declarada.

- suporte às curvas OND em até três tensões, com conjunto completo aceito pelo
  catálogo e interpolação parabólica, e aos limites térmicos declarados;
- tensão/corrente no MPP por passo horário e operação nos limites MPPT a partir
  da curva I-V, incluindo os modos de limitação e corte;
- distribuição explícita de strings por entrada MPPT e compartilhamento apenas
  quando o modelo elétrico suportar a combinação;
- potência máxima, corrente máxima, limiar de partida, clipping, derating,
  consumo noturno e disponibilidade por equipamento;
- fator de potência, potência reativa, Q(U)/cos φ(P), limites de capacidade e
  requisitos do ponto de conexão;
- circuito CA detalhado: trechos, cabos, queda de tensão, transformadores,
  painéis, proteção e perdas por elemento;
- diagrama unifilar gerado a partir do mesmo modelo elétrico, com revisão e
  exportação.

Critério de aceite: nenhum parâmetro OND aparece como “usado” sem participar do
cálculo; o relatório reconcilia potência ativa, reativa e perdas por trecho.

## Fase 13 — Plataforma, persistência e colaboração

**Estado atual:** identidade do ambiente, projetos/revisões em D1, concorrência
otimista, migração do armazenamento local e séries climáticas em R2 estão
implementados. Organizações, convites, membros, papéis, compartilhamento,
comentários, aprovações por revisão, anexos em R2, trilha de auditoria,
exportação integral, política de retenção e qualificação de componentes estão
operacionais. Expurgo agendado e backup de desastre externo são controles do
ambiente de produção, não uma função simulada pelo aplicativo.

- contas e autenticação da plataforma;
- D1 para organizações, membros, projetos, revisões, cenários e permissões;
- R2 para arquivos climáticos, PAN/OND, medições, anexos e relatórios;
- migração transacional do armazenamento local, com backup e recuperação;
- histórico imutável de execuções, revisão otimista, trilha de auditoria e
  prevenção de conflitos entre abas/usuários;
- compartilhamento por organização, papéis, comentários e aprovação;
- backup profissional, exportação integral e política de retenção.

Critério de aceite: sair e entrar em outro dispositivo recupera o mesmo projeto,
sem usar `localStorage` como fonte de verdade e sem sobrescrever edições
concorrentes silenciosamente.

## Fase 14 — Consumo, armazenamento e aplicações especiais

**Estado atual:** perfis intervalares, autoconsumo, bateria em rede com
estratégias de despacho e degradação, modo autônomo com gerador e bombeamento
com reservatório e curva H-Q-eta fecham balanços no motor Interval 1.8.
Sensibilidade paramétrica varia capacidade/potência da bateria e limiar de
pico. Otimização tarifária global e modelo eletroquímico/temperatura interna da
bateria permanecem fora do escopo.

- perfis de carga horários, autoconsumo, importação, exportação e tarifas;
- baterias em rede: potência, energia, SOC, eficiência, limites, degradação e
  estratégias de despacho;
- sistemas autônomos: confiabilidade, energia não suprida, gerador auxiliar e
  dimensionamento de autonomia;
- bombeamento fotovoltaico: recurso hídrico, altura manométrica, bomba, motor,
  reservatório e demanda;
- fluxos separados para rede, armazenamento, autônomo e bombeamento, sem
  sobrecarregar o formulário de um sistema grid-connected.

Critério de aceite: balanço energético fecha a cada passo e ao longo do ano;
restrições de SOC, carga, bomba e rede nunca são violadas pelo despachante.

## Fase 15 — Economia, risco e ciclo de vida

**Estado atual:** CAPEX, OPEX, LCOE, VPL, TIR e payback preliminares estão
integrados. O orçamento de incertezas combina fontes e correlações para
P50/P75/P90; a projeção plurianual separa envelhecimento, crescimento do
mismatch e disponibilidade; o carbono separa emissões evitadas, incorporadas,
crédito de fim de vida e payback. O laboratório reexecuta a física intervalar
em cada ano degradado e aceita múltiplos anos climáticos independentes.
Distribuições não normais e inventários certificados de ciclo de vida
permanecem dependências metodológicas externas.

- CAPEX por pacote e componente, OPEX fixo/variável, reposições e inflação;
- receitas, tarifas, impostos e cenários de financiamento;
- LCOE, valor presente líquido (VPL/NPV), taxa interna de retorno (TIR/IRR),
  payback simples e descontado;
- incertezas independentes e correlacionadas, distribuição de energia e
  resultados P50, P75 e P90;
- degradação, disponibilidade e reposições em simulações plurianuais;
- balanço de carbono com fatores de emissão, energia incorporada, emissões
  evitadas e fontes metodológicas.

Critério de aceite: fluxos de caixa e percentis são reproduzíveis a partir de um
snapshot versionado; unidades, moeda, data-base e hipóteses aparecem no relatório.

## Fase 16 — Estudos em escala e validação

**Estado atual:** comparação mensal e intervalar medida/PVsyst, alinhamento
temporal, filtros de qualidade, métricas por estágio, batch, sensibilidade,
Simulação Avançada com restrição geométrica, CAPEX incremental por equipamento e modos coordenado/global limitado pelo motor horário completo,
calibração multivariável com partição treino/validação, simulação plurianual,
Module Layout e triagem de proteção estão operacionais. Fila persistente
distribuída e uma suíte oficial de referência PVsyst com arquivos licenciados
continuam dependências externas.

- batch, otimização paramétrica e análise de sensibilidade com fila cancelável;
- comparação entre dados medidos e simulados, alinhamento temporal, filtros de
  qualidade e métricas de erro;
- calibração com separação entre ajuste e validação para evitar sobreajuste;
- banco de componentes atualizado por revisões, com proveniência do fabricante,
  status regulatório separado e processo de certificação dos dados;
- regressão científica contra casos publicados e comparação controlada com
  ferramentas de referência, respeitando licenças e formatos proprietários.

Critério de aceite: cada execução é isolada, reprodutível e comparável; resultados
de otimização e calibração mantêm o conjunto de entradas que os produziu.

## Fase 17 — Validação e engenharia detalhada

- comparação mensal por energia, GHI e POA com checksum da referência;
- métricas bias, MAE, RMSE, nRMSE, correlação e R², sem esconder meses fora da
  tolerância;
- sensibilidade univariável real em Web Worker, sem surrogate energético;
- candidato de calibração apenas recomendado, nunca aplicado automaticamente;
- degradação física plurianual antes do inversor, com o pipeline completo
  reexecutado em cada ano;
- Module Layout por submódulo, diodo de bypass, string e MPPT, com curva I-V e
  decomposição da perda óptica/elétrica;
- triagem de proteção CC/AC e seletividade por curvas tempo-corrente;
- organizações, membros, acesso por papel, comentários e qualificação de
  componentes definidos no D1.

Limites que continuam explícitos: uma série climática só é repetida no
plurianual quando outros anos não são fornecidos e isso fica marcado; curvas
típicas de proteção não substituem as curvas oficiais; e nenhum componente
recebe o rótulo certificado sem evidência externa válida.

## Fase 18 — Module Layout anual a partir da cena

- projeção beam 2.5D por linha/string, módulo e submódulo;
- integração com diodos de bypass, strings em série e paralelismo por MPPT;
- separação entre sombra geométrica na POA e mismatch elétrico adicional;
- topologia elétrica no fingerprint, no Worker, no batch e no plurianual;
- perdas série/paralela e versão do modelo no resultado e no relatório.

Limites que continuam explícitos: a máscara usa o centro do intervalo em grade
angular de 0,25° e o fator elétrico é tabelado em STC por padrão de sombra e
classe de fração difusa. Fileiras regulares fixas, tracker e bifaciais usam o
Module Layout 1.0 com interconexão I²R, mapa elétrico por célula full-cell/half-cut,
característica reversa PAN, clamp Zener e diodos de bypass compartilhados. A cena
automática vincula cada campo, string, módulo, célula e seção de bypass, orientando
trackers em grade de 0,5°. Difusa espacial, distribuição elétrica detalhada da face
traseira, mapas licenciados de fabricante e validação térmica por CFD permanecem
fora do escopo.

## Fase 19 — Paridade horária por estágio

- trilha horária opcional do motor, produzida apenas para auditoria e nunca
  anexada à simulação normal do projeto;
- importação de CSV horário PVsyst ou medido com timestamp no início, centro ou
  fim do intervalo, unidades reconhecidas e checksum preservado;
- calendário canônico de 8.760 horas, remoção declarada de 29/02 e bloqueio de
  duplicatas;
- comparação independente de GHI, POA incidente, POA efetiva, energia DC,
  saída do inversor e ponto de conexão;
- métricas horárias bias, MAE, RMSE, nRMSE, correlação e R², com cobertura e
  maiores resíduos;
- partição cronológica 70%/30% entre calibração exploratória e validação fora
  da amostra;
- execução no Worker e resumo da evidência no relatório técnico.

Limites que continuam explícitos: o importador não presume que duas variáveis
com nomes parecidos representam o mesmo estágio; paridade exige exatamente o
mesmo clima, convenção temporal, componentes e opções. O resultado não licencia
algoritmos proprietários nem substitui validação independente. Detecção
operacional avançada e casos de referência PVsyst autorizados continuam
dependentes de dados e licenças externos.

## Fase 20 — Terreno, malhas e Module Layout regular

- terreno triangular importado de grade XYZ, com validação, checksum e
  interpolação da cota local;
- obstáculos arbitrários importados de OBJ e convertidos em triângulos opacos;
- ray casting acelerado por BVH para relevo e malhas, com o terreno participando
  da oclusão direta do Sol;
- prévia 3D do relevo, das malhas e dos objetos sobre a cota local;
- Module Layout 1.0 aplicado também às fileiras regulares de campos fixos,
trackers e bifaciais, usando a altura sombreada do modelo infinite-sheds;
- resistência de interconexão por módulo aplicada como perda I²R separada;
- perdas elétricas por campo registradas separadamente para mismatch em série e
  paralelismo no MPPT;
- fingerprints e relatório técnico incluem terreno, origem da máscara e versão
  dos modelos.

Limites que continuam explícitos: o terreno afeta a oclusão direta, mas não
resolve visão difusa do céu, reflexão anisotrópica nem inclinação local de cada
módulo. A máscara geométrica cobre sombras entre campos, porém não modela
distribuição espacial da difusa e da irradiância traseira por célula, validação
térmica por CFD ou materiais/transparência de arquivos OBJ. Mapas elétricos
específicos e licenciados de fabricante ainda exigem dados externos. A cena
automática aceita até 12 campos.

## Fase 24 — Module Layout automático para toda a planta

- contrato de cena v3 com vínculo estável entre campo geométrico e subarranjo;
- migração automática de cenas antigas de campo único;
- posicionamento ENU revisável para até 12 campos e prévia 2D/3D conjunta;
- orientação horária de trackers de um e dois eixos, incluindo wind/night stow;
- oclusão direta por outras fileiras, outros campos, terreno, OBJ/DXF e objetos;
- máscara por módulo/submódulo aplicada à topologia real de strings e MPPT;
- face frontal bifacial integrada sem contar novamente a perda óptica;
- fingerprint e versões do motor atualizados para invalidar resultados antigos.

Critério de aceite: plantas fixas, multicampo, tracker, bifacial e com terreno
executam a mesma cena automática, produzem Module Layout por campo e preservam o
balanço energético. A distribuição elétrica detalhada da face traseira continua
explicitamente fora do escopo.

## Fase 21 — Motor intervalar e aplicações especiais

- resolução configurável de 5 a 60 minutos com energia integrada por intervalo;
- trackers de dois eixos, stow dinâmico e bifacial traseiro configurável;
- bateria em rede, sistema autônomo e bombeamento com curva H-Q-eta;
- rede radial MT/AT, transformadores multinível e cos phi(P);
- versões canônicas do motor, worker, resultado e relatório.

Critério de aceite: mudar o passo temporal ou a aplicação altera o fingerprint,
o balanço fecha no mesmo intervalo e nenhuma potência instantânea é somada como
se fosse energia.

## Fase 22 — Governança profissional

- organizações, convites por token, membros e papéis;
- acesso efetivo owner/editor/reviewer/viewer nos projetos;
- comentários, aprovações por revisão e anexos em R2;
- auditoria, qualificação de componentes, retenção registrada e exportação
  integral do dossiê;
- bloqueio de escrita no servidor para papéis somente leitura.

Critério de aceite: um editor autorizado lê e salva o projeto compartilhado,
enquanto reviewer/viewer não conseguem alterá-lo nem por chamada direta à API.

## Fase 23 — Fechamento das lacunas funcionais

- Module Layout 1.0 com mapas por célula full-cell/half-cut, resistência de
  interconexão I²R, `ARev`/`BRev`, `RDiode`, `VRevDiode`, clamp Zener e triagem
  térmica de hot-spot;
- limites OND `VMpp_PMax` e `IdcMax` reconciliados com a corrente máxima por
  MPPT e aplicados ao ponto de operação da curva I-V;
- tolerâncias PAN `PNomTolLow`/`PNomTolUp` convertidas na recomendação
  revisável de qualidade do módulo, sem misturar LID ou mismatch;
- múltiplos anos climáticos independentes no estudo plurianual;
- parâmetros de sensibilidade para capacidade/potência da bateria e limiar de
  demanda;
- wizard com rede, híbrido, autônomo e bombeamento como sistemas reais;
- relatório técnico com modelo hidráulico, rede, reativo, campo e proveniência.

Limites remanescentes são tratados como pesquisa ou certificação: mapas
licenciados de fabricante e validação térmica do hot-spot, CFD/temperatura local, rede trifásica
desequilibrada e harmônicos, química eletroquímica da bateria, algoritmo
proprietário do PVsyst e chancela independente de bancabilidade.

## Regras transversais

1. Resultados antigos permanecem imutáveis; uma mudança de modelo cria uma nova
   versão e marca a execução anterior como histórica.
2. Dados importados preservam bytes, unidade, encoding, fonte e checksum; valores
   ausentes não viram zero por conveniência.
3. Interface, motor, worker e relatório consomem o mesmo contrato canônico.
4. Recursos não suportados são bloqueados ou identificados como aproximação; não
   existe fallback silencioso para outro equipamento, clima ou método.
5. Toda nova fonte externa passa por revisão de licença, termos de uso, limites de
   acesso e atribuição antes de ser ativada em produção.
