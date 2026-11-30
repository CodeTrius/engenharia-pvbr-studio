"""Regenera pvlib-reference.json, a referencia independente da suite.

Executa o dump de casos no motor do PVBR, pergunta a resposta ao pvlib e grava
o fixture. Nenhum resultado do PVBR entra no arquivo: quem confere e o teste
tests/pvlib-regression.test.mjs.

    python -m venv .venv
    .venv/Scripts/pip install pvlib      # ou .venv/bin/pip no POSIX
    .venv/Scripts/python tests/pvlib/build-fixture.py
"""

import datetime
import numpy
import json
import pathlib
import subprocess
import sys

import pandas as pd
import pvlib
from pvlib.irradiance import get_ground_diffuse, get_sky_diffuse
from pvlib.pvsystem import singlediode
from pvlib.solarposition import spa_python
from pvlib.temperature import faiman
from pvlib.bifacial.infinite_sheds import get_irradiance
from pvlib.iam import physical as iam_physical
from pvlib.tracking import singleaxis

HERE = pathlib.Path(__file__).resolve().parent
REPO = HERE.parent.parent

MODEL_MAP = {
    "isotropic": "isotropic",
    "hay-davies": "haydavies",
    "perez-ineichen": "perez",
}


def dump_cases():
    result = subprocess.run(
        ["node", str(HERE / "dump-cases.mjs")],
        capture_output=True,
        cwd=REPO,
    )
    if result.returncode != 0:
        sys.exit(f"falha ao executar dump-cases.mjs:\n{result.stderr.decode()}")
    return json.loads(result.stdout)


