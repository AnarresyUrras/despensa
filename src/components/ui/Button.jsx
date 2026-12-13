export function Button({ variant = 'primary', type = 'button', pending = false, disabled, className = '', children, ...props }) {
  const legacyClass = variant === 'primary' || variant === 'secondary' ? variant : '';
  return (
    <button
      {...props}
      type={type}
      className={`ui-button ui-button--${variant} ${legacyClass} ${className}`.trim()}
      disabled={disabled || pending}
      aria-busy={pending || undefined}
    >
      {children}
    </button>
  );
}

export function IconButton({ label, className = '', children, ...props }) {
  return (
    <Button {...props} variant="ghost" className={`icon-btn ui-icon-button ${className}`.trim()} aria-label={label} title={label}>
      {children}
    </Button>
  );
}
