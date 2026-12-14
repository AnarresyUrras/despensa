import { useEffect, useRef, useState } from 'react';
import { createRecipePdfImport } from './recipePdfImport.js';

export function useRecipePdfImport() {
  const [state, setState] = useState({ status: 'idle' });
  const task = useRef(null);
  useEffect(() => () => task.current?.dispose(), []);

  function select(file) {
    if (!task.current) task.current = createRecipePdfImport({ onChange: setState });
    void task.current.select(file);
  }
  function accept() { return task.current?.accept() ?? null; }
  function skip() { task.current?.skip(); }
  const blocked = ['reading', 'review', 'error'].includes(state.status);
  return { state, select, accept, skip, blocked };
}
