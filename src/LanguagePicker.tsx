import { SelectMenu } from "./SelectMenu.tsx";
import { LANGUAGE_OPTIONS } from "./i18n.ts";
import { isLanguage, type Language } from "./timer.ts";

export function LanguagePicker({ language, label, onChange, disabled = false }: {
  language: Language;
  label: string;
  onChange: (language: Language) => void;
  disabled?: boolean;
}) {
  return (
    <SelectMenu label={label} icon="globe" className="language-picker" isLabelHidden={false} value={language} isDisabled={disabled}
      options={[...LANGUAGE_OPTIONS]} onChange={(value) => { if (isLanguage(value)) onChange(value); }}
      data-testid="language-selector" />
  );
}
