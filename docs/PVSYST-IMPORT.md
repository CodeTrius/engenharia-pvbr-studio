# Importação de projetos PVsyst

O painel aceita um arquivo `.PRJ` junto de zero ou mais variantes `.VCi` no
botão **Importar**. Antes de criar qualquer projeto, mostra uma prévia com os
campos reconhecidos e os pontos que exigem revisão.

## O que entra automaticamente

- nome do estudo a partir do nome do `.PRJ`;
- versão e data declaradas;
- site, país, região, latitude, longitude, altitude e fuso;
- referência ao arquivo meteorológico;
- albedo mensal e temperaturas gerais de projeto;
- uma entrada de projeto para cada variante selecionada, todas no mesmo estudo;
- proveniência, contagem de campos e avisos da importação.

Nenhum projeto existente é sobrescrito. Cada entrada recebe um identificador
novo e começa como **Requer atenção**.

## O que exige revisão

O formato textual é documentado pelo PVsyst como formato interno, sem garantia
de compatibilidade nem contrato público para as chaves das variantes. Por isso,
potência, orientação, módulos, inversores, arranjo elétrico, perdas, sombras e
resultados do `.VCi` ainda não são preenchidos automaticamente. A referência
ao arquivo `.MET` também não substitui a série horária: ela deve ser carregada
e validada no Clima bancável.

Arquivos binários anteriores ao PVsyst 6.40 são recusados. O leitor aceita
UTF-8 e usa Windows-1252 como compatibilidade para arquivos textuais antigos.

Referências oficiais:

- https://www.pvsyst.com/help/getting-started/file-organisation/user-data/format-of-pvsyst-files.html
- https://www.pvsyst.com/help/getting-started/file-organisation/user-data/workspace/index.html
- https://www.pvsyst.com/help/project-design/project-definition/variants-system-definitions/variants-management.html
