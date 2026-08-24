export default function AddressInput({ value, onChange, onSubmit, error, disabled }) {
  return (
    <div className="input-wrap">
      <label className="input-label" htmlFor="addr">Wallet address</label>
      <div className={`input-field${error ? ' err' : ''}`}>
        <input
          id="addr"
          type="text"
          placeholder="0x…"
          autoComplete="off"
          spellCheck="false"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onSubmit(); }}
        />
        <button className="scan-btn" onClick={onSubmit} disabled={disabled}>Scan →</button>
      </div>
    </div>
  );
}
