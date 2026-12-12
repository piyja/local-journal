import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
import "./polish.css";
import "./auth.css";

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <main className="login-screen">
          <section className="login-card" role="alert">
            <span className="brand-mark">!</span>
            <h1>Stillnote hit a display error</h1>
            <p>Your journal data is safe. Reload the page to try again.</p>
            <button className="save-button" onClick={() => window.location.reload()}>
              Reload Stillnote
            </button>
          </section>
        </main>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <AppErrorBoundary>
      <App />
    </AppErrorBoundary>
  </React.StrictMode>,
);
