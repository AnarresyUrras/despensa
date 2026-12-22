import { useId } from 'react';

export function FormField({ as: Control = 'input', label, hint, error, id, children, 'aria-describedby': describedBy, 'aria-invalid': invalid, ...props }) {
  const generatedId = useId();
  const controlId = id ?? generatedId;
  const labelId = `${controlId}-label`;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const description = [describedBy, hint && hintId, error && errorId].filter(Boolean).join(' ');

  return (
    <label className="ui-field" htmlFor={controlId}>
      <span id={labelId}>{label}</span>
      <Control
        {...props}
        id={controlId}
        aria-labelledby={labelId}
        aria-describedby={description || undefined}
        aria-invalid={error ? true : invalid}
      >
        {children}
      </Control>
      {hint && <small id={hintId} className="ui-field-hint">{hint}</small>}
      {error && <small id={errorId} className="ui-field-error" role="alert">{error}</small>}
    </label>
  );
}
