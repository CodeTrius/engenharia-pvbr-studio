"""Traduz a lista publica de modulos do CEC para a forma deste motor.

A lista da California Energy Commission e distribuida no NREL SAM e no pvlib.
E dado publico e redistribuivel, e traz parametrizacao de um diodo — nao apenas
pontos de catalogo. E o caminho legitimo para sair de um punhado de modulos de
referencia para dezenas de milhares com fisica de verdade.

O que este script NAO faz: julgar se o modulo resulta coerente. Isso e feito em
`validate-cec.mjs`, que roda cada candidato no proprio solver do PVBR e descarta
o que nao reproduz o Pmax de catalogo. Um segundo criterio escrito em Python
poderia discordar do motor, e ai o catalogo mentiria.

Uso, sempre em ambiente isolado:

    python -m venv .venv
    .venv/Scripts/pip install pvlib
    .venv/Scripts/python catalog/build-cec.py
    node catalog/validate-cec.mjs
"""

import json
import math
import re
import sys

BOLTZMANN = 1.380649e-23
ELEMENTARY_CHARGE = 1.602176634e-19
REFERENCE_TEMPERATURE_K = 298.15

# Banda proibida por tecnologia. O CEC declara a tecnologia mas nao o Eg, e o
# solver precisa dele para a dependencia termica da corrente de saturacao.
ENERGY_GAP_EV = {
    "mono-c-si": 1.121,
    "multi-c-si": 1.121,
    "thin film": 1.5,
    "cdte": 1.5,
    "cigs": 1.15,
}

# Valor usual do PVsyst para a dependencia do shunt com a irradiancia.
DEFAULT_SHUNT_EXPONENT = 5.5

SHUNT_NOTE = (
    "Rp_0 ajustado para que a forma exponencial deste motor coincida com o Rsh "
    "proporcional a 1/G do De Soto a 200 W/m2; Rp_Exp fixo em 5,5. Fora desse "
    "ponto as duas formas divergem."
)


def slug(value):
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def tidy(part):
    return re.sub(r"\s+", " ", part.replace("_", " ")).strip()


def build_manufacturer_index(keys):
    """Descobre o fabricante de cada chave pelo ponto de maior ramificacao.

    O CEC nao publica campo de fabricante, e a chave nao tem delimitador
    confiavel: so um quarto usa `__`, e mesmo esse aparece por pontuacao no
    nome ("U.S. Solar" vira "U_S__Solar").

    O sinal que separa fabricante de modelo e a RAMIFICACAO. Um nome de
    fabricante e seguido por muitas continuacoes diferentes — as familias de
    produto — enquanto uma serie de modelo e seguida por poucas. Entao o corte
    fica onde o numero de continuacoes distintas e maior.

    Tomar simplesmente o prefixo mais longo que se repete fatiava a fabricante
    pela serie: "Trina Solar TSM" e "Trina Solar DC01A" viravam duas empresas.

    Isto e INFERENCIA sobre a chave, nao dado publicado, e vai declarado no
    catalogo.
    """
    continuations = {}
    for key in keys:
        parts = key.split("_")
        for size in range(1, len(parts)):
            continuations.setdefault(tuple(parts[:size]), set()).add(parts[size])

    index = {}
    for key in keys:
        parts = key.split("_")
        best_size = 1
        best_branching = -1
        # Empate resolvido pelo prefixo mais curto, que tende ao nome da empresa.
        for size in range(1, len(parts)):
            branching = len(continuations.get(tuple(parts[:size]), ()))
            if branching > best_branching:
                best_branching = branching
                best_size = size
        index[key] = (
            tidy("_".join(parts[:best_size])),
            tidy("_".join(parts[best_size:])) or tidy(key),
        )
    return index


