import {ReceiptPreparation} from '../../src/features/receipts/ReceiptPreparation.jsx';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import {cleanup,fireEvent,render,screen,waitFor,within} from '@testing-library/react';
import {paddleReaderCompatible,paddleReaderAvailable,readPaddleReceipt} from '../../src/services/receipts/paddleReceiptReader.js';
import {recognizeReceipt} from '../../src/services/receipts/ocrService.js';
vi.mock('../../src/services/receipts/paddleReceiptReader.js',()=>({paddleReaderCompatible:vi.fn(),paddleReaderAvailable:vi.fn(),readPaddleReceipt:vi.fn()}));
vi.mock('../../src/services/receipts/ocrService.js',()=>({recognizeReceipt:vi.fn()}));
const paddle={text:'NORMA\nReis 1,00 € A\nSumme 3,00 €',engine:'paddle-tiny',stage:'standard',confidence:90};
const tesseract={text:'NORMA\nBrot 1,00 € A\nMilch 2,00 € A\nSumme 3,00 €',confidence:90};
function open(initialSnapshot={}){const photo=new File(['fictional'],'receipt.jpg',{type:'image/jpeg'}),submit=vi.fn(),snapshot=vi.fn();const view=render(<ReceiptPreparation photo={photo} initialSnapshot={initialSnapshot} onSnapshot={snapshot} onClose={vi.fn()} onRetake={vi.fn()} purchaseData={{storageVersion:2,retailers:[],locations:[],products:[]}} onNormalizedPurchase={submit}/>);return {...view,submit,snapshot};}
beforeEach(()=>{vi.clearAllMocks();paddleReaderCompatible.mockReturnValue(true);paddleReaderAvailable.mockResolvedValue(true);readPaddleReceipt.mockResolvedValue(paddle);recognizeReceipt.mockResolvedValue(tesseract);});afterEach(cleanup);
describe('Paddle default receipt reader',()=>{
 it('reads with Paddle exactly once even if unreconciled, and only tries Tesseract explicitly without replacing corrections',async()=>{
  const {submit}=open();await screen.findByText('Hauptleser: PaddleOCR');expect(readPaddleReceipt).toHaveBeenCalledTimes(1);expect(recognizeReceipt).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Einkauf prüfen'}));fireEvent.change(screen.getByLabelText('Datum'),{target:{value:'2026-03-16'}});
  fireEvent.click(screen.getByRole('button',{name:'Tesseract ausprobieren'}));const preview=await screen.findByRole('region',{name:'Vorschau des alternativen Lesers (Tesseract)'});
  expect(screen.getByLabelText('Datum').value).toBe('2026-03-16');expect(recognizeReceipt).toHaveBeenCalledTimes(1);
  fireEvent.click(within(preview).getByRole('button',{name:'Diese Lesung zur Prüfung verwenden'}));expect(screen.getByLabelText('Datum').value).toBe('');
  fireEvent.click(screen.getByRole('button',{name:'Vorherige Lesung und Änderungen wiederherstellen'}));expect(screen.getByLabelText('Datum').value).toBe('2026-03-16');expect(readPaddleReceipt).toHaveBeenCalledTimes(1);expect(submit).not.toHaveBeenCalled();
 });
 it.each(['unavailable','failure','empty','unsupported','manifest error'])('uses exactly one fallback after %s',async(mode)=>{
  if(mode==='unavailable')paddleReaderAvailable.mockResolvedValue(false);
  if(mode==='failure')readPaddleReceipt.mockRejectedValue(new Error('worker offline'));
  if(mode==='empty')readPaddleReceipt.mockResolvedValue({text:''});
  if(mode==='unsupported')paddleReaderCompatible.mockReturnValue(false);
  if(mode==='manifest error')paddleReaderAvailable.mockRejectedValue(new Error('offline'));
  open();await screen.findByText('Leser: Tesseract');expect(screen.getByText('PaddleOCR war nicht verfügbar. Tesseract wird als Ersatz verwendet.')).toBeTruthy();expect(recognizeReceipt).toHaveBeenCalledTimes(1);
  expect(readPaddleReceipt).toHaveBeenCalledTimes(['failure','empty'].includes(mode)?1:0);
 });
 it('automatically compares a grossly incomplete long receipt and keeps an observed unnamed amount editable',async()=>{
  const text=['REWE','BROT 1,00',...Array.from({length:24},(_,i)=>'TESTWARE '+i),'SUMME EUR 12,00'].join('\n');
  readPaddleReceipt.mockResolvedValue({text,engine:'paddle-tiny',stage:'standard',confidence:90});
  const columnRows=Array.from({length:12},(_,i)=>({name:i===3?null:'TESTWARE '+i,money:'1,00',detail:null}));
  recognizeReceipt.mockResolvedValue({text:['REWE',...columnRows.map(r=>r.name?r.name+' '+r.money:r.money),'SUMME 12,00'].join('\n'),columnRows,confidence:80});
  const {submit}=open();
  await screen.findByText('Leser: Tesseract');
  expect(screen.getByText(/Bei 1 Positionen fehlt eine sichere Bezeichnung/)).toBeTruthy();
  expect(screen.getByText(/Positionen: 12.*12,00/)).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'Einkauf prüfen'}));
  const names=screen.getAllByLabelText('Beschreibung',{exact:true});
  expect(names).toHaveLength(12);expect(names[3].value).toBe('');expect(names[3].required).toBe(true);
  expect(screen.getAllByLabelText('Betrag (€)',{exact:true})[3].value).toBe('1.00');
  fireEvent.change(names[3],{target:{value:'Geprüfter Testartikel'}});
  expect(submit).not.toHaveBeenCalled();expect(recognizeReceipt).toHaveBeenCalledTimes(1);
 });
 it('restores a saved Paddle result and manually edited receipt without reading again',async()=>{
  const initial=open({result:paddle});await screen.findByText('Hauptleser: PaddleOCR');fireEvent.click(screen.getByRole('button',{name:'Einkauf prüfen'}));fireEvent.change(screen.getByLabelText('Datum'),{target:{value:'2026-03-16'}});await waitFor(()=>expect(initial.snapshot.mock.calls.at(-1)[0].formDraft.date).toBe('2026-03-16'));const saved=initial.snapshot.mock.calls.at(-1)[0];initial.unmount();open(saved);expect(screen.getByLabelText('Datum').value).toBe('2026-03-16');expect(readPaddleReceipt).not.toHaveBeenCalled();expect(recognizeReceipt).not.toHaveBeenCalled();
 });
 it('compares existing primary Paddle stages without launching either reader',async()=>{
  open({result:{...paddle,alternatives:[{...paddle,stage:'detail',text:tesseract.text}]}});fireEvent.click(screen.getByRole('button',{name:'Andere PaddleOCR-Lesungen vergleichen'}));const preview=await screen.findByRole('region',{name:'Vorschau des alternativen Lesers (PaddleOCR)'});expect(within(preview).getByText(/Brot ·/u)).toBeTruthy();expect(readPaddleReceipt).not.toHaveBeenCalled();expect(recognizeReceipt).not.toHaveBeenCalled();
 });
 it('reuses an explicitly read Tesseract candidate when comparing existing Paddle stages',async()=>{
  open({result:{...paddle,alternatives:[{...paddle,stage:'detail',text:'NORMA\nReis 3,00 € A\nSumme 3,00 €'}]}});
  fireEvent.click(screen.getByRole('button',{name:'Tesseract ausprobieren'}));await screen.findByRole('region',{name:'Vorschau des alternativen Lesers (Tesseract)'});
  fireEvent.click(screen.getByRole('button',{name:'Andere PaddleOCR-Lesungen vergleichen'}));await screen.findByRole('region',{name:'Vorschau des alternativen Lesers (PaddleOCR)'});
  fireEvent.click(screen.getByRole('button',{name:'Tesseract ausprobieren'}));await screen.findByRole('region',{name:'Vorschau des alternativen Lesers (Tesseract)'});
  expect(recognizeReceipt).toHaveBeenCalledTimes(1);expect(readPaddleReceipt).not.toHaveBeenCalled();
 });
 it('aborts primary read on unmount and never launches a fallback after cancellation',async()=>{
  let signal;readPaddleReceipt.mockImplementation((_photo,options)=>{signal=options.signal;return new Promise((_res,reject)=>signal.addEventListener('abort',()=>reject(Error('aborted')),{once:true}));});const view=open();await waitFor(()=>expect(signal).toBeTruthy());view.unmount();expect(signal.aborted).toBe(true);await Promise.resolve();expect(recognizeReceipt).not.toHaveBeenCalled();
 });
});
