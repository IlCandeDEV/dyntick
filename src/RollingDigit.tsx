export function RollingDigit({ digit }: { digit: string }) {
  return <span className="rolling-digit"><span className="digit-glyph" key={digit}>{digit}</span></span>;
}
