export type ClimateSourceId =
  | "nasa-power"
  | "inmet"
  | "sonda"
  | "labren-atlas"
  | "cresesb-sundata"
  | "pvgis"
  | "nsrdb"
  | "era5";

export type ClimateSourceStatus =
  | "available"
  | "core-ready"
  | "reference-only"
  | "planned";

export type ClimateSourceIntegrationMode =
  | "direct-api"
  | "file-upload"
  | "external-reference";

export type ClimateSourceCommercialUse =
  | "generally-allowed-with-attribution"
  | "permission-required"
  | "terms-review-required";

export type ClimateSourceLink = {
  label: string;
  url: string;
};

export type ClimateSourceLicense = {
  label: string;
  commercialUse: ClimateSourceCommercialUse;
  notes: string;
  url?: string;
};

export type ClimateSourceVariables = {
  ghi: boolean | "varies";
  dni: boolean | "varies";
  dhi: boolean | "varies";
  airTemperature: boolean | "varies";
  windSpeed: boolean | "varies";
};

export type ClimateSourceDefinition = {
  id: ClimateSourceId;
  name: string;
  organization: string;
  status: ClimateSourceStatus;
  integrationModes: readonly ClimateSourceIntegrationMode[];
  coverage: string;
  temporalResolution: string;
  typicalMeteorologicalYear: boolean | "varies";
  variables: ClimateSourceVariables;
  officialLinks: readonly ClimateSourceLink[];
  license: ClimateSourceLicense;
  limitations: readonly string[];
  implementationNotes: readonly string[];
};

/**
 * Catálogo declarativo das fontes climáticas do PVBR Studio.
 *
 * `available` significa que o modo listado pode ser exposto pelo produto; não
 * significa que a fonte seja automaticamente adequada a estudos bancáveis.
 * `core-ready` indica parser e funções disponíveis, ainda sem interface ou
 * conector direto. Fontes `reference-only` não devem ser copiadas para o banco
 * do produto sem uma licença específica. Fontes `planned` ainda exigem
 * integração, revisão de termos e validação científica antes da oferta.
 */
