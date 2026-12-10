import React from 'react';
import { LogList } from '../../components/LogList.jsx';

export function ActivityView({ entries, searchControl, empty }) {
  return (
    <>
      <div className="list-head">
        <h2>Bewegungen ({entries.length})</h2>
        {searchControl}
      </div>
      <LogList entries={entries} empty={empty}/>
    </>
  );
}
