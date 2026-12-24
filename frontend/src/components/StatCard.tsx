import { Glass } from './Glass';
import { CountUp, rise } from './Motion';

export function StatCard({ value, label, color }: { value: number; label: string; color?: string }) {
  return (
    <Glass variants={rise} interactive radius={22} whileHover={{ y: -4 }} transition={{ type: 'spring', stiffness: 300, damping: 22 }} style={{ padding: '18px 22px 16px' }}>
      <CountUp value={value} style={{ fontFamily: 'var(--font-display)', fontSize: 64, lineHeight: 0.95, color: color ?? '#fff', display: 'block', textShadow: color ? `0 0 24px ${color}55` : 'none' }} />
      <div className="label" style={{ marginTop: 4, color: 'var(--text-dim)' }}>{label}</div>
    </Glass>
  );
}
