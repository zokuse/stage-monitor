import React from 'react';

interface ErrorBoundaryState {
  error: Error | null;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  public state: ErrorBoundaryState = { error: null };

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  public render() {
    if (!this.state.error) {
      return this.props.children;
    }

    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'grid',
          placeItems: 'center',
          background: '#07090E',
          color: '#F1F5F9',
          padding: 24,
        }}
      >
        <div
          style={{
            maxWidth: 520,
            width: '100%',
            padding: 24,
            borderRadius: 14,
            background: '#0E1420',
            border: '1px solid rgba(239, 68, 68, 0.45)',
            boxShadow: '0 20px 50px rgba(0, 0, 0, 0.6)',
          }}
        >
          <h2 style={{ margin: '0 0 8px', fontSize: 18, color: '#FCA5A5' }}>
            StageMonitor UI Error
          </h2>
          <p style={{ margin: '0 0 16px', fontSize: 13, color: '#CBD5E1', lineHeight: 1.5 }}>
            {this.state.error.message || 'An unexpected rendering error occurred.'}
          </p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => window.location.reload()}
            >
              Reload StageMonitor
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => this.setState({ error: null })}
            >
              Try Recover
            </button>
          </div>
        </div>
      </div>
    );
  }
}
