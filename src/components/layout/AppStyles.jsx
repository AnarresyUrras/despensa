
export function AppStyles() {
  return (
    <style>{`
      .dashboard-content{border:0;padding:0;margin:0;min-width:0}
      button.stat{text-align:left;color:inherit;min-width:0;overflow-wrap:anywhere;transition:border-color .15s,background-color .15s,box-shadow .15s}
      button.stat:enabled:hover{border-color:var(--color-focus);background:var(--color-hover);box-shadow:0 2px 6px #176c501a}
      button.stat:enabled:active{background:var(--color-selected)}
      button.stat:focus-visible{outline:2px solid var(--color-focus);outline-offset:3px}
      .offer-grid{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1.5fr);gap:20px;align-items:start}
      @media(max-width:860px){.offer-grid{grid-template-columns:1fr}}
      .price-table{width:100%;border-collapse:collapse;font-size:14px}
      .price-table th{text-align:left;font-weight:600;font-size:12px;color:var(--color-muted);padding:6px 8px;border-bottom:1px solid var(--color-divider);white-space:nowrap}
      .price-table td{padding:6px 8px;border-bottom:1px solid var(--color-divider);white-space:nowrap;vertical-align:middle}
      .price-table tr.best td{background:var(--color-hover)}
      .stock-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px}
      .stock-card{border:1px solid var(--color-divider);border-radius:12px;padding:10px;background:var(--color-surface);display:flex;flex-direction:column;gap:6px}
      .stock-card .sc-name{font-size:14px;line-height:1.2}
      .stock-card .sc-row{display:flex;justify-content:space-between;align-items:center;font-size:13px}
      .stock-card .sc-row button{padding:2px 6px}
      .stock-card .sc-actions{display:flex;gap:6px;justify-content:flex-end;margin-top:auto}
      .cook-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:12px;margin-top:12px}
      .cook-card{border:1px solid var(--color-divider);border-radius:12px;padding:12px;background:var(--color-surface);display:flex;flex-direction:column;gap:8px;min-height:140px}
      .cook-ings{margin:0;padding-left:18px;font-size:13px}
      .meal-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:10px}
      .meal-card{border:1px solid var(--color-divider);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:6px;min-height:230px;background:var(--color-surface)}
      .meal-card .plan-photo{height:84px}
      .meal-card .meal-actions{display:flex;gap:6px;flex-wrap:wrap;margin-top:auto}
      .plan-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;margin-top:12px}
      .plan-card{border:1px solid var(--color-divider);border-radius:12px;padding:10px;display:flex;flex-direction:column;gap:4px;min-height:170px;background:var(--color-surface)}
      .plan-card.today{border:2px solid var(--color-primary)}
      .plan-head{display:flex;justify-content:space-between;align-items:center;font-size:13px}
      .plan-photo{height:70px;border-radius:8px;overflow:hidden;background:var(--color-hover);display:flex;align-items:center;justify-content:center;color:var(--color-primary)}
      .plan-photo img{width:100%;height:100%;object-fit:cover}
      .plan-name{font-size:14px;line-height:1.2}
      .plan-add{flex:1;border:2px dashed var(--color-control-border);background:transparent;border-radius:10px;cursor:pointer;color:var(--color-primary);display:flex;align-items:center;justify-content:center;gap:6px;font-weight:600;min-height:100px}
    `}</style>
  );
}
