export function TilesSkeleton() {
  return (
    <div>
      <div className="page-head">
        <div>
          <div className="skeleton" style={{ width: 240, height: 28, marginBottom: 8 }} />
          <div className="skeleton" style={{ width: 320, height: 16 }} />
        </div>
      </div>
      <div className="kpi-strip">
        {[0, 1, 2, 3].map((n) => (
          <div className="kpi-card" key={n}>
            <div className="skeleton" style={{ width: 36, height: 36, borderRadius: 10 }} />
            <div style={{ flex: 1 }}>
              <div className="skeleton" style={{ width: 70, height: 12, marginBottom: 6 }} />
              <div className="skeleton" style={{ width: 48, height: 20 }} />
            </div>
          </div>
        ))}
      </div>
      <div className="tiles">
        {[0, 1, 2, 3, 4, 5].map((n) => (
          <div className="card tile" key={n} style={{ minHeight: 196 }}>
            <div className="skeleton" style={{ width: 120, height: 18 }} />
            <div className="row between" style={{ marginTop: 6 }}>
              <div>
                <div className="skeleton" style={{ width: 90, height: 13, marginBottom: 8 }} />
                <div className="skeleton" style={{ width: 84, height: 30 }} />
              </div>
              <div className="skeleton" style={{ width: 112, height: 42 }} />
            </div>
            <div className="skeleton" style={{ width: 150, height: 22, borderRadius: 999, marginTop: 4 }} />
          </div>
        ))}
      </div>
    </div>
  )
}

export function CardSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="card">
      <div className="skeleton" style={{ width: 160, height: 20, marginBottom: 16 }} />
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="skeleton" style={{ width: '100%', height: 34, marginBottom: 10 }} />
      ))}
    </div>
  )
}
