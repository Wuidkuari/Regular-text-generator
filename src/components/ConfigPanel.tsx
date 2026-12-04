import React, { useState } from 'react';
import {
  Check,
  ChevronDown,
  Download,
  Upload,
  Wand2,
  X,
} from 'lucide-react';
import {
  EASING_GROUPS,
  EASING_MAP,
  EASINGS,
  formatPiecewiseBezierCss,
} from '../easings/easings';
import {
  CurveChannelConfig,
  GeneratorConfig,
  TokenKey,
} from '../core/generator';
import { exportConfigCode, importConfigCode } from '../core/configCodec';
import { UI_TEXT } from '../config/uiText';
import { copyTextToClipboard } from '../utils/platform';
import { TemplateEditor } from './TemplateEditor';
import { FormulaEditor } from './FormulaEditor';

interface ConfigPanelProps {
  config: GeneratorConfig;
  formulaError?: string;
  pulseGenerate: boolean;
  onChange: (patch: Partial<GeneratorConfig>) => void;
  onChannelChange: (channel: TokenKey, patch: Partial<CurveChannelConfig>) => void;
  onImportConfig: (next: GeneratorConfig) => void;
  onGenerate: () => void;
}

const SAMPLE_PRESETS = [16, 32, 64, 128];
const WRAP_PRESETS = [2, 4, 8, 16];
const POWER_PRESETS = [1.5, 2, 3, 4, 5];

