"""Extrai a base publica de inversores do CEC para o formato do PVBR.

A lista da California Energy Commission e distribuida no NREL SAM e no pvlib,
e traz 3.264 inversores com os coeficientes do modelo Sandia (King et al.,
SAND2007-5036). Diferente dos modulos, aqui NAO ha traducao: o motor avalia a
mesma expressao com os mesmos coeficientes, entao o resultado e identico ao do
pvlib ate o erro de ponto flutuante. O que existe e AUSENCIA.

O CEC publica o ensaio eletrico, nao a folha de dados. Cinco campos que o PVBR
exige de um inversor utilizavel simplesmente nao estao la:

  - topologia (mono ou trifasico);
  - potencia CC maxima recomendada, para o aviso de sobredimensionamento;
  - numero de MPPTs;
  - entradas por MPPT;
  - corrente de curto-circuito admissivel por MPPT.

Nenhum deles e chutado. `Pdco` NAO vira potencia CC maxima: e a potencia CC que
produz a nominal CA, cerca de 1,03 vezes a nominal, enquanto o campo do PVBR
guarda o limite de sobredimensionamento, que os inversores de referencia
trazem em 1,5 vezes. Trocar um pelo outro faria todo projeto brasileiro, onde
1,3 a 1,5 e pratica corrente, disparar um aviso falso permanente.

Por isso todo registro sai com `status: "review"`: o inversor traz a curva, que
e a parte que nao se obtem sem ensaio, e espera cinco numeros que estao na
primeira pagina de qualquer folha de dados.

A base tambem e majoritariamente norte-americana: 240, 208, 480 e 277 V, contra
os 127, 220 e 380 do Brasil. A tensao vai gravada em cada registro como fato,
sem nenhum juizo de compatibilidade em cima dela — o dado nao sustenta esse
juizo. Uma tentativa anterior de marcar "compativel com a rede brasileira" pela
faixa de +-6 % da PRODIST classificou 927 inversores de 208 V como brasileiros,
porque confundiu regulacao de tensao da rede com tensao nominal de produto. Sao
coisas diferentes, e a homologacao americana nao determina em que tensao o
fabricante vende o mesmo equipamento aqui.

Uso, sempre em ambiente isolado (o Python 3.14 desta maquina esta com o
_socket quebrado; 3.13 funciona):

    py -3.13 -m venv .venv
    .venv/Scripts/pip install pvlib
    .venv/Scripts/python catalog/build-cec-inverters.py

Depois valide a extracao contra o pvlib:

    node catalog/validate-cec-inverters.mjs
"""

import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
OUTPUT = ROOT / "app" / "catalog" / "cec-inverters.data.ts"

APPROXIMATIONS = [
    "A tensao CA de cada registro e a da homologacao no mercado americano, "
    "onde 240, 208, 480 e 277 V dominam. Ela NAO diz que o equipamento so "
    "existe nessa tensao: o mesmo inversor costuma ser vendido em 220 ou 380 V "
    "no Brasil, e os coeficientes Sandia descrevem a conversao no lado CC, que "
    "praticamente nao muda com a tensao da rede. Confira a tensao na folha de "
    "dados do modelo vendido aqui antes de especificar.",
    "Os coeficientes Sandia sao usados sem conversao: o motor avalia a mesma "
    "expressao do CEC, e o resultado coincide com o pvlib ate o ponto flutuante.",
    "Eficiencia nominal derivada de Paco/Pdco; eficiencia maxima obtida "
    "varrendo a propria curva na tensao de referencia Vdco.",
    "Topologia, potencia CC maxima, numero de MPPTs, entradas por MPPT e "
    "corrente de curto por MPPT nao existem na base do CEC e ficam ausentes; "
    "todo registro nasce em revisao ate que sejam preenchidos.",
    "Fabricante e separado do modelo pelo delimitador `__` da propria chave, "
    "presente nas 3.264; o CEC nao publica o campo em separado.",
]


