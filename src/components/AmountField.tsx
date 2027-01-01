import { useId, useState, type ReactNode } from "react";
import { t } from "../copy.js";
import { validateAmount } from "../validation.js";

export function AmountField({
  label, value, onChange, decimals, unit, disabled = false,
  balanceRaw, maximumRaw, action, hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  decimals: number;
  unit: string;
  disabled?: boolean;
  balanceRaw?: string;
  maximumRaw?: string;
  action?: ReactNode;
  hint?: string;
}) {
  const id = useId();
  const [touched, setTouched] = useState(false);
  const issue = validateAmount(value, decimals, { balanceRaw, maximumRaw }).issue;
  const invalid = touched && !!issue;
  return (
    <div className="amount-field">
      <span><label htmlFor={id}>{label}</label>{action}</span>
      <div>
        <input
          id={id}
          inputMode="decimal"
          autoComplete="off"
          maxLength={80}
          value={value}
          disabled={disabled}
          onChange={event => {
            const nextValue = event.target.value;
            if (nextValue === "") setTouched(false);
            onChange(nextValue);
          }}
          onBlur={() => setTouched(true)}
          aria-invalid={invalid || undefined}
          aria-describedby={[id + "-unit", id + "-precision", hint ? id + "-hint" : "", invalid ? id + "-error" : ""].filter(Boolean).join(" ")}
        />
        <span className="amount-field-unit">
          <b id={id + "-unit"}>{unit}</b>
          <small id={id + "-precision"}>Max {decimals} decimal places</small>
        </span>
      </div>
      {hint && <small id={id + "-hint"}>{hint}</small>}
      {invalid && <p id={id + "-error"} className="field-error" role="alert">{t(issue!, { decimals })}</p>}
    </div>
  );
}