def shunt_zero_ohm(r_sh_ref, exponent=DEFAULT_SHUNT_EXPONENT, match_ratio=0.2):
    """Traduz o shunt do De Soto para a forma deste motor.

    O De Soto usa Rsh(G) = Rsh_ref * (Gref / G), que diverge quando G tende a
    zero. Este motor usa Rsh(G) = base + (Rp_0 - base) * exp(-Rp_Exp * G/Gref),
    construida de modo que em G = Gref o valor seja exatamente Rsh_ref.

    Nao existe Rp_0 que reproduza uma hiperbole com uma exponencial. O que se
    pode fazer honestamente e casar as duas num ponto onde a diferenca importa —
    200 W/m2, faixa de baixa luz — e declarar que fora dali e aproximacao.
    """
    decay = math.exp(-exponent)
    decay_at_match = math.exp(-exponent * match_ratio)
    target = r_sh_ref / match_ratio
    numerator = target * (1 - decay) - r_sh_ref * (1 - decay_at_match)
    denominator = decay_at_match - decay
    if abs(denominator) < 1e-12:
        return r_sh_ref * 4
    rp_zero = numerator / denominator
    # Rp_0 e o shunt a irradiancia nula: tem de superar o de referencia, e um
    # teto evita que um Rsh_ref minusculo produza numero absurdo.
    return max(r_sh_ref * 1.5, min(rp_zero, r_sh_ref * 50))


def convert(key, record, names):
    technology = str(record["Technology"]).strip()
    cells = record["N_s"]
    if not (isinstance(cells, (int, float)) and cells > 0):
        return None, "N_s ausente"
    cells = int(cells)

    a_ref = float(record["a_ref"])
    if not math.isfinite(a_ref) or a_ref <= 0:
        return None, "a_ref invalido"

    # a_ref = n * Ns * k * T / q  ->  n = a_ref * q / (Ns * k * T)
    ideality = a_ref * ELEMENTARY_CHARGE / (cells * BOLTZMANN * REFERENCE_TEMPERATURE_K)
    if not 0.7 <= ideality <= 2.5:
        return None, "idealidade fora de faixa"

    isc = float(record["I_sc_ref"])
    voc = float(record["V_oc_ref"])
    imp = float(record["I_mp_ref"])
    vmp = float(record["V_mp_ref"])
    pmax = float(record["STC"])
    r_s = float(record["R_s"])
    r_sh = float(record["R_sh_ref"])
    photocurrent = float(record["I_L_ref"])
    saturation = float(record["I_o_ref"])
    numbers = (isc, voc, imp, vmp, pmax, r_s, r_sh, photocurrent, saturation)
    if not all(math.isfinite(value) for value in numbers):
        return None, "campo nao finito"
    if min(isc, voc, imp, vmp, pmax, r_sh, photocurrent, saturation) <= 0 or r_s < 0:
        return None, "campo nao positivo"

    # O CEC da alpha_sc em A/degC e beta_oc em V/degC; este motor usa %/degC.
    alpha_isc_percent = float(record["alpha_sc"]) / isc * 100
    beta_voc_percent = float(record["beta_oc"]) / voc * 100
    gamma_pmax_percent = float(record["gamma_r"])
    if not math.isfinite(gamma_pmax_percent):
        return None, "gamma_r ausente"

    # O CEC nao publica alpha_imp nem beta_vmp. A identidade
    # gamma_pmax = alpha_imp + beta_vmp mantem os tres coerentes entre si,
    # tomando alpha_imp igual a alpha_isc, que e a aproximacao usual.
    alpha_imp_percent = alpha_isc_percent
    beta_vmp_percent = gamma_pmax_percent - alpha_imp_percent

    manufacturer, model = names
    width = float(record["Width"])
    length = float(record["Length"])

    return {
        "id": ("cec-" + slug(key))[:96],
        "manufacturer": manufacturer,
        "model": model,
        "technology": technology,
        "pmaxW": round(pmax, 3),
        "vocV": round(voc, 4),
        "vmpV": round(vmp, 4),
        "iscA": round(isc, 4),
        "impA": round(imp, 4),
        "betaVocPercentC": round(beta_voc_percent, 5),
        "betaVmpPercentC": round(beta_vmp_percent, 5),
        "alphaIscPercentC": round(alpha_isc_percent, 5),
        "alphaImpPercentC": round(alpha_imp_percent, 5),
        "gammaPmaxPercentC": round(gamma_pmax_percent, 5),
        # O CEC nao publica a tensao maxima de sistema. Mil volts e o limite
        # conservador: subestimar restringe o dimensionamento, enquanto
        # superestimar aprovaria uma string insegura.
        "maxSystemVoltageV": 1000,
        "widthM": round(width, 4) if math.isfinite(width) and width > 0 else 1.0,
        "heightM": round(length, 4) if math.isfinite(length) and length > 0 else 1.6,
        "cellsInSeries": cells,
        "oneDiode": {
            "model": "crystalline-silicon",
            "seriesResistanceOhm": round(r_s, 6),
            "shuntResistanceRefOhm": round(r_sh, 4),
            "shuntResistanceZeroOhm": round(shunt_zero_ohm(r_sh), 4),
            "shuntExponent": DEFAULT_SHUNT_EXPONENT,
            "diodeQualityFactor": round(ideality, 6),
            "photocurrentRefA": round(photocurrent, 6),
            "saturationCurrentRefA": saturation,
            # O motor divide o gap pelo fator de idealidade no expoente da
            # corrente de saturacao; o De Soto nao divide. Multiplicar por `n`
            # aqui faz os dois expoentes coincidirem exatamente, em vez de
            # deixar uma discrepancia que so aparece com a celula quente — que
            # e a condicao brasileira normal.
            "energyGapEv": round(
                ENERGY_GAP_EV.get(technology.lower(), 1.121) * ideality, 6
            ),
            # O De Soto nao tem equivalente do muGamma; zero significa fator de
            # idealidade constante com a temperatura.
            "temperatureCoefficientDiodeQualityPercentC": 0,
        },
    }, None


