import { useState } from "react";
import { Button } from "@astryxdesign/core/Button";
import { Switch } from "@astryxdesign/core/Switch";
import { Icon } from "./Icons.tsx";
import { SelectMenu } from "./SelectMenu.tsx";
import type { Messages } from "./i18n.ts";
import { EXAM_SESSIONS } from "./planning.ts";
import { MAX_SAMPLE_PREVIOUS_MONTHS, MAX_SAMPLE_SESSIONS, SAMPLE_PRESETS, type SampleActivitySettings } from "./sampleActivity.ts";
import { isSampleExamPlacement, MAX_SAMPLE_EXAMS, SAMPLE_EXAM_COUNTS, type SampleExamSettings } from "./sampleExams.ts";

function SampleCountField({ label, count, maximum, onChange }: {
  label: string;
  count: number;
  maximum: number;
  onChange: (count: number) => void;
}) {
  return <label className="field">
    <span>{label}</span>
    <span className="number-field">
      <input type="number" min={0} max={maximum} step={1} required inputMode="numeric"
        defaultValue={count}
        onChange={(event) => {
          if (event.currentTarget.validity.valid) onChange(event.currentTarget.valueAsNumber);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.validity.valid) event.currentTarget.value = String(count);
        }} />
      <span aria-hidden="true">0–{maximum}</span>
    </span>
  </label>;
}

