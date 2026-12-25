import React from 'react';

export function PanelTitle({ icon: Icon, title, note, className = '' }) {
  return (
    <div className={`panel-title ${className}`}>
      <div><Icon size={18} /><h2>{title}</h2></div>
      {note && <span className="panel-title-note">{note}</span>}
    </div>
  );
}
