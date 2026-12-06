export default function MarketPage() {
  return (
    <>
      <main className="workspace">
        <section id="stage" className="stage" aria-label="Interactive market world">
          <canvas id="terrain" aria-hidden="true"></canvas>
          <div id="landmarks" className="landmarks"></div>
          <div id="world-speech" className="world-speech"></div>
          <div className="world-caption"><i data-icon="map-pin" data-size="14"></i><p id="world-caption">Connecting to the market…</p></div>
        </section>
        <aside className="panel" aria-label="Market workspace">
          <div className="sheet-handle" aria-hidden="true"></div>
          <header className="panel-brand">
            <a className="brand" href="/town" aria-label="Common Market town"><img src="/brand.svg" alt="" width="26" height="26" /><span>Common Market</span></a>
            <span id="network" className="status-pill" data-state="connecting" data-tooltip-side="bottom"><i></i><span>Connecting</span></span>
            <button id="workspace-collapse" className="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Hide workspace" data-tooltip="Hide workspace"><i data-icon="panel-left-close" data-size="16"></i></button>
          </header>
          <div className="panel-head"><div id="tabs"></div></div>
          <div id="content" className="panel-body" aria-live="polite" tabIndex={-1}><p className="empty">Connecting to the market…</p></div>
        </aside>
        <button id="workspace-toggle" className="glass-button workspace-restore" type="button" aria-label="Show workspace" data-tooltip="Show workspace" hidden><i data-icon="panel-left-open" data-size="18"></i></button>
        <div className="top-controls">
          <div className="map-controls glass-group" role="group" aria-label="Map">
            <button id="map-home" type="button" className="glass-button" aria-label="Center map" data-tooltip="Center map · scroll or pinch to zoom" data-tooltip-side="bottom"><i data-icon="locate-fixed" data-size="18"></i></button>
            <button id="map-regions" type="button" className="glass-button" aria-label="World map" data-tooltip="World map" data-tooltip-side="bottom"><i data-icon="map" data-size="18"></i></button>
          </div>
          <div className="app-controls">
            <button id="activity" className="glass-button" type="button" aria-label="Market activity" data-tooltip="Market activity" data-tooltip-side="bottom" aria-haspopup="dialog" aria-expanded="false"><i data-icon="bell" data-size="18"></i></button>
            <button id="settings" className="glass-button" type="button" aria-label="Settings" data-tooltip="Settings" data-tooltip-side="bottom"><i data-icon="settings" data-size="18"></i></button>
            <button id="wallet" className="wallet-button" type="button">Connect wallet</button>
          </div>
        </div>
        <aside id="agent-desk-panel" className="agent-panel" aria-labelledby="agent-desk-heading" hidden></aside>
        <button id="agent-launcher" className="agent-launcher" type="button" aria-label="Your agent" data-tooltip="Your agent" data-tooltip-side="left" aria-controls="agent-desk-panel" aria-expanded="false">
          <span className="launcher-avatar"></span>
          <span className="launcher-badge" aria-hidden="true"><i data-icon="sparkles" data-size="11"></i></span>
        </button>
        <section id="catalog" className="catalog wide-panel" aria-labelledby="catalog-title" hidden>
          <header className="catalog-head wide-panel-head">
            <div><h2 id="catalog-title">Market catalog</h2><p>Review individual prices and group buys.</p></div>
            <button id="catalog-close" className="btn btn-ghost btn-icon" type="button" aria-label="Close catalog" data-tooltip="Close"><i data-icon="x"></i></button>
          </header>
          <div className="catalog-filters">
            <div className="search-field"><i data-icon="search" data-size="15"></i>
              <label className="sr-only" htmlFor="catalog-search">Search supplier bids</label>
              <input id="catalog-search" type="search" placeholder="Search by supplier or collective" />
            </div>
            <label className="sr-only" htmlFor="catalog-sort">Sort catalog</label>
            <select id="catalog-sort"><option value="activity">Group activity</option><option value="price">Lowest price</option><option value="volume">Bid minimum volume</option><option value="latency">Bid latency</option></select>
          </div>
          <div id="catalog-items" className="catalog-items wide-panel-body"></div>
        </section>
        <section id="collective-panel" className="wide-panel" aria-labelledby="collective-panel-title" hidden>
          <header className="wide-panel-head">
            <div><h2 id="collective-panel-title" tabIndex={-1}></h2><p id="collective-panel-room"></p></div>
            <button id="collective-panel-close" className="btn btn-ghost btn-icon" type="button" aria-label="Close collective view" data-tooltip="Close"><i data-icon="x"></i></button>
          </header>
          <div id="collective-panel-content" className="wide-panel-body collective-view"></div>
        </section>
      </main>
      <div id="toasts" className="toast-region" role="status" aria-live="polite"></div>
      <dialog id="dialog" aria-labelledby="dialog-title">
        <header className="dialog-head"><h2 id="dialog-title"></h2><button id="dialog-close" className="btn btn-ghost btn-icon btn-sm" type="button" aria-label="Close dialog" data-tooltip="Close"><i data-icon="x"></i></button></header>
        <div id="dialog-content" className="dialog-body"></div>
      </dialog>
    </>
  )
}
