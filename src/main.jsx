import { StrictMode, Component } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'

// Any crash shows a friendly reload screen instead of a blank white kiosk
class ErrorBoundary extends Component {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', background: '#FBF5EA', color: '#1F3B2C', fontFamily: 'Nunito, sans-serif', textAlign: 'center', padding: 24 }}>
        <div>
          <p style={{ fontSize: 48 }}>🧋</p>
          <p style={{ fontWeight: 800, fontSize: 18 }}>Oops — something went wrong.</p>
          <button onClick={() => location.reload()} style={{ marginTop: 16, background: '#1F3B2C', color: '#FBF5EA', border: 0, borderRadius: 12, padding: '12px 24px', fontWeight: 700 }}>Tap to reload</button>
        </div>
      </div>
    )
  }
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
)