export const CLIMATE_SOURCE_CATALOG = [
  {
    id: "nasa-power",
    name: "NASA POWER",
    organization: "NASA Langley Research Center",
    status: "available",
    integrationModes: ["direct-api"],
    coverage: "Global",
    temporalResolution: "Horária e agregações diárias/mensais",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: true,
      dni: true,
      dhi: true,
      airTemperature: true,
      windSpeed: true,
    },
    officialLinks: [
      { label: "Portal NASA POWER", url: "https://power.larc.nasa.gov/" },
      {
        label: "Documentação da API",
        url: "https://power.larc.nasa.gov/docs/services/api/",
      },
    ],
    license: {
      label: "Política aberta de dados da NASA",
      commercialUse: "generally-allowed-with-attribution",
      notes:
        "Manter a atribuição, a versão da API e a data de obtenção; conferir a política vigente antes de redistribuir conjuntos derivados.",
      url: "https://www.earthdata.nasa.gov/engage/open-data-services-and-software/data-and-information-policy",
    },
    limitations: [
      "A série anual histórica não é, por si só, um ano meteorológico típico (TMY).",
      "A grade de radiação é espacialmente mais grosseira que uma medição local e não substitui campanha solarimétrica.",
      "Aptidão bancável depende de validação independente, período e finalidade do estudo.",
    ],
    implementationNotes: [
      "Integração direta já disponível com rastreabilidade de ano, coordenadas, versão e checksum.",
    ],
  },
  {
    id: "inmet",
    name: "INMET — estações automáticas",
    organization: "Instituto Nacional de Meteorologia",
    status: "available",
    integrationModes: ["file-upload", "external-reference"],
    coverage: "Brasil, por estação meteorológica",
    temporalResolution: "Horária nos arquivos anuais de estações automáticas",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: "varies",
      dni: false,
      dhi: false,
      airTemperature: true,
      windSpeed: true,
    },
    officialLinks: [
      {
        label: "Dados históricos anuais",
        url: "https://portal.inmet.gov.br/dadoshistoricos",
      },
      {
        label: "Catálogo de estações automáticas",
        url: "https://portal.inmet.gov.br/paginas/catalogoaut",
      },
      {
        label: "BDMEP",
        url: "https://portal.inmet.gov.br/servicos/bdmep-dados-historicos",
      },
    ],
    license: {
      label: "Dados públicos do INMET — termos vigentes devem ser conferidos",
      commercialUse: "terms-review-required",
      notes:
        "O produto deve apontar para a origem oficial e preservar a proveniência. Não presumir autorização para republicar em massa os arquivos do portal.",
      url: "https://portal.inmet.gov.br/",
    },
    limitations: [
      "Nem toda estação ou período possui radiação global; DNI e DHI não são fornecidas nos arquivos horários usuais.",
      "Lacunas, duplicatas, falhas de sensor e mudanças de estação precisam ser avaliadas antes da simulação.",
      "Ano histórico de estação não equivale automaticamente a TMY e não deve ser preenchido silenciosamente.",
      "A radiação global é publicada como energia horária em kJ/m² e requer conversão explícita para potência média em W/m².",
    ],
    implementationNotes: [
      "Importar arquivo oficial enviado pelo usuário, mantendo metadados e número da linha de origem.",
      "Interpretar DATA + HORA UTC como fim do acumulado horário e deslocar 30 minutos para o centro do intervalo.",
    ],
  },
  {
    id: "sonda",
    name: "Rede SONDA",
    organization: "INPE / CPTEC",
    status: "available",
    integrationModes: ["file-upload", "external-reference"],
    coverage: "Estações solarimétricas selecionadas no Brasil",
    temporalResolution: "Varia por produto e estação",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: "varies",
      dni: "varies",
      dhi: "varies",
      airTemperature: "varies",
      windSpeed: "varies",
    },
    officialLinks: [
      { label: "Portal da Rede SONDA", url: "https://sonda.ccst.inpe.br/" },
    ],
    license: {
      label: "Termos e citação do INPE/SONDA",
      commercialUse: "terms-review-required",
      notes:
        "Conferir no produto baixado os termos, a citação e as regras de redistribuição aplicáveis à estação e ao período.",
      url: "https://sonda.ccst.inpe.br/",
    },
    limitations: [
      "Cobertura espacial limitada às estações disponíveis.",
      "Frequência, variáveis, controle de qualidade e convenção temporal variam entre produtos.",
      "O importador deve ser específico para o formato efetivamente baixado; não tratar qualquer CSV como SONDA validado.",
    ],
    implementationNotes: [
      "Oferecer upload com seleção explícita do formato/estação e link de referência ao portal oficial.",
    ],
  },
  {
    id: "labren-atlas",
    name: "Atlas Brasileiro de Energia Solar / LABREN",
    organization: "INPE / LABREN",
    status: "reference-only",
    integrationModes: ["external-reference"],
    coverage: "Brasil, grade aproximada de 0,1°",
    temporalResolution: "Médias climatológicas mensais e anual",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: true,
      dni: true,
      dhi: true,
      airTemperature: false,
      windSpeed: false,
    },
    officialLinks: [
      {
        label: "Atlas Brasileiro de Energia Solar 2017",
        url: "https://labren.ccst.inpe.br/atlas_2017.html",
      },
    ],
    license: {
      label: "Uso com citação; reprodução comercial da base exige autorização",
      commercialUse: "permission-required",
      notes:
        "O portal informa que a base completa não pode ser copiada ou reproduzida para uso comercial sem autorização expressa do INPE. Pode servir como entrada/referência de análises com a devida citação, conforme os termos publicados.",
      url: "https://labren.ccst.inpe.br/atlas_2017.html",
    },
    limitations: [
      "Valores mensais não formam uma série horária e não podem ser apresentados como TMY.",
      "Não incorporar nem redistribuir a base completa no catálogo comercial sem autorização expressa.",
      "Útil para triagem e comparação climatológica, não para substituir uma fonte horária validada.",
    ],
    implementationNotes: [
      "Manter como referência externa e permitir que o usuário registre valores/citação sem copiar a base integral.",
    ],
  },
  {
    id: "cresesb-sundata",
    name: "CRESESB SunData",
    organization: "CEPEL / CRESESB",
    status: "reference-only",
    integrationModes: ["external-reference"],
    coverage: "Brasil, consulta por coordenadas",
    temporalResolution: "Médias mensais de irradiação solar",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: true,
      dni: false,
      dhi: false,
      airTemperature: false,
      windSpeed: false,
    },
    officialLinks: [
      {
        label: "SunData",
        url: "https://cresesb.cepel.br/index.php?section=sundata",
      },
    ],
    license: {
      label: "Termos e fontes do CRESESB devem ser conferidos",
      commercialUse: "terms-review-required",
      notes:
        "Preservar a citação da base subjacente e conferir as condições vigentes antes de automatizar coleta ou redistribuição.",
      url: "https://cresesb.cepel.br/index.php?section=sundata",
    },
    limitations: [
      "Resultados mensais de consulta não constituem uma série horária.",
      "Não usar diretamente como TMY ou para fechamento horário de energia sem um método adicional documentado e validado.",
    ],
    implementationNotes: [
      "Exibir como referência brasileira para conferência cruzada do recurso solar.",
    ],
  },
  {
    id: "pvgis",
    name: "PVGIS",
    organization: "European Commission Joint Research Centre",
    status: "available",
    integrationModes: ["direct-api", "external-reference"],
    coverage: "Global, conforme a base selecionada no PVGIS",
    temporalResolution: "Horária, mensal e TMY, conforme o endpoint",
    typicalMeteorologicalYear: true,
    variables: {
      ghi: true,
      dni: true,
      dhi: true,
      airTemperature: true,
      windSpeed: true,
    },
    officialLinks: [
      { label: "PVGIS", url: "https://re.jrc.ec.europa.eu/pvg_tools/en/" },
      {
        label: "API não interativa",
        url: "https://joint-research-centre.ec.europa.eu/photovoltaic-geographical-information-system-pvgis/getting-started-pvgis/api-non-interactive-service_en",
      },
    ],
    license: {
      label: "Aviso legal e política de reutilização da Comissão Europeia",
      commercialUse: "terms-review-required",
      notes:
        "Registrar base, versão, horizonte, período e parâmetros; conferir aviso legal e atribuição vigentes antes da integração pública.",
      url: "https://commission.europa.eu/legal-notice_en",
    },
    limitations: [
      "Resultados mudam conforme a base radiométrica, versão, horizonte e método selecionados.",
      "A integração deve guardar a resposta original e todos os parâmetros para reprodutibilidade.",
    ],
    implementationNotes: [
      "Ativo: endpoint TMY com parser normalizado, checksum da resposta e validação de cobertura brasileira.",
    ],
  },
  {
    id: "nsrdb",
    name: "NSRDB",
    organization: "National Laboratory of the Rockies (NLR)",
    status: "core-ready",
    integrationModes: ["file-upload", "external-reference"],
    coverage: "Américas e outras regiões conforme o produto",
    temporalResolution: "Sub-horária ou horária, conforme o produto",
    typicalMeteorologicalYear: "varies",
    variables: {
      ghi: true,
      dni: true,
      dhi: true,
      airTemperature: true,
      windSpeed: true,
    },
    officialLinks: [
      { label: "NSRDB", url: "https://nsrdb.nlr.gov/" },
      {
        label: "APIs do NLR",
        url: "https://developer.nlr.gov/docs/solar/nsrdb/",
      },
    ],
    license: {
      label: "Termos do NLR/NSRDB e do produto selecionado",
      commercialUse: "terms-review-required",
      notes:
        "Atribuição, chave de API, limites de uso e licença podem depender do conjunto de dados escolhido.",
      url: "https://developer.nlr.gov/terms/",
    },
    limitations: [
      "Cobertura e disponibilidade histórica dependem do produto NSRDB.",
      "Exige chave de API, e-mail cadastrado e observância de limites de requisição.",
    ],
    implementationNotes: [
      "Parser puro do CSV NSRDB pronto; o conector GOES Aggregated PSM v4 ainda deve manter chave e e-mail somente no servidor e preservar a resposta original.",
    ],
  },
  {
    id: "era5",
    name: "ERA5",
    organization: "Copernicus Climate Change Service / ECMWF",
    status: "core-ready",
    integrationModes: ["file-upload", "external-reference"],
    coverage: "Global",
    temporalResolution: "Horária",
    typicalMeteorologicalYear: false,
    variables: {
      ghi: "varies",
      dni: false,
      dhi: false,
      airTemperature: true,
      windSpeed: true,
    },
    officialLinks: [
      {
        label: "ERA5 single levels",
        url: "https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels",
      },
      {
        label: "Licenças do Copernicus Climate Data Store",
        url: "https://cds.climate.copernicus.eu/licences",
      },
    ],
    license: {
      label: "Licença aplicável do Copernicus Climate Data Store",
      commercialUse: "generally-allowed-with-attribution",
      notes:
        "Aceitar e registrar a licença específica do conjunto; manter a atribuição exigida e não presumir que todos os produtos do CDS tenham termos idênticos.",
      url: "https://cds.climate.copernicus.eu/licences",
    },
    limitations: [
      "Radiação é fornecida como energia acumulada e exige tratamento correto de unidade e janela temporal.",
      "Reanálise tem resolução espacial e incerteza próprias; não substitui observação local.",
      "Não fornece diretamente todas as componentes radiométricas necessárias sem processamento adicional validado.",
    ],
    implementationNotes: [
      "Normalizador puro de pontos horários decodificados pronto; a extração GRIB/NetCDF continua como processamento assíncrono, com rastreabilidade do request e do arquivo bruto.",
    ],
  },
] as const satisfies readonly ClimateSourceDefinition[];

export function getClimateSource(
  id: ClimateSourceId,
): (typeof CLIMATE_SOURCE_CATALOG)[number] {
  const source = CLIMATE_SOURCE_CATALOG.find((candidate) => candidate.id === id);
  if (!source) {
    // O tipo fechado torna este ramo inalcançável para chamadas TypeScript
    // corretas, mas mantém uma falha clara para dados externos em runtime.
    throw new Error(`Fonte climática desconhecida: ${id}.`);
  }
  return source;
}

export function listClimateSourcesByStatus(status: ClimateSourceStatus) {
  return CLIMATE_SOURCE_CATALOG.filter((source) => source.status === status);
}
