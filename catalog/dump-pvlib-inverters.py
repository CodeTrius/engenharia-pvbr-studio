"""Gera a referencia do pvlib para validar a base extraida de inversores.

O ponto deste arquivo e conferir DUAS coisas de uma vez:

  - a extracao (catalog/build-cec-inverters.py leu a coluna certa, na unidade
    certa, sem perder precisao no arredondamento);
  - o modelo (app/electrical.ts avalia a expressao de Sandia como o pvlib).

Por isso a referencia nao e uma amostra solta do pvlib: cada caso sai do
arquivo JA extraido, com os coeficientes que o PVBR vai usar de verdade, e a
potencia CA calculada pelo pvlib com os coeficientes ORIGINAIS da base. Se o
extrator tiver truncado um expoente ou trocado C2 por C3, os dois lados
divergem — o que uma amostra tirada direto do pvlib nao pegaria.

A varredura e deliberadamente ruim para o modelo. Carga de 2 % a 115 % e
tensao de 0,7 a 1,4 vezes a de referencia, incluindo regiao onde o polinomio
nao e fisico: foi medir longe do ponto nominal que revelou o erro de 17 % no
catalogo de modulos, depois de o portao no STC ter dado 100 % de acerto.

Uso:
    py -3.13 catalog/dump-pvlib-inverters.py <saida.json> [amostra]
    node catalog/validate-cec-inverters.mjs <saida.json>
"""

import json
import math
import random
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
EXTRACTED = ROOT / "app" / "catalog" / "cec-inverters.data.ts"

LOAD_FRACTIONS = (0.02, 0.05, 0.1, 0.2, 0.35, 0.5, 0.75, 0.9, 1.0, 1.15)
VOLTAGE_MULTIPLIERS = (0.7, 0.85, 1.0, 1.2, 1.4)


def tidy(part):
    return re.sub(r"\s+", " ", part.replace("_", " ")).strip()


def main():
    if len(sys.argv) < 2:
        print("informe o arquivo de saida", file=sys.stderr)
        return 1
    output = Path(sys.argv[1])
    sample_size = int(sys.argv[2]) if len(sys.argv) > 2 else 300

    try:
        import pvlib
    except ModuleNotFoundError:
        print("pvlib nao encontrado; veja o cabecalho de build-cec-inverters.py",
              file=sys.stderr)
        return 1

    if not EXTRACTED.exists():
        print(f"{EXTRACTED} nao existe; rode build-cec-inverters.py antes",
              file=sys.stderr)
        return 1

    # O arquivo e um modulo TypeScript com `export default <json>;`. Ler o
    # JSON de dentro dele mantem UMA fonte: conferir uma copia .json separada
    # validaria um arquivo que a aplicacao nao carrega.
    source = EXTRACTED.read_text(encoding="utf-8")
    start = source.index("export default ") + len("export default ")
    extracted = json.loads(source[start:].rstrip().rstrip(";"))
    columns = {name: position for position, name in enumerate(extracted["columns"])}
    manufacturers = extracted["manufacturers"]

    table = pvlib.pvsystem.retrieve_sam("CECInverter")

    # Indexa a base original por (fabricante, modelo, tensao) reconstruindo os
    # mesmos campos que o extrator gravou, para casar as duas pontas.
    sys.path.insert(0, str(Path(__file__).parent))
    import importlib.util

    spec = importlib.util.spec_from_file_location(
        "cec_inverter_builder", Path(__file__).with_name("build-cec-inverters.py")
    )
    builder = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(builder)

    original = {}
    for key in table.columns:
        manufacturer, model = builder.split_manufacturer(key)
        try:
            vac = float(table[key]["Vac"])
        except (TypeError, ValueError):
            vac = 0.0
        if not math.isfinite(vac):
            vac = 0.0
        original[(manufacturer, model, round(vac, 3))] = key

    random.seed(11)
    rows = extracted["rows"]
    chosen = random.sample(rows, min(sample_size, len(rows)))

    cases = []
    unmatched = 0
    for row in chosen:
        manufacturer = manufacturers[int(row[columns["manufacturer"]])]
        model = str(row[columns["model"]])
        vac = round(float(row[columns["acVoltageV"]]), 3)
        key = original.get((manufacturer, model, vac))
        if key is None:
            unmatched += 1
            continue
        column = table[key]

        # Coeficientes COMO O PVBR OS GRAVOU: e a extracao que esta sob teste.
        params = {
            "Paco": float(row[columns["nominalAcPowerW"]]),
            "Pdco": float(row[columns["nominalDcPowerW"]]),
            "Vdco": float(row[columns["referenceDcVoltageV"]]),
            "Pso": float(row[columns["startPowerW"]]),
            "C0": float(row[columns["c0"]]),
            "C1": float(row[columns["c1"]]),
            "C2": float(row[columns["c2"]]),
            "C3": float(row[columns["c3"]]),
            "Pnt": float(row[columns["nightTarePowerW"]]),
        }

        points = []
        for fraction in LOAD_FRACTIONS:
            for multiplier in VOLTAGE_MULTIPLIERS:
                dc_power = float(column["Pdco"]) * fraction
                dc_voltage = float(column["Vdco"]) * multiplier
                # pvlib com os parametros ORIGINAIS, nao com os extraidos.
                ac_power = float(pvlib.inverter.sandia(dc_voltage, dc_power, column))
                points.append([dc_power, dc_voltage, ac_power])

        cases.append(
            {
                "name": f"{manufacturer} {model} {vac:g}V",
                "key": key,
                "params": params,
                "points": points,
            }
        )

    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(cases), encoding="utf-8")
    print(f"casos: {len(cases)}")
    print(f"pontos por caso: {len(LOAD_FRACTIONS) * len(VOLTAGE_MULTIPLIERS)}")
    print(f"sem correspondencia na base original: {unmatched}")
    print(f"arquivo: {output}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