# Sufixo de tensao CA: digitos seguidos de V, como `__240V_`. O `V` sozinho nao
# basta como sinal — `Ideal_Power_Inc___30PV` termina em V e e nome de modelo.
VOLTAGE_SUFFIX = re.compile(r"^\d+(?:[._]\d+)?V$", re.IGNORECASE)


def tidy(part):
    return re.sub(r"\s+", " ", part.replace("_", " ")).strip()


def split_manufacturer(key):
    """Separa fabricante e modelo pelo delimitador da propria chave.

    Aqui NAO se usa a analise de ramificacao que o catalogo de modulos precisa.
    A razao e estrutural: nos modulos so um quarto das chaves traz `__`, entao
    o corte tem de ser inferido; nos inversores todas as 3.264 trazem, e o
    delimitador e o proprio dado publicado.

    Corridas de tres ou mais sublinhados vem de pontuacao no nome da empresa —
    "Co., Ltd." vira `Co___Ltd`. Por isso o fabricante e tudo menos o ultimo
    campo, e nao apenas o primeiro: cortar no primeiro `__` deixaria a Jinko
    como "Jinko Solar Co" e jogaria "Ltd" para dentro do modelo.

    A ramificacao, aplicada aqui, partia ABB em "ABB" e "ABB PVI" e reduzia
    "i-Energy" a "i", porque o desempate por prefixo mais curto morde quando a
    empresa tem um produto so.
    """
    parts = [part for part in re.split(r"_{2,}", strip_voltage_suffix(key)) if part]
    if len(parts) < 2:
        return tidy(key), tidy(key)
    return tidy(" ".join(parts[:-1])), tidy(parts[-1])


def strip_voltage_suffix(key):
    head = key.rsplit("__", 1)
    if len(head) == 2 and VOLTAGE_SUFFIX.match(head[1].strip("_")):
        return head[0]
    return key


def sandia_ac_power_w(pdc_w, vdc_v, p):
    """Mesma expressao do motor e do pvlib, para derivar a eficiencia maxima."""
    offset = vdc_v - p["Vdco"]
    a = p["Pdco"] * (1 + p["C1"] * offset)
    b = p["Pso"] * (1 + p["C2"] * offset)
    c = p["C0"] * (1 + p["C3"] * offset)
    if not a > b or pdc_w <= b:
        return 0.0
    headroom = a - b
    excess = pdc_w - b
    output = (p["Paco"] / headroom - c * headroom) * excess + c * excess * excess
    if not math.isfinite(output) or output <= 0:
        return 0.0
    return min(p["Paco"], output)


def peak_efficiency_percent(p):
    """Varre a curva na tensao de referencia e devolve o melhor rendimento.

    Passo fino de proposito: o pico do modelo Sandia fica tipicamente entre 30 %
    e 60 % da carga, e um passo grosseiro erra o topo por decimos.
    """
    best = 0.0
    for step in range(1, 201):
        pdc = p["Pdco"] * step / 200
        pac = sandia_ac_power_w(pdc, p["Vdco"], p)
        if pdc > 0 and pac > 0:
            best = max(best, 100 * pac / pdc)
    return best


