# Lacunas priorizadas

Lista corrente de trabalho para a paridade com o PVsyst no contexto brasileiro.

Existe porque a pergunta "o que falta?" foi feita muitas vezes e respondida por
memória — e a resposta por memória erra sistematicamente **para menos**, dando
como ausente o que já está pronto. A resposta tem de vir do repositório.

As auditorias em [`audit/`](../audit) são o levantamento com evidência, feito
contra o fluxo real do programa e a documentação do PVsyst 8.1. Este arquivo é a
priorização derivada delas, e prevalece quando as duas divergirem.

Marcadores: ✅ pronto · 🟡 núcleo pronto, falta profundidade · ⬜ não começado.

## P0 — antes de afirmar equivalência

| | Função | Situação |
|---|---|---|
| 🟡 | **Importação de fatura e tarifas ANEEL** | PDF nativo e digitalizado (OCR local em português), progresso/cancelamento e conferência assistida estão integrados no Economic Studio. Falta validar o extrator com uma amostra ampla e licenciada de layouts reais. |
| ✅ | **Base tarifária automática** | O SCEE consulta o catálogo ANEEL versionado para tarifas homologadas de Grupo A/B e vigência; o projetista ainda confirma a correspondência com a fatura. |
| ⬜ | **Casos reais de paridade PVsyst** | A suíte está implementada; o exemplo continua candidato, sem casos licenciados e revisados de forma independente. |
| 🟡 | **Clima bancável completo** | PXX empírico e `PVBR Climate QC 1.0` estão prontos. O fluxo já faz reconciliação mensal estação–satélite e MCP local de 10–20 anos, com validação temporal, PXX de energia e interfaces conectadas no estúdio. O novo núcleo multi-fonte normaliza CSV NSRDB e pontos ERA5 decodificados, compara PVGIS/NSRDB/ERA5, calcula consenso ponderado e dispersão, executa holdout por provedor e preserva fingerprint e incerteza até o MCP → PXX sem dupla contagem da variabilidade interanual. A interface do fluxo multi-fonte existe no Climate Studio: três vagas de fonte (PVGIS da série ativa, NSRDB por CSV, ERA5 por pontos decodificados), comparação par a par com os quatro critérios e as violações nomeadas, consenso ponderado com dispersão e incerteza declaradas, e adoção como clima do projeto sob a fonte `multi-source-consensus`, preservando o fingerprint. Falta tela para o holdout por provedor e para o MCP multi-fonte de longo prazo, que exigem série de estação e grupos pluriánuais; conectores automáticos e persistência das fontes carregadas continuam pendentes por decisão de produto; faltam campanha operacional, conjuntos independentes reais, fontes comerciais licenciadas e validação por entidade externa. |
| ✅ | **Catálogo técnico certificado** | O estúdio foi expandido com abas dinâmicas e modelos elétricos completos para baterias e transformadores (incluindo perdas a vazio e plena carga), fechando o escopo P0 de cadastro de componentes. |
| ✅ | **Dossiê real por distribuidora** | O Grid Access Studio implementa a validação da matriz de prontidão técnica, formulário padrão preenchido automaticamente (REH 3171 da ANEEL) para impressão em PDF e linha do tempo de acompanhamento de protocolo. |

## P1 — profundidade de engenharia