const ConfigPanelInner: React.FC<ConfigPanelProps> = ({
  config,
  formulaError,
  pulseGenerate,
  onChange,
  onChannelChange,
  onImportConfig,
  onGenerate,
}) => {
  const [exportToast, setExportToast] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [importError, setImportError] = useState<string | null>(null);

  const activeKey = config.activeChannel;
  const activeChannel = activeKey === 'x' ? config.xChannel : config.yChannel;
  const activeEasing = EASING_MAP[activeChannel.easingId] ?? EASINGS[0];
  const isYFormula = activeKey === 'y' && config.yMode === 'formula';

  const liveBezierCss = activeChannel.useBezierEdit
    ? formatPiecewiseBezierCss(activeChannel.bezierAnchors)
    : activeEasing.cssText;

  const handleChannelNumber = (key: 'leftValue' | 'rightValue', raw: string) => {
    const parsed = parseFloat(raw);
    onChannelChange(activeKey, { [key]: Number.isNaN(parsed) ? 0 : parsed });
  };

  const handlePowerChange = (raw: string) => {
    const parsed = parseFloat(raw);
    if (Number.isNaN(parsed)) {
      onChannelChange(activeKey, { power: 2 });
      return;
    }
    onChannelChange(activeKey, { power: Math.max(0.01, parsed) });
  };

  const handleSampleCountChange = (raw: string) => {
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      onChange({ sampleCount: 1 });
      return;
    }
    onChange({ sampleCount: Math.max(1, parsed) });
  };

  const handlePrecisionChange = (raw: string) => {
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed)) {
      onChange({ precision: 3 });
      return;
    }
    onChange({ precision: Math.max(0, Math.min(6, parsed)) });
  };

  const handleWrapEveryChange = (raw: string) => {
    if (raw.trim() === '') {
      onChange({ wrapEvery: 0 });
      return;
    }
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      onChange({ wrapEvery: 0 });
      return;
    }
    onChange({ wrapEvery: parsed });
  };

  const handleWrapCharsChange = (raw: string) => {
    if (raw.trim() === '') {
      onChange({ wrapChars: 0 });
      return;
    }
    const parsed = parseInt(raw, 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      onChange({ wrapChars: 0 });
      return;
    }
    onChange({ wrapChars: parsed });
  };

  const handleExport = async () => {
    const code = exportConfigCode(config);
    const ok = await copyTextToClipboard(code);
    if (ok) {
      setExportToast(true);
      setTimeout(() => setExportToast(false), 2200);
    }
  };

  const handleConfirmImport = () => {
    const res = importConfigCode(importText);
    if (!res.ok) {
      setImportError(res.error);
      return;
    }
    onImportConfig(res.config);
    setImportOpen(false);
    setImportText('');
    setImportError(null);
  };

  return (
    <section className="panel-card config-card" aria-label={UI_TEXT.config.title}>
      {/* Header (Load Example removed; clean Import & Export buttons) */}
      <div className="panel-header">
        <div>
          <div className="panel-eyebrow">{UI_TEXT.config.eyebrow}</div>
          <h2 className="panel-title">{UI_TEXT.config.title}</h2>
        </div>
        <div className="header-btn-group">
          <button
            type="button"
            className="ghost-btn compact-btn"
            onClick={() => {
              setImportOpen((v) => !v);
              setImportError(null);
            }}
            title={UI_TEXT.config.importBtn}
          >
            <Upload size={12} />
            <span>{UI_TEXT.config.importBtn}</span>
          </button>
          <button
            type="button"
            className={`ghost-btn compact-btn ${exportToast ? 'success' : ''}`}
            onClick={handleExport}
            title={UI_TEXT.config.exportBtn}
          >
            {exportToast ? <Check size={12} /> : <Download size={12} />}
            <span>{UI_TEXT.config.exportBtn}</span>
          </button>
        </div>
      </div>

      {/* Export Success Toast */}
      {exportToast && (
        <div className="inline-toast" role="status">
          <Check size={13} />
          <span>{UI_TEXT.config.exportSuccessToast}</span>
        </div>
      )}

      {/* Inline Import Box */}
      {importOpen && (
        <div className="import-box">
          <div className="import-box-head">
            <span className="field-label">{UI_TEXT.config.importTitle}</span>
            <button
              type="button"
              className="icon-close-btn"
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
              }}
            >
              <X size={13} />
            </button>
          </div>
          <input
            type="text"
            className={`dark-input ${importError ? 'input-error' : ''}`}
            value={importText}
            placeholder={UI_TEXT.config.importPlaceholder}
            spellCheck={false}
            onChange={(e) => {
              setImportText(e.target.value);
              if (importError) setImportError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirmImport();
              }
            }}
          />
          {importError && <div className="error-hint">{importError}</div>}
          <div className="import-box-actions">
            <button
              type="button"
              className="ghost-btn compact-btn"
              onClick={() => {
                setImportOpen(false);
                setImportError(null);
              }}
            >
              {UI_TEXT.config.importCancel}
            </button>
            <button
              type="button"
              className="mini-primary-btn"
              onClick={handleConfirmImport}
            >
              {UI_TEXT.config.importConfirm}
            </button>
          </div>
        </div>
      )}

      {/* Field 1: Generic Repeat Template */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.templateLabel}</span>
        </div>
        <TemplateEditor
          value={config.template}
          onChange={(template) => onChange({ template })}
        />
      </div>

      {/* Field 2: Variable Channel Tabs (x / y) */}
      <div className="field-group">
        <div className="field-label-row">
          <span className="field-label">{UI_TEXT.config.activeChannelLabel}</span>
          {activeKey === 'y' && (
            <div className="mini-segment" role="group">
              <button
                type="button"
                className={`mini-seg-btn ${config.yMode === 'curve' ? 'active' : ''}`}
                onClick={() => onChange({ yMode: 'curve' })}
              >
                {UI_TEXT.config.yModeCurve}
              </button>
              <button
                type="button"
                className={`mini-seg-btn ${config.yMode === 'formula' ? 'active' : ''}`}
                onClick={() => onChange({ yMode: 'formula' })}
              >
                {UI_TEXT.config.yModeFormula}
              </button>
            </div>
          )}
        </div>
        <div className="channel-tabs" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={activeKey === 'x'}
            className={`channel-tab tab-x ${activeKey === 'x' ? 'active' : ''}`}
            onClick={() => onChange({ activeChannel: 'x' })}
          >
            {UI_TEXT.config.channelX}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeKey === 'y'}
            className={`channel-tab tab-y ${activeKey === 'y' ? 'active' : ''}`}
            onClick={() => onChange({ activeChannel: 'y' })}
          >
            {UI_TEXT.config.channelY}
          </button>
        </div>
      </div>

      {/* Formula Mode for y = f(x) */}
      {isYFormula ? (
        <div className="field-group">
          <div className="field-label-row">
            <label className="field-label" htmlFor="input-y-formula">
              {UI_TEXT.config.formulaLabel}
            </label>
          </div>
          <FormulaEditor
            value={config.yFormula}
            error={formulaError}
            onChange={(yFormula) => onChange({ yFormula })}
          />
          <div className="field-group" style={{ marginTop: 4 }}>
            <label className="field-label" htmlFor="input-precision">
              {UI_TEXT.config.precisionLabel}
            </label>
            <input
              id="input-precision"
              type="number"
              min={0}
              max={6}
              step={1}
              className="dark-input"
              value={config.precision}
              onChange={(e) => handlePrecisionChange(e.target.value)}
            />
          </div>
        </div>
      ) : (
        <>
          {/* Easing Preset Select */}
          <div className="field-group">
            <div className="field-label-row">
              <label className="field-label" htmlFor="select-easing">
                {UI_TEXT.config.easingLabel}
              </label>
            </div>
            <div className="select-wrap">
              <select
                id="select-easing"
                className="dark-select"
                value={activeChannel.easingId}
                onChange={(e) => onChannelChange(activeKey, { easingId: e.target.value })}
              >
                {EASING_GROUPS.map((grp) => (
                  <optgroup
                    key={grp.group}
                    label={grp.group}
                    style={{ background: '#0b101d', color: '#94a3b8' }}
                  >
                    {grp.items.map((item) => (
                      <option
                        key={item.id}
                        value={item.id}
                        style={{ background: '#0e1320', color: '#f1f5f9' }}
                      >
                        {item.selectLabel}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
              <ChevronDown size={15} className="select-chevron" />
            </div>
            <div className="meta-line">
              <span
                className={`pill ${activeChannel.useBezierEdit ? 'pill-purple' : 'pill-cyan'}`}
              >
                {activeChannel.useBezierEdit
                  ? UI_TEXT.curve.modeBezier
                  : UI_TEXT.curve.modeMath}
              </span>
              <span className={liveBezierCss ? 'meta-muted' : 'meta-muted-sans'}>
                {liveBezierCss ??
                  (activeChannel.useBezierEdit
                    ? UI_TEXT.curve.customPiecewiseText
                    : UI_TEXT.curve.mathFormulaFallback)}
              </span>
            </div>
          </div>

          {/* Power Exponent (No upper limit) */}
          {activeEasing.supportsPower && !activeChannel.useBezierEdit && (
            <div className="field-group">
              <div className="field-label-row">
                <label className="field-label" htmlFor="input-power">
                  {UI_TEXT.config.powerLabel}
                </label>
              </div>
              <div className="divisions-row">
                <input
                  id="input-power"
                  type="number"
                  min={0.01}
                  step="any"
                  className="dark-input"
                  value={activeChannel.power}
                  onChange={(e) => handlePowerChange(e.target.value)}
                />
                <div className="preset-group">
                  {POWER_PRESETS.map((p) => (
                    <button
                      key={p}
                      type="button"
                      className={`preset-btn preset-btn-sm ${
                        Math.abs(activeChannel.power - p) < 0.001 ? 'active' : ''
                      }`}
                      onClick={() => onChannelChange(activeKey, { power: p })}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Endpoints & Precision */}
          <div className="three-col">
            <div className="field-group">
              <label className="field-label" htmlFor="input-left">
                {UI_TEXT.config.leftValueLabel}
              </label>
              <input
                id="input-left"
                type="number"
                step="any"
                className="dark-input"
                value={activeChannel.leftValue}
                onChange={(e) => handleChannelNumber('leftValue', e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="input-right">
                {UI_TEXT.config.rightValueLabel}
              </label>
              <input
                id="input-right"
                type="number"
                step="any"
                className="dark-input"
                value={activeChannel.rightValue}
                onChange={(e) => handleChannelNumber('rightValue', e.target.value)}
              />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="input-precision">
                {UI_TEXT.config.precisionLabel}
              </label>
              <input
                id="input-precision"
                type="number"
                min={0}
                max={6}
                step={1}
                className="dark-input"
                value={config.precision}
                onChange={(e) => handlePrecisionChange(e.target.value)}
              />
            </div>
          </div>

          {/* Bezier Free Edit Toggle */}
          <div
            className="toggle-card compact"
            role="switch"
            aria-checked={activeChannel.useBezierEdit}
            tabIndex={0}
            onClick={() =>
              onChannelChange(activeKey, { useBezierEdit: !activeChannel.useBezierEdit })
            }
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onChannelChange(activeKey, {
                  useBezierEdit: !activeChannel.useBezierEdit,
                });
              }
            }}
          >
            <div className={`switch-track ${activeChannel.useBezierEdit ? 'checked' : ''}`}>
              <div className="switch-thumb" />
            </div>
            <div className="toggle-title">{UI_TEXT.config.bezierToggleTitle}</div>
          </div>
        </>
      )}

      {/* Sample Count */}
      <div className="field-group">
        <div className="field-label-row">
          <label className="field-label" htmlFor="input-sample-count">
            {UI_TEXT.config.sampleCountLabel}
          </label>
        </div>
        <div className="divisions-row">
          <input
            id="input-sample-count"
            type="number"
            min={1}
            step={1}
            className="dark-input"
            value={config.sampleCount}
            onChange={(e) => handleSampleCountChange(e.target.value)}
          />
          <div className="preset-group" role="group">
            {SAMPLE_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className={`preset-btn preset-btn-wide ${
                  config.sampleCount === preset ? 'active' : ''
                }`}
                onClick={() => onChange({ sampleCount: preset })}
              >
                {preset}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dual-Mode Line Wrapping: 按项 / 按字数 */}
      <div className="field-group">
        <div className="field-label-row">
          <label
            className="field-label"
            htmlFor={
              config.wrapMode === 'items' ? 'input-wrap-every' : 'input-wrap-chars'
            }
          >
            {UI_TEXT.config.wrapLabel}
          </label>
          <div className="mini-segment" role="group">
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                config.wrapMode === 'items' ? 'active' : ''
              }`}
              onClick={() => onChange({ wrapMode: 'items' })}
            >
              {UI_TEXT.config.wrapModeItems}
            </button>
            <button
              type="button"
              className={`mini-seg-btn seg-cyan ${
                config.wrapMode === 'chars' ? 'active' : ''
              }`}
              onClick={() => onChange({ wrapMode: 'chars' })}
            >
              {UI_TEXT.config.wrapModeChars}
            </button>
          </div>
        </div>

        {config.wrapMode === 'items' ? (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <input
                id="input-wrap-every"
                type="number"
                min={0}
                step={1}
                className="dark-input wrap-num-input"
                value={config.wrapEvery === 0 ? '' : config.wrapEvery}
                placeholder="—"
                onChange={(e) => handleWrapEveryChange(e.target.value)}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapItemsSuffix}</span>
            </div>
            <div className="preset-group" role="group">
              {WRAP_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  className={`preset-btn preset-btn-sm ${
                    config.wrapEvery === preset ? 'active' : ''
                  }`}
                  onClick={() =>
                    onChange({ wrapEvery: config.wrapEvery === preset ? 0 : preset })
                  }
                >
                  {preset}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="wrap-row">
            <div className="wrap-inline-input">
              <span className="wrap-affix">{UI_TEXT.config.wrapPrefix}</span>
              <input
                id="input-wrap-chars"
                type="number"
                min={0}
                step={1}
                className="dark-input wrap-num-input wrap-chars-input"
                value={config.wrapChars === 0 ? '' : config.wrapChars}
                placeholder="—"
                onChange={(e) => handleWrapCharsChange(e.target.value)}
              />
              <span className="wrap-affix">{UI_TEXT.config.wrapCharsSuffix}</span>
            </div>
            <label className="preserve-check">
              <input
                type="checkbox"
                checked={config.wrapPreserveItems}
                onChange={(e) => onChange({ wrapPreserveItems: e.target.checked })}
              />
              <span className="preserve-check-box" aria-hidden="true">
                {config.wrapPreserveItems && <Check size={11} strokeWidth={3} />}
              </span>
              <span className="preserve-check-label">
                {UI_TEXT.config.wrapPreserveItems}
              </span>
            </label>
          </div>
        )}
      </div>

      {/* CTA Button */}
      <div className="generate-btn-wrap">
        <button
          type="button"
          className={`generate-btn ${pulseGenerate ? 'pulse' : ''}`}
          onClick={onGenerate}
        >
          <Wand2 size={15} strokeWidth={2.4} />
          <span>{UI_TEXT.config.generateBtn}</span>
          <span className="kbd-badge">{UI_TEXT.config.generateShortcut}</span>
        </button>
      </div>
    </section>
  );
};

export const ConfigPanel = React.memo(ConfigPanelInner);
