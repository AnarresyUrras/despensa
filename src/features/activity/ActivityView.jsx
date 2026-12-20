import { LogList } from '../../components/LogList.jsx';

export function ActivityView({ entries, searchControl, empty, heading, t, formats }) {
  return (
    <>
      <div className="list-head">
        <h2>{heading ?? <>Bewegungen ({entries.length})</>}</h2>
        {searchControl}
      </div>
      <LogList entries={entries} empty={empty} t={t} formats={formats}/>
    </>
  );
}
