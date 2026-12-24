import { createRoot } from 'react-dom/client';
import '@fontsource/league-gothic/400.css';
import '@fontsource-variable/inter';
import '@fontsource/jetbrains-mono/400.css';
import './styles/global.css';
import App from './App';
import { enableLensIfSupported } from './components/Glass';

enableLensIfSupported();

// No StrictMode: its double-mounted effects would cancel the analysis that
// starts when a file arrives on the New case page.
createRoot(document.getElementById('root')!).render(<App />);