def main():
    try:
        import pvlib
    except ModuleNotFoundError:
        print(
            "pvlib nao encontrado. Crie o ambiente isolado descrito no topo "
            "deste arquivo antes de rodar.",
            file=sys.stderr,
        )
        return 1

    table = pvlib.pvsystem.retrieve_sam("CECInverter")
    keys = list(table.columns)
    index = {key: split_manufacturer(key) for key in keys}

    manufacturers = []
    manufacturer_ids = {}
    rows = []
    skipped = []

    for key in keys:
        column = table[key]
        try:
            p = {
                name: float(column[name])
                for name in ("Paco", "Pdco", "Vdco", "Pso", "C0", "C1", "C2", "C3", "Pnt")
            }
        except (TypeError, ValueError):
            skipped.append((key, "coeficiente nao numerico"))
            continue
        if any(not math.isfinite(value) for value in p.values()):
            skipped.append((key, "coeficiente nao finito"))
            continue
        # As mesmas guardas que o motor aplica: um conjunto que nao passa aqui
        # tambem seria recusado la, e entrar no arquivo so criaria um registro
        # que nunca funciona.
        if p["Paco"] <= 0 or p["Pdco"] <= 0 or p["Vdco"] <= 0 or p["Pso"] < 0:
            skipped.append((key, "parametro fora de faixa"))
            continue
        if p["Pdco"] <= p["Pso"]:
            skipped.append((key, "Pdco menor ou igual a Pso"))
            continue

        manufacturer, model = index[key]
        if manufacturer not in manufacturer_ids:
            manufacturer_ids[manufacturer] = len(manufacturers)
            manufacturers.append(manufacturer)

        def number(name, default=0.0):
            try:
                value = float(column[name])
            except (TypeError, ValueError):
                return default
            return value if math.isfinite(value) else default

        vac = number("Vac")
        nominal_efficiency = 100 * p["Paco"] / p["Pdco"]
        peak_efficiency = peak_efficiency_percent(p)
        if peak_efficiency <= 0 or peak_efficiency > 100:
            skipped.append((key, "eficiencia derivada fora de faixa"))
            continue

        rows.append(
            [
                manufacturer_ids[manufacturer],
                model,
                round(vac, 3),
                # Os nove parametros de Sandia entram sem arredondamento: sao
                # a fisica, nao campo de exibicao. Gravados com quatro casas,
                # o motor divergia do pvlib em 2e-7 relativo — desprezivel no
                # numero, mas e uma degradacao introduzida a toa, e transforma
                # "coincide" em "coincide quase".
                p["Paco"],
                p["Pdco"],
                p["Vdco"],
                p["Pso"],
                p["C0"],
                p["C1"],
                p["C2"],
                p["C3"],
                abs(p["Pnt"]),
                round(number("Vdcmax"), 3),
                round(number("Idcmax"), 4),
                round(number("Mppt_low"), 3),
                round(number("Mppt_high"), 3),
                round(nominal_efficiency, 4),
                round(peak_efficiency, 4),
                str(column.get("CEC_Type", "") or ""),
            ]
        )

    payload = {
        "generator": "catalog/build-cec-inverters.py",
        "columns": [
            "manufacturer",
            "model",
            "acVoltageV",
            "nominalAcPowerW",
            "nominalDcPowerW",
            "referenceDcVoltageV",
            "startPowerW",
            "c0",
            "c1",
            "c2",
            "c3",
            "nightTarePowerW",
            "maxDcVoltageV",
            "maxDcCurrentA",
            "mpptMinVoltageV",
            "mpptMaxVoltageV",
            "nominalEfficiencyPercent",
            "maxEfficiencyPercent",
            "cecType",
        ],
        "absentFields": [
            "topology",
            "maxDcPowerKw",
            "mpptCount",
            "inputPortsPerMppt",
            "maxShortCircuitCurrentPerMpptA",
        ],
        "approximations": APPROXIMATIONS,
        "manufacturers": manufacturers,
        "rows": rows,
    }

    # Emitido como modulo TypeScript, e nao como .json, por um motivo medido:
    # `import(... , { with: { type: "json" } })` e obrigatorio no Node e
    # QUEBRA no Vite, que reescreve o especificador e serve JavaScript. Em
    # producao o mesmo import aponta para um .json que nunca e emitido, e o
    # navegador leva 404. Um modulo comum carrega igual nos tres ambientes,
    # continua em chunk separado por ser importado dinamicamente, e dispensa
    # negociacao de tipo MIME.
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    body = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    OUTPUT.write_text(
        "\n".join(
            [
                "// Gerado por catalog/build-cec-inverters.py. Nao edite a mao.",
                "export default " + body + ";",
                "",
            ]
        ),
        encoding="utf-8",
    )

    print(f"inversores gravados: {len(rows)}")
    print(f"fabricantes: {len(manufacturers)}")
    print(f"descartados: {len(skipped)}")
    for key, reason in skipped[:10]:
        print(f"  {key}: {reason}")
    print(f"arquivo: {OUTPUT.relative_to(ROOT)} "
          f"({OUTPUT.stat().st_size / 1_000_000:.2f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
