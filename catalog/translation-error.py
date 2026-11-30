"""Mede o custo real da traducao De Soto -> forma PVsyst.

O portao de Pmax no STC nao mede nada: os parametros do CEC sao ajustados para
reproduzir o catalogo naquele ponto, e as duas formulacoes coincidem ali por
construcao. As duas aproximacoes declaradas — o shunt contra irradiancia e a
ausencia de muGamma — so aparecem LONGE do STC.

Este script compara, num ponto a ponto de irradiancia e temperatura, o que o
pvlib devolve com os parametros nativos do De Soto contra o que o motor do PVBR
devolve com os parametros traduzidos. A diferenca e o preco da traducao, e vai
declarada no proprio catalogo.

Uso:
    .venv/Scripts/python catalog/translation-error.py
"""

import json
import subprocess
import sys

SAMPLE = 400
GRID = [
    (1000, 25),
    (1000, 55),
    (800, 45),
    (500, 25),
    (500, 45),
    (200, 20),
    (200, 45),
    (100, 20),
]


def main():
    try:
        import pvlib
    except ImportError:
        sys.exit("pvlib nao encontrado; use o ambiente isolado.")

    table = pvlib.pvsystem.retrieve_sam("CECMod")
    with open("catalog/cec-candidates.json", encoding="utf-8") as handle:
        candidates = json.load(handle)["modules"]

    # Amostra espalhada por toda a lista, nao so pelo comeco.
    step = max(1, len(candidates) // SAMPLE)
    sample = candidates[::step][:SAMPLE]

    # Reencontra a chave original do CEC para pedir a resposta ao pvlib.
    by_slug = {}
    for key in table.columns:
        slug = "cec-" + "".join(
            character.lower() if character.isalnum() else "-" for character in key
        )
        while "--" in slug:
            slug = slug.replace("--", "-")
        by_slug[slug.strip("-")[:96]] = key

    cases = []
    reference = []
    for module in sample:
        key = by_slug.get(module["id"])
        if key is None:
            continue
        record = table[key]
        for irradiance, temperature in GRID:
            parameters = pvlib.pvsystem.calcparams_desoto(
                effective_irradiance=irradiance,
                temp_cell=temperature,
                alpha_sc=float(record["alpha_sc"]),
                a_ref=float(record["a_ref"]),
                I_L_ref=float(record["I_L_ref"]),
                I_o_ref=float(record["I_o_ref"]),
                R_sh_ref=float(record["R_sh_ref"]),
                R_s=float(record["R_s"]),
            )
            solved = pvlib.pvsystem.singlediode(*parameters, method="lambertw")
            cases.append(
                {
                    "id": module["id"],
                    "irradianceWm2": irradiance,
                    "cellTemperatureC": temperature,
                }
            )
            reference.append(float(solved["p_mp"]))

    with open("catalog/translation-cases.json", "w", encoding="utf-8") as handle:
        json.dump({"cases": cases}, handle, separators=(",", ":"))

    completed = subprocess.run(
        ["node", "catalog/translation-answer.mjs"],
        capture_output=True,
        text=True,
        check=False,
    )
    if completed.returncode != 0:
        sys.exit("node falhou:\n" + completed.stdout + completed.stderr)
    mine = json.loads(completed.stdout)["powers"]

    by_point = {}
    for case, theirs, ours in zip(cases, reference, mine):
        if theirs <= 0 or ours is None:
            continue
        error = abs(ours - theirs) / theirs
        key = (case["irradianceWm2"], case["cellTemperatureC"])
        by_point.setdefault(key, []).append(error)

    print("modulos amostrados:", len(sample))
    print()
    print("  G      T     n     mediana      p95      maximo")
    overall = []
    for (irradiance, temperature), errors in sorted(by_point.items(), reverse=True):
        errors.sort()
        overall.extend(errors)
        median = errors[len(errors) // 2] * 100
        p95 = errors[int(0.95 * (len(errors) - 1))] * 100
        worst = errors[-1] * 100
        print(
            f"{irradiance:5}  {temperature:3}  {len(errors):5}"
            f"  {median:8.3f}% {p95:8.3f}% {worst:9.3f}%"
        )
    overall.sort()
    print()
    print(f"geral: mediana {overall[len(overall)//2]*100:.3f}%"
          f" · p95 {overall[int(0.95*(len(overall)-1))]*100:.3f}%"
          f" · maximo {overall[-1]*100:.3f}%")


if __name__ == "__main__":
    main()
