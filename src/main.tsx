import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ipc } from './ipc';
import './styles.css';
import { installChromeMotion } from './motion';

installChromeMotion();

class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch() {
    ipc.revealMainWindow().catch(() => {});
  }

  render() {
    if (this.state.error) {
      return (
        <div
          style={{
            padding: 32,
            color: '#f1f5f9',
            background: '#0f1115',
            height: '100vh',
            fontFamily: 'Segoe UI, sans-serif',
          }}
        >
          <h2 style={{ marginBottom: 8, color: '#f87171' }}>Slate encountered an error</h2>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              fontSize: 12,
              color: '#94a3b8',
              background: '#161a22',
              padding: 12,
              borderRadius: 8,
              marginBottom: 16,
            }}
          >
            {this.state.error.message}
          </pre>
          <button
            onClick={() => window.location.reload()}
            style={{
              padding: '8px 16px',
              borderRadius: 8,
              border: 'none',
              background: '#38bdf8',
              color: '#0f1115',
              fontWeight: 700,
              cursor: 'pointer',
            }}
          >
            Reload Slate
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>,
);
