import { APP } from "./app.config";

export function App() {
  return (
    <div className="app">
      <header className="app-header">
        <h1>{APP.nameJa}</h1>
        <p>{APP.tagline}</p>
      </header>
      <main className="app-main">
        <section className="empty">
          <p>準備中です。</p>
        </section>
      </main>
    </div>
  );
}
