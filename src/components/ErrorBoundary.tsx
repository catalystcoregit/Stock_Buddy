import { Component, type ReactNode } from 'react'

/** Shows a way back instead of a blank page if drawing the page fails. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() {
    if (!this.state.failed) return this.props.children
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
        <h1 className="text-xl">This page could not be shown</h1>
        <p className="max-w-sm text-sm text-mute">Your saved strategies and backtests are not affected. Reload to continue.</p>
        <button className="btn-primary" onClick={() => window.location.reload()}>Reload</button>
      </div>
    )
  }
}
