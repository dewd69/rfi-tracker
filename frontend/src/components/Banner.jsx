export default function Banner({ type = 'info', title, message, code, onDismiss }) {
  if (!message && !title) {
    return null;
  }

  return (
    <div className={`banner banner-${type}`} role="alert">
      <div className="banner-content">
        {title && <p className="banner-title">{title}</p>}
        {message && <p className="banner-message">{message}</p>}
        {code && <span className="banner-code">{code}</span>}
      </div>
      {onDismiss && (
        <button
          type="button"
          className="banner-close"
          onClick={onDismiss}
          aria-label="Dismiss message"
        >
          ×
        </button>
      )}
    </div>
  );
}