def main():
    try:
        import pvlib
    except ImportError:
        sys.exit(
            "pvlib nao encontrado. Use um ambiente isolado: "
            "python -m venv .venv e depois .venv/Scripts/pip install pvlib"
        )

    table = pvlib.pvsystem.retrieve_sam("CECMod")
    names = build_manufacturer_index(list(table.columns))
    converted = []
    rejected = {}
    for key in table.columns:
        module, reason = convert(key, table[key], names[key])
        if module is None:
            rejected[reason] = rejected.get(reason, 0) + 1
            continue
        converted.append(module)

    payload = {
        "source": "cec",
        "generator": "PVBR CEC Import 1 (pvlib " + pvlib.__version__ + ")",
        "approximations": [
            SHUNT_NOTE,
            "temperatureCoefficientDiodeQualityPercentC = 0: o De Soto nao modela"
            " variacao termica do fator de idealidade.",
            "alphaImp tomado igual a alphaIsc, e betaVmp derivado pela identidade"
            " gamma = alphaImp + betaVmp; o CEC nao publica nenhum dos dois.",
            "maxSystemVoltageV = 1000 V: o CEC nao publica o limite, e subestimar"
            " restringe o dimensionamento em vez de aprovar string insegura.",
        ],
        "modules": converted,
    }
    with open("catalog/cec-candidates.json", "w", encoding="utf-8") as handle:
        json.dump(payload, handle, separators=(",", ":"), ensure_ascii=False)

    print("convertidos: " + str(len(converted)) + " de " + str(len(table.columns)))
    for reason, count in sorted(rejected.items(), key=lambda item: -item[1]):
        print("  rejeitado: " + reason + " - " + str(count))
    print("saida: catalog/cec-candidates.json")
    print("proximo passo: node catalog/validate-cec.mjs")


if __name__ == "__main__":
    main()
