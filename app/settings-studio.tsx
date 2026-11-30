"use client";

import { useState } from "react";
import {
  buildReportNumber,
  DEFAULT_WORKSPACE_SETTINGS,
  formatWorkspaceCurrency,
  formatWorkspaceNumber,
  MAX_BRAND_LOGO_BYTES,
  normalizeWorkspaceSettings,
  SUPPORTED_CURRENCIES,
  SUPPORTED_LOCALES,
  WORKSPACE_SETTINGS_LIMITATIONS,
  type WorkspaceSettings,
} from "./workspace-settings";

type SettingsStudioProps = {
  settings: WorkspaceSettings;
  onBack: () => void;
  onSave: (settings: WorkspaceSettings) => void;
};

/**
 * Tela das configurações do espaço de trabalho.
 *
 * Cada seção mostra o EFEITO ao lado do campo — a prévia da moeda, o cabeçalho
 * do relatório, o número do documento. Não é enfeite: uma área de configurações
 * é onde mais fácil se instala a promessa vazia, e ver o resultado mudando
 * enquanto se digita é a prova de que o campo tem leitor.
 */
export default function SettingsStudio({
  settings,
  onBack,
  onSave,
}: SettingsStudioProps) {
  const [draft, setDraft] = useState<WorkspaceSettings>(() =>
    normalizeWorkspaceSettings(settings),
  );
  const [logoError, setLogoError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const patchBrand = (patch: Partial<WorkspaceSettings["brand"]>) => {
    setSaved(false);
    setDraft((previous) => ({ ...previous, brand: { ...previous.brand, ...patch } }));
  };
  const patchDefaults = (patch: Partial<WorkspaceSettings["reportDefaults"]>) => {
    setSaved(false);
    setDraft((previous) => ({
      ...previous,
      reportDefaults: { ...previous.reportDefaults, ...patch },
    }));
  };
  const patchLocale = (patch: Partial<WorkspaceSettings["locale"]>) => {
    setSaved(false);
    setDraft((previous) => ({ ...previous, locale: { ...previous.locale, ...patch } }));
  };

  const importLogo = async (file: File | undefined) => {
    if (!file) return;
    setLogoError(null);
    if (!file.type.startsWith("image/")) {
      setLogoError("O logotipo precisa ser uma imagem.");
      return;
    }
    if (file.size > MAX_BRAND_LOGO_BYTES) {
      // O logotipo viaja embutido em cada projeto exportado: um arquivo grande
      // inflaria todos eles de uma vez.
      setLogoError(
        `A imagem tem ${Math.round(file.size / 1024)} kB e o limite é ${Math.round(
          MAX_BRAND_LOGO_BYTES / 1024,
        )} kB.`,
      );
      return;
    }
    const reader = new FileReader();
    const dataUrl = await new Promise<string | null>((resolve) => {
      reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(file);
    });
    if (!dataUrl) {
      setLogoError("Não foi possível ler a imagem.");
      return;
    }
    patchBrand({ logoDataUrl: dataUrl });
  };

  const handleSave = () => {
    const normalized = normalizeWorkspaceSettings(draft);
    setDraft(normalized);
    onSave(normalized);
    setSaved(true);
  };

  const restoreDefaults = () => {
    setDraft(normalizeWorkspaceSettings(DEFAULT_WORKSPACE_SETTINGS));
    setLogoError(null);
    setSaved(false);
  };

  return (
    <div className="workspace-panel">
      <header className="panel-header">
        <button type="button" className="button button-text" onClick={onBack}>
          ← Voltar
        </button>
        <h2>Configurações</h2>
        <div className="panel-actions">
          {saved ? <span className="settings-saved">Salvo</span> : null}
          <button type="button" className="button button-text" onClick={restoreDefaults}>
            Restaurar padrões
          </button>
          <button type="button" className="button button-primary" onClick={handleSave}>
            Salvar configurações
          </button>
        </div>
      </header>

      <div className="panel-content scrollable">
        <div className="settings-layout">
          <section className="panel system-section">
            <header className="system-section-heading">
              <span>01</span>
              <div>
                <h2>Marca</h2>
                <p>Substitui a identificação no cabeçalho e no rodapé do relatório.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Nome no cabeçalho</span>
                <input
                  type="text"
                  value={draft.brand.companyName}
                  maxLength={60}
                  onChange={(event) => patchBrand({ companyName: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Rodapé do documento</span>
                <input
                  type="text"
                  value={draft.brand.documentFooter}
                  maxLength={160}
                  placeholder="CNPJ, CREA, endereço…"
                  onChange={(event) => patchBrand({ documentFooter: event.target.value })}
                />
                <small className="field-hint">
                  Entra ao lado do fingerprint, que continua sendo impresso.
                </small>
              </label>
              <label className="field">
                <span>Logotipo</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/svg+xml"
                  onChange={(event) => {
                    const file = event.currentTarget.files?.[0];
                    event.currentTarget.value = "";
                    void importLogo(file);
                  }}
                />
                <small className="field-hint">
                  Até {Math.round(MAX_BRAND_LOGO_BYTES / 1024)} kB. A imagem viaja
                  embutida em cada projeto exportado.
                </small>
              </label>
              {draft.brand.logoDataUrl ? (
                <div className="field">
                  <span>Logotipo atual</span>
                  <button
                    type="button"
                    className="button button-text"
                    onClick={() => patchBrand({ logoDataUrl: null })}
                  >
                    Remover logotipo
                  </button>
                </div>
              ) : null}
            </div>
            {logoError ? <p className="settings-error">{logoError}</p> : null}

            <div className="settings-preview">
              <span className="eyebrow">COMO SAI NO RELATÓRIO</span>
              <div className="settings-preview-header">
                <div className="settings-preview-brand">
                  {draft.brand.logoDataUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={draft.brand.logoDataUrl} alt="" />
                  ) : null}
                  <strong>{draft.brand.companyName}</strong>
                </div>
                <div className="settings-preview-meta">
                  <strong>
                    {buildReportNumber(
                      draft.reportDefaults.reportNumberPrefix,
                      "Usina Solar Boa Vista",
                    )}
                  </strong>
                  <span>Revisão {draft.reportDefaults.revision}</span>
                </div>
              </div>
              {draft.brand.documentFooter ? (
                <div className="settings-preview-footer">
                  <code>a1b2c3d4</code>
                  <span>{draft.brand.documentFooter}</span>
                </div>
              ) : null}
            </div>
          </section>

          <section className="panel system-section">
            <header className="system-section-heading">
              <span>02</span>
              <div>
                <h2>Padrões de relatório</h2>
                <p>Alimentam relatórios novos; documento já salvo mantém o que gravou.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Empresa emissora</span>
                <input
                  type="text"
                  value={draft.reportDefaults.company}
                  maxLength={80}
                  onChange={(event) => patchDefaults({ company: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Preparado por</span>
                <input
                  type="text"
                  value={draft.reportDefaults.preparedBy}
                  maxLength={80}
                  onChange={(event) => patchDefaults({ preparedBy: event.target.value })}
                />
                <small className="field-hint">
                  Campo obrigatório na emissão. Preenchido aqui, o relatório deixa de
                  nascer bloqueado.
                </small>
              </label>
              <label className="field">
                <span>Revisado por</span>
                <input
                  type="text"
                  value={draft.reportDefaults.reviewedBy}
                  maxLength={80}
                  onChange={(event) => patchDefaults({ reviewedBy: event.target.value })}
                />
              </label>
              <label className="field">
                <span>Prefixo do número</span>
                <input
                  type="text"
                  value={draft.reportDefaults.reportNumberPrefix}
                  maxLength={16}
                  onChange={(event) =>
                    patchDefaults({ reportNumberPrefix: event.target.value })
                  }
                />
              </label>
              <label className="field">
                <span>Revisão inicial</span>
                <input
                  type="text"
                  value={draft.reportDefaults.revision}
                  maxLength={12}
                  onChange={(event) => patchDefaults({ revision: event.target.value })}
                />
              </label>
            </div>

            <div className="settings-policies">
              <span className="eyebrow">SEÇÕES INCLUÍDAS POR PADRÃO</span>
              {([
                ["includeMonthlyResults", "Produção mensal"],
                ["includeLossDiagram", "Diagrama de perdas em cascata"],
                ["includeNearShading", "Detalhe de sombreamento próximo"],
                ["includeWarnings", "Avisos da execução"],
              ] as const).map(([key, label]) => (
                <label key={key} className="field field-inline">
                  <input
                    type="checkbox"
                    checked={draft.reportDefaults[key]}
                    onChange={(event) => patchDefaults({ [key]: event.target.checked })}
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          </section>

          <section className="panel system-section">
            <header className="system-section-heading">
              <span>03</span>
              <div>
                <h2>Moeda e formato</h2>
                <p>Governa como dinheiro e números são escritos nas telas e no relatório.</p>
              </div>
            </header>
            <div className="system-form-grid" style={{ marginTop: "1rem" }}>
              <label className="field">
                <span>Moeda</span>
                <select
                  value={draft.locale.currencyCode}
                  onChange={(event) => patchLocale({ currencyCode: event.target.value })}
                >
                  {SUPPORTED_CURRENCIES.map((entry) => (
                    <option key={entry.code} value={entry.code}>{entry.label}</option>
                  ))}
                </select>
                <small className="field-hint">
                  Troca símbolo e formato, e <strong>não converte valor</strong>: os
                  números seguem os mesmos, sem câmbio aplicado.
                </small>
              </label>
              <label className="field">
                <span>Idioma dos números</span>
                <select
                  value={draft.locale.localeTag}
                  onChange={(event) => patchLocale({ localeTag: event.target.value })}
                >
                  {SUPPORTED_LOCALES.map((entry) => (
                    <option key={entry.tag} value={entry.tag}>{entry.label}</option>
                  ))}
                </select>
              </label>
              <label className="field">
                <span>Casas decimais</span>
                <input
                  type="number"
                  min={0}
                  max={4}
                  step={1}
                  value={draft.locale.decimalDigits}
                  onChange={(event) =>
                    patchLocale({ decimalDigits: Number(event.target.value) })
                  }
                />
              </label>
            </div>

            <div className="settings-preview">
              <span className="eyebrow">PRÉVIA</span>
              <dl className="settings-preview-grid">
                <div>
                  <dt>CAPEX</dt>
                  <dd>{formatWorkspaceCurrency(1_284_350.5, draft.locale)}</dd>
                </div>
                <div>
                  <dt>Tarifa</dt>
                  <dd>{formatWorkspaceCurrency(0.95, draft.locale)} / kWh</dd>
                </div>
                <div>
                  <dt>Energia</dt>
                  <dd>{formatWorkspaceNumber(125947.770771, draft.locale)} kWh</dd>
                </div>
                <div>
                  <dt>Performance Ratio</dt>
                  <dd>{formatWorkspaceNumber(82.848, draft.locale)} %</dd>
                </div>
              </dl>
            </div>
          </section>

          <section className="panel system-section">
            <header className="system-section-heading">
              <span>04</span>
              <div>
                <h2>O que esta área não faz</h2>
                <p>Declarado para que nenhum campo prometa o que não entrega.</p>
              </div>
            </header>
            <ul className="settings-limitations">
              {WORKSPACE_SETTINGS_LIMITATIONS.map((limitation) => (
                <li key={limitation}>{limitation}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
