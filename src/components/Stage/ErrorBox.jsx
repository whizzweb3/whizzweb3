export default function ErrorBox({ label = 'Error', message }) {
  return (
    <div className="error-box">
      <div className="error-label">{label}</div>
      <div className="error-msg">{message}</div>
    </div>
  );
}
