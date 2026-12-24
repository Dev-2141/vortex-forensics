import { Page } from '../components/Motion';
import { GlassButton } from '../components/GlassButton';
import { Glass } from '../components/Glass';

export default function NotFound({ what = 'This page' }: { what?: string }) {
  return (
    <Page>
      <Glass className="card-pad" style={{ maxWidth: 620, margin: '80px auto', textAlign: 'center', display: 'grid', gap: 14, justifyItems: 'center', padding: 50 }}>
        <div className="display" style={{ fontSize: 120, color: 'var(--crimson-500)' }}>404</div>
        <div className="display" style={{ fontSize: 34 }}>{what} is not here</div>
        <div className="dim">Cases you open live in this browser. A case from another browser or a cleared cache will not show up.</div>
        <div className="row"><GlassButton variant="primary" to="/cases">All cases</GlassButton><GlassButton to="/">Home</GlassButton></div>
      </Glass>
    </Page>
  );
}
