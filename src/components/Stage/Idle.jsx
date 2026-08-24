export default function Idle({ text = 'Enter a wallet address to begin', glyph = '◎' }) {
  return (
    <div className="idle">
      <div className="idle-glyph">{glyph}</div>
      <div className="idle-text">{text}</div>
    </div>
  );
}