def main():
    cases = dump_cases()

    one_diode = []
    for case in cases["oneDiode"]:
        p = case["parameters"]
        ref = singlediode(
            photocurrent=p["photocurrentA"],
            saturation_current=p["saturationCurrentA"],
            resistance_series=p["seriesResistanceOhm"],
            resistance_shunt=p["shuntResistanceOhm"],
            nNsVth=p["thermalVoltageV"],
            method="lambertw",
        )
        one_diode.append(
            {
                **case,
                "pvlib": {
                    "mppVoltageV": float(ref["v_mp"]),
                    "mppCurrentA": float(ref["i_mp"]),
                    "mppPowerW": float(ref["p_mp"]),
                    "openCircuitVoltageV": float(ref["v_oc"]),
                },
            }
        )

    transposition = []
    for case in cases["transposition"]:
        i = case["input"]
        sky = get_sky_diffuse(
            surface_tilt=i["surfaceTiltDeg"],
            surface_azimuth=i["surfaceAzimuthDeg"],
            solar_zenith=i["solarZenithDeg"],
            solar_azimuth=i["solarAzimuthDeg"],
            dni=i["dniWm2"],
            ghi=i["ghiWm2"],
            dhi=i["dhiWm2"],
            dni_extra=case["extraterrestrialDniWm2"],
            airmass=case["relativeAirMass"],
            model=MODEL_MAP[case["model"]],
        )
        ground = get_ground_diffuse(
            surface_tilt=i["surfaceTiltDeg"],
            ghi=i["ghiWm2"],
            albedo=i["groundAlbedo"],
        )
        transposition.append(
            {
                **case,
                "pvlib": {
                    "poaSkyDiffuseWm2": float(sky),
                    "groundReflectedWm2": float(ground),
                },
            }
        )

    year = cases["solarPositionYear"]
    solar_position = []
    for case in cases["solarPosition"]:
        stamp = pd.Timestamp(year=year, month=1, day=1, hour=0) + pd.Timedelta(
            days=case["dayNumber"] - 1, hours=case["localHour"]
        )
        stamp = stamp.tz_localize(
            datetime.timezone(datetime.timedelta(hours=case["timeZone"]))
        )
        ref = spa_python(
            pd.DatetimeIndex([stamp]),
            latitude=case["latitudeDeg"],
            longitude=case["longitudeDeg"],
        )
        solar_position.append(
            {
                **case,
                "pvlib": {
                    # zenite geometrico, sem correcao de refracao: o PVBR nao a aplica
                    "zenithDeg": float(ref["zenith"].iloc[0]),
                    "azimuthDeg": float(ref["azimuth"].iloc[0]),
                },
            }
        )

    cell_temperature = []
    for case in cases["cellTemperature"]:
        ref = faiman(
            poa_global=case["poaWm2"],
            temp_air=case["ambientTemperatureC"],
            wind_speed=case["windSpeedMs"],
            u0=case["thermalU0Wm2K"],
            u1=case["thermalU1Wm2KPerMs"],
        )
        cell_temperature.append({**case, "pvlib": {"cellTemperatureC": float(ref)}})

    single_axis = []
    for case in cases["singleAxis"]:
        ref = singleaxis(
            apparent_zenith=case["solarZenithDeg"],
            solar_azimuth=case["solarAzimuthDeg"],
            axis_tilt=case["axisTiltDeg"],
            axis_azimuth=case["axisAzimuthDeg"],
            max_angle=case["maxRotationDeg"],
            backtrack=case["backtracking"],
            gcr=case["collectorWidthM"] / case["pitchM"],
            cross_axis_tilt=case["crossAxisTiltDeg"],
        )

        def scalar(key):
            value = numpy.asarray(ref[key]).reshape(-1)[0]
            value = float(value)
            # NaN e como o pvlib marca "sem posicao valida"; preserve como null.
            return None if value != value else value

        single_axis.append(
            {
                **case,
                "pvlib": {
                    "trackerThetaDeg": scalar("tracker_theta"),
                    "surfaceTiltDeg": scalar("surface_tilt"),
                    "surfaceAzimuthDeg": scalar("surface_azimuth"),
                    "aoiDeg": scalar("aoi"),
                },
            }
        )

    infinite_sheds = []
    for case in cases["infiniteSheds"]:
        rows = case["rows"]
        ref = get_irradiance(
            surface_tilt=case["surfaceTiltDeg"],
            surface_azimuth=case["surfaceAzimuthDeg"],
            solar_zenith=case["solarZenithDeg"],
            solar_azimuth=case["solarAzimuthDeg"],
            gcr=rows["collectorWidthM"] / rows["pitchM"],
            height=rows["centerHeightM"],
            pitch=rows["pitchM"],
            ghi=case["ghiWm2"],
            dhi=case["dhiWm2"],
            dni=case["dniWm2"],
            albedo=case["albedo"],
            # bifacialidade e perdas de estrutura sao aplicadas depois, em
            # combineBifacialEffectiveIrradiance; aqui compara-se a irradiancia
            # incidente em cada face.
            bifaciality=1.0,
            shade_factor=0.0,
            transmission_factor=0.0,
        )
        def sheds(key):
            return float(numpy.asarray(ref[key]).reshape(-1)[0])

        infinite_sheds.append(
            {
                **case,
                "pvlib": {
                    "frontGlobalWm2": sheds("poa_front"),
                    "rearGlobalWm2": sheds("poa_back"),
                    "frontShadedFraction": sheds("shaded_fraction_front"),
                    "rearShadedFraction": sheds("shaded_fraction_back"),
                },
            }
        )

    iam_physical_cases = []
    for case in cases["iamPhysical"]:
        value = iam_physical(
            aoi=case["angleDeg"],
            n=case["refractiveIndex"],
            # pvlib recebe K em 1/m e L em metros, como o PVBR.
            K=case["extinctionCoefficientPerM"],
            L=case["thicknessM"],
        )
        iam_physical_cases.append(
            {**case, "pvlib": {"iam": float(numpy.asarray(value).reshape(-1)[0])}}
        )

    out = HERE / "pvlib-reference.json"
    out.write_text(
        json.dumps(
            {
                "reference": "pvlib-python",
                "pvlibVersion": pvlib.__version__,
                "notes": (
                    "Referencia independente para regressao cientifica. A "
                    "irradiancia extraterrestre e a massa de ar sao as do PVBR, "
                    "para isolar a equacao de transposicao. Os parametros de um "
                    "diodo tambem sao os do PVBR, para isolar o solver da curva "
                    "I-V. Veja tests/pvlib/README.md."
                ),
                "solarPositionYear": year,
                "oneDiode": one_diode,
                "transposition": transposition,
                "solarPosition": solar_position,
                "cellTemperature": cell_temperature,
                "singleAxis": single_axis,
                "infiniteSheds": infinite_sheds,
                "iamPhysical": iam_physical_cases,
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )
    print(
        f"fixture gravado com pvlib {pvlib.__version__}: "
        f"{len(one_diode)} one-diode, {len(transposition)} transposicao, "
        f"{len(solar_position)} posicao solar, {len(cell_temperature)} temperatura, "
        f"{len(single_axis)} tracker, {len(infinite_sheds)} infinite-sheds"
    )


if __name__ == "__main__":
    main()