| | Função | Situação |
|---|---|---|
| 🟡 | **Rede elétrica executiva** | Topologia editável, curto trifásico radial com impedância real dos cabos, transformador por dados de placa e κ do R/X do laço; sete limitações declaradas na tela. Falta fluxo trifásico desequilibrado, tensão horária, sequências negativa e zero, e a contribuição de curto dos inversores — que exige dado de fabricante ausente do cadastro. |
| 🟡 | **Cena e terreno avançados** | KML ancorado no local do projeto e nuvem XYZ geram TIN por Delaunay. O relevo posiciona fileiras/obstáculos, bloqueia o feixe e ajusta a geometria de sombra dos trackers por declividade transversal local. POA/energia continuam orientadas por campo; faltam contornos/furos KML, LiDAR, reflexões, efeitos de borda e visão difusa espacial. |
| 🟡 | **Module Layout de fabricante** | `Module Layout 1.0` recebe mapa de fabricante ou infere grades 60/72/120/132/144, resolve células, full-cell/half-cut, caminhos paralelos, diodos compartilhados, thin shadows, ARev/BRev, Zener e triagem térmica Rth·P, inclusive no motor anual. Faltam ampliar o catálogo com mapas licenciados/revisados, validar termicamente contra ensaios e modelar CFD/difusa traseira por célula. |
| 🟡 | **Otimização completa** | A Simulação Avançada executa o motor físico de 8.760 h em cada candidato e oferece busca coordenada rápida ou busca global limitada sobre potência instalável pela área, orientação, relação CC/CA por banco de inversores, limite de exportação e bateria. O modo global monta as combinações, enumera toda a grade quando ela cabe no orçamento e, quando necessário, preserva configurações simples e distribui deterministicamente o restante entre interações multidimensionais; tamanho do espaço, orçamento, cobertura e truncamento ficam no resultado. A restrição geométrica elimina candidatos inviáveis antes do motor horário. Para VPL/LCOE, preços marginais temporários ajustam o CAPEX-base por diferença de módulos, estrutura, inversores e bateria. Faltam otimização contínua para provar o ótimo fora da grade, custos por escala e reposições dependentes do dimensionamento. |
| 🟡 | **Bateria avançada** | Fadiga eletroquímica por lei de Wöhler com acúmulo de Miner, k por química, entregue no resultado da simulação. Falta modelo térmico, curvas por fabricante, garantia e substituições no fluxo de caixa. |
| 🟡 | **Interoperabilidade PVsyst** | PAN/OND e CSV são aceitos, existe pacote de projeto próprio e o importador defensivo já abre `.PRJ` textual (6.40+) com prévia, local, meteo, albedo, temperaturas e agrupamento de variantes `.VCi` sem sobrescrever projetos. Como o formato interno de variantes não tem contrato público, seus parâmetros técnicos continuam pendentes de mapeamento contra amostras reais licenciadas. Faltam exportar `.PRJ`/`.VCi` e oferecer API ou CLI pública de simulação. |
| 🟡 | **Resultados horários persistentes** | `PVBR Hourly Trace Codec 1.0` grava a trilha completa em formato colunar Float64 no IndexedDB: 2,48 MB por variante-ano, contra mais de 4 MB em JSON, sem perda de precisão — a soma relida reproduz a energia anual exatamente. A gravação é automática ao concluir a simulação, com teto de 10 variantes por projeto e poda da mais antiga. A comparação hora a hora lê duas trilhas guardadas e ordena os estágios pela diferença absoluta, apontando a pior hora de cada um, sem rodar o motor. A decodificação RECUSA quando o codec ou a lista de campos difere, porque formato colunar desloca colunas em silêncio. Cinco limitações declaradas na tela. Falta persistir entre dispositivos (hoje a trilha vive no navegador e o navegador pode despejá-la sob pressão de disco) e comparar variantes de projetos diferentes. |

## P2 — produto completo

| | Função | Situação |
|---|---|---|
| ⬜ | **Operação e manutenção** | Falta integração SCADA e medidores, alarmes, detecção de falhas, PR contratual e reconciliação automática. |
| 🟡 | **Finanças brasileiras completas** | `PVBR Brazilian Tax 1.0` traz Lucro Real, Presumido, Simples e pessoa física; depreciação linear e acelerada com escudo fiscal; compensação de prejuízo com a trava de 30%; PIS/COFINS cumulativo e não cumulativo; linhas BNDES/FINAME compostas por funding e spreads, com indexação IPCA por Fisher; base monetária nominal ou real declarada; e quatro modelos de contratação que decidem se a entrada é receita tributável ou custo evitado. Nove limitações declaradas na tela. `PVBR Brazilian ICMS 1.0` acrescenta o ICMS estadual sobre a energia compensada: cálculo por dentro nas duas bases de tarifa, isenção do Convênio 16/2015 por declaração, incidência sobre o Fio B como opção, tabela das 27 UFs datada que avisa quando não foi conferida na fatura, e conferência contra o teto da LC 194/2022. Oito limitações declaradas. Falta crédito de ICMS para quem o apura, créditos de PIS/COFINS no não cumulativo, apuração trimestral e as tabelas de anexo e faixa do Simples. |
| 🟡 | **Configurações profissionais** | A área existe e é alcançável. Marca (nome, logotipo e rodapé) substitui a identificação cravada no cabeçalho e no rodapé de todas as páginas do relatório; padrões de relatório (empresa, preparado por, revisado por, prefixo do número, revisão e as quatro políticas de seção) alimentam documentos NOVOS sem sobrescrever o que já foi salvo; moeda, idioma dos números e casas decimais governam a formatação, antes presa em pt-BR/BRL. Cada seção mostra a prévia do efeito ao lado do campo, e cinco limitações são declaradas na tela. NÃO há seletor de sistema de unidades, por decisão declarada: o produto é métrico de ponta a ponta e nenhum cálculo leria a preferência. Falta modelos de documento (capas e seções alternativas) e sincronização entre dispositivos — hoje as configurações vivem no navegador. |

## O que não se fecha programando

Três itens acima dependem de **dado ou licença**, não de código:

- **casos de paridade PVsyst** — exigem licença e revisão independente;
- **fontes climáticas comerciais** — exigem contrato;
- **catálogo certificado amplo** — exige coleta contínua de PAN/OND e curadoria.

Registrar isso evita que voltem à lista como se fossem trabalho de implementação
parado.
