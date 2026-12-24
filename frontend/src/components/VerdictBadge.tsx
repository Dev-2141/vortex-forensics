import type { CheckStatus, Strength, Verdict } from '../lib/checks';
import { STATUS_LABEL, VERDICT_LABEL } from '../lib/checks';

const VERDICT_COLOR: Record<Verdict, string> = { ai: 'var(--ai)', fake: 'var(--fake)', real: 'var(--real-glow)', unclear: 'var(--unclear)' };
const STATUS_COLOR: Record<CheckStatus, string> = { flag: 'var(--fake)', pass: 'var(--real-glow)', inconclusive: 'var(--unclear)', 'not-run': 'rgba(255,255,255,0.42)' };
const STRENGTH_COLOR = { strong: 'var(--fake)', moderate: 'var(--unclear)', weak: 'rgba(255,255,255,0.55)' } as const;

function Pill({ color, children, large }: { color: string; children: React.ReactNode; large?: boolean }) {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: 7,
        padding: large ? '8px 16px 6px' : '3px 10px 2px',
        borderRadius: 999,
        fontFamily: 'var(--font-display)',
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        fontSize: large ? 24 : 14,
        color,
        background: `color-mix(in srgb, ${color} 12%, transparent)`,
        boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${color} 55%, transparent), inset 0 1px 0 rgba(255,255,255,0.18), 0 0 18px -6px ${color}`,
        whiteSpace: 'nowrap',
      }}
    >
      <span style={{ width: large ? 9 : 6, height: large ? 9 : 6, borderRadius: 9, background: color, boxShadow: `0 0 8px ${color}` }} />
      {children}
    </span>
  );
}

export function VerdictBadge({ verdict, large }: { verdict: Verdict; large?: boolean }) {
  return <Pill color={VERDICT_COLOR[verdict]} large={large}>{VERDICT_LABEL[verdict]}</Pill>;
}

export function StatusBadge({ status, strength }: { status: CheckStatus; strength?: Strength }) {
  return <Pill color={status === 'flag' && strength ? STRENGTH_COLOR[strength] : STATUS_COLOR[status]}>{status === 'flag' && strength ? `${strength} flag` : STATUS_LABEL[status]}</Pill>;
}

export function StrengthBadge({ strength }: { strength: Strength }) {
  return <Pill color={STRENGTH_COLOR[strength]}>{strength}</Pill>;
}

export function Chip({ color, children }: { color: string; children: React.ReactNode }) {
  return <Pill color={color}>{children}</Pill>;
}

export { VERDICT_COLOR, STATUS_COLOR, STRENGTH_COLOR };
