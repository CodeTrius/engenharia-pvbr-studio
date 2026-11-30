"""Gera PDFs minimos para verificar o extrator de fatura.

Escrito a mao, sem biblioteca: o objetivo e ter um arquivo cujo conteudo e
posicionamento sao conhecidos exatamente, para saber se o agrupamento por linha
do extrator reconstroi a relacao rotulo-valor.

Produz tres arquivos:
  - com texto, imitando o layout de colunas de uma fatura;
  - sem camada de texto, so com um retangulo, imitando uma digitalizacao;
  - duas paginas, a segunda sem texto.

Uso:
    python catalog/make-test-pdf.py <pasta-de-saida>
"""

import sys
from pathlib import Path


def escape(text):
    return text.replace("\\", r"\\").replace("(", r"\(").replace(")", r"\)")


def build_pdf(page_streams):
    """Monta um PDF com uma pagina por stream, calculando a tabela xref."""
    objects = []
    page_count = len(page_streams)

    # 1: catalogo, 2: pages, 3..: paginas, depois fonte e conteudos.
    font_id = 3 + page_count
    content_ids = [font_id + 1 + index for index in range(page_count)]
    kids = " ".join(f"{3 + index} 0 R" for index in range(page_count))

    objects.append("<</Type/Catalog/Pages 2 0 R>>")
    objects.append(f"<</Type/Pages/Kids[{kids}]/Count {page_count}>>")
    for index in range(page_count):
        objects.append(
            "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]"
            f"/Resources<</Font<</F1 {font_id} 0 R>>>>"
            f"/Contents {content_ids[index]} 0 R>>"
        )
    objects.append("<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>")
    for stream in page_streams:
        encoded = stream.encode("latin-1")
        objects.append(
            f"<</Length {len(encoded)}>>\nstream\n{stream}\nendstream"
        )

    out = bytearray(b"%PDF-1.4\n")
    offsets = []
    for number, body in enumerate(objects, start=1):
        offsets.append(len(out))
        out += f"{number} 0 obj\n{body}\nendobj\n".encode("latin-1")

    xref_offset = len(out)
    out += f"xref\n0 {len(objects) + 1}\n".encode("latin-1")
    out += b"0000000000 65535 f \n"
    for offset in offsets:
        out += f"{offset:010d} 00000 n \n".encode("latin-1")
    out += (
        f"trailer\n<</Size {len(objects) + 1}/Root 1 0 R>>\n"
        f"startxref\n{xref_offset}\n%%EOF\n"
    ).encode("latin-1")
    return bytes(out)


def text_stream(rows):
    """Cada linha e uma lista de (x, texto); y desce a cada linha."""
    parts = []
    y = 780
    for row in rows:
        for x, text in row:
            parts.append(f"BT /F1 9 Tf {x} {y} Td ({escape(text)}) Tj ET")
        y -= 18
    return "\n".join(parts)


FATURA = [
    [(50, "CPFL PAULISTA - COMPANHIA PAULISTA DE FORCA E LUZ")],
    [(50, "Unidade Consumidora: 123456789")],
    [(50, "Referente a AGOSTO/2026")],
    [(50, "Leitura anterior 05/07/2026"), (300, "Leitura atual 05/08/2026")],
    [(50, "Dias de faturamento 31")],
    [(50, "Bandeira tarifaria: Verde")],
    # Rotulo e valores em colunas distantes: e aqui que o agrupamento por linha
    # decide se a leitura funciona ou nao.
    [(50, "Consumo kWh"), (250, "450"), (350, "0,73945"), (450, "332,75")],
    [(50, "Energia injetada kWh"), (250, "180")],
    [(50, "Energia compensada kWh"), (250, "180")],
    [(50, "Saldo de creditos kWh"), (250, "1.240")],
    [(50, "ICMS"), (450, "82,15")],
    [(50, "PIS"), (450, "2,31")],
    [(50, "COFINS"), (450, "10,64")],
    [(50, "TOTAL A PAGAR"), (450, "R$ 560,32")],
]


def main():
    out_dir = Path(sys.argv[1] if len(sys.argv) > 1 else ".")
    out_dir.mkdir(parents=True, exist_ok=True)

    (out_dir / "fatura-texto.pdf").write_bytes(build_pdf([text_stream(FATURA)]))
    # Sem operadores de texto: so um retangulo preenchido. E o que uma
    # digitalizacao entrega ao extrator — zero caracteres.
    (out_dir / "fatura-imagem.pdf").write_bytes(
        build_pdf(["0.5 0.5 0.5 rg 50 50 495 742 re f"])
    )
    # Duas paginas, a segunda vazia: exercita o aviso de pagina sem texto.
    (out_dir / "fatura-duas-paginas.pdf").write_bytes(
        build_pdf([text_stream(FATURA), "0.9 0.9 0.9 rg 50 50 495 742 re f"])
    )
    print("gerados em", out_dir)


if __name__ == "__main__":
    main()