export function ActivityDemoPanel({
  settings, onChange, examSettings, onSampleExamsChange, onRegenerateSampleExams, onPreviewOnboarding, onPreviewUpdate, copy,
}: {
  settings: SampleActivitySettings;
  onChange: (settings: SampleActivitySettings) => void;
  examSettings: SampleExamSettings;
  onSampleExamsChange: (enabled: boolean, settings: Pick<SampleExamSettings, "preset" | "count" | "placement">) => void;
  onRegenerateSampleExams: () => SampleExamSettings;
  onPreviewOnboarding: () => void;
  onPreviewUpdate: () => void;
  copy: Messages;
}) {
  const labels = copy.activityDemo;
  const examsEnabled = examSettings.exams !== null;
  const [regeneratedSettings, setRegeneratedSettings] = useState<SampleActivitySettings | null>(null);
  const [regeneratedExamSettings, setRegeneratedExamSettings] = useState<SampleExamSettings | null>(null);

  function regenerateSampleData() {
    const seed = crypto.getRandomValues(new Uint32Array(1))[0];
    const regenerated = { ...settings, seed: seed === (settings.seed ?? 0) ? (seed + 1) >>> 0 : seed };
    onChange(regenerated);
    setRegeneratedSettings(regenerated);
  }

  return <div className="settings-page lab-demo-page">
    <section className="settings-surface" aria-labelledby="activity-demo-title">
      <header className="settings-header">
        <h2 id="activity-demo-title" tabIndex={-1}>{labels.title}</h2>
      </header>
      <div className="settings-category">
        <Switch label={labels.toggle} value={settings.enabled}
          onChange={(enabled) => onChange({ ...settings, enabled })}
          labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="activity-demo-note" />
        <div className="settings-select-row activity-demo-options">
          <SelectMenu label={labels.volume} icon="activity" isLabelHidden={false} value={settings.preset}
            options={SAMPLE_PRESETS.map((value) => ({ value, label: labels.presets[value] }))}
            onChange={(value) => {
              const preset = SAMPLE_PRESETS.find((option) => option === value);
              if (preset) onChange({ ...settings, preset });
            }} />
          {settings.preset === "custom" && <SampleCountField label={labels.sessionCount} count={settings.count}
            maximum={MAX_SAMPLE_SESSIONS} onChange={(count) => onChange({ ...settings, count })} />}
          <SampleCountField key="previous-months" label={labels.previousMonths} count={settings.previousMonths}
            maximum={MAX_SAMPLE_PREVIOUS_MONTHS} onChange={(previousMonths) => onChange({ ...settings, previousMonths })} />
          <Button type="button" label={labels.regenerate} variant="secondary" size="sm" className="settings-secondary-action"
            icon={<Icon name="reset" width="16" height="16" />} onClick={regenerateSampleData}
            isDisabled={!settings.enabled || (settings.preset === "custom" && settings.count === 0)} />
        </div>
        <p id="activity-demo-note" className="study-card-note">
          <Icon name="info" width="16" height="16" />
          <span>{labels.description} <strong role="status">{settings === regeneratedSettings ? labels.regenerated : ""}</strong></span>
        </p>
      </div>
      <div className="settings-category">
        <Switch label={labels.examsToggle} value={examsEnabled}
          onChange={(enabled) => onSampleExamsChange(enabled, examSettings)}
          labelPosition="start" labelSpacing="spread" width="100%" aria-describedby="sample-exams-note" />
        <div className="settings-select-row activity-demo-options">
          <SelectMenu label={labels.examVolume} icon="calendar" isLabelHidden={false} value={examSettings.preset}
            options={SAMPLE_PRESETS.map((value) => ({
              value,
              label: value === "custom" ? labels.presets.custom
                : `${labels.examPresets[value]} (${copy.planning.examCount(SAMPLE_EXAM_COUNTS[value])})`,
            }))}
            onChange={(value) => {
              const preset = SAMPLE_PRESETS.find((option) => option === value);
              if (preset) onSampleExamsChange(examsEnabled, { ...examSettings, preset });
            }} />
          {examSettings.preset === "custom" && <SampleCountField label={labels.examCount} count={examSettings.count}
            maximum={MAX_SAMPLE_EXAMS} onChange={(count) => onSampleExamsChange(examsEnabled, { ...examSettings, count })} />}
          <SelectMenu label={labels.examSessions} icon="calendar" isLabelHidden={false} value={examSettings.placement}
            options={[
              { value: "byDate", label: labels.examPlacements.byDate },
              { value: "all", label: labels.examPlacements.all },
              ...EXAM_SESSIONS.map((value) => ({ value, label: copy.planning.sessions[value] })),
            ]} onChange={(placement) => {
              if (isSampleExamPlacement(placement)) onSampleExamsChange(examsEnabled, { ...examSettings, placement });
            }} />
          <Button type="button" label={labels.regenerateExams} variant="secondary" size="sm" className="settings-secondary-action"
            icon={<Icon name="reset" width="16" height="16" />} onClick={() => setRegeneratedExamSettings(onRegenerateSampleExams())}
            isDisabled={!examsEnabled || (examSettings.preset === "custom" && examSettings.count === 0)} />
        </div>
        <p id="sample-exams-note" className="study-card-note">
          <Icon name="info" width="16" height="16" />
          <span>{labels.examsDescription} <strong role="status">{examSettings === regeneratedExamSettings ? labels.examsRegenerated : ""}</strong></span>
        </p>
      </div>
      <div className="settings-category">
        <div className="activity-demo-previews">
          <Button type="button" label={copy.onboarding.preview} variant="secondary" size="sm" className="settings-secondary-action"
            icon={<Icon name="book" width="16" height="16" />} aria-haspopup="dialog" aria-describedby="lab-onboarding-note"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onPreviewOnboarding();
            }} />
          <Button type="button" label={labels.previewUpdate} variant="secondary" size="sm" className="settings-secondary-action"
            icon={<Icon name="info" width="16" height="16" />} aria-haspopup="dialog" aria-controls="update-available"
            onClick={(event) => {
              event.currentTarget.focus({ preventScroll: true });
              onPreviewUpdate();
            }} />
        </div>
        <p id="lab-onboarding-note" className="study-card-note">
          <Icon name="info" width="16" height="16" /><span>{copy.onboarding.previewNote}</span>
        </p>
      </div>
    </section>
  </div>;
}
