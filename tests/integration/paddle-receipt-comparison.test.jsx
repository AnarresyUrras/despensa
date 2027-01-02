import { ReceiptPreparation } from '../../src/features/receipts/ReceiptPreparation.jsx';
import { afterEach,expect,it,vi } from 'vitest';
import { cleanup,fireEvent,render,screen,within } from '@testing-library/react';
vi.mock('../../src/services/receipts/paddleReceiptReader.js',()=>({paddleReaderCompatible:()=>true,paddleReaderAvailable:async()=>true,readPaddleReceipt:vi.fn()}));
afterEach(cleanup);
function openReaderOptions(){const summary=screen.getByText('Leser, Format und Wiederherstellung');if(!summary.parentElement.open)fireEvent.click(summary);}
it('compares a conflicting reading explicitly, preserves OCR user edits and retains independent reviewed stages',async()=>{
 const photo=new File(['fictional'],'receipt.jpg',{type:'image/jpeg'}),submit=vi.fn();
 const result={text:'NORMA\nReis 1,00 € A\nSumme 3,00 €',confidence:60};
 const primary={text:'NORMA\nReis 1,00 € A\nSumme 3,00 €',confidence:90,engine:'paddle-tiny',stage:'standard',alternatives:[{text:'NORMA\nBrot 1,00 € A\nMilch 2,00 € A\nSumme 3,00 €',confidence:90,engine:'paddle-tiny',stage:'detail'}]};
 render(<ReceiptPreparation photo={photo} initialSnapshot={{result,paddleCandidate:primary}} onClose={vi.fn()} onRetake={vi.fn()} purchaseData={{storageVersion:2,retailers:[],locations:[],products:[]}} onNormalizedPurchase={submit}/>);

 fireEvent.change(screen.getByLabelText('Datum'),{target:{value:'2026-03-16'}});
 openReaderOptions();
 const preview=screen.getByRole('region',{name:'Vorschau des alternativen Lesers (PaddleOCR)'});
 fireEvent.click(within(preview).getByText('Andere Lesungen vergleichen'));
 fireEvent.click(within(preview).getByRole('button',{name:'Lesung detail als Vorschau zeigen'}));
 expect(screen.getByLabelText('Datum').value).toBe('2026-03-16');
 expect(within(preview).getByText(/Brot ·/u)).toBeTruthy();
 fireEvent.click(within(preview).getByRole('button',{name:'Diese Lesung zur Prüfung verwenden'}));
 expect(screen.getByLabelText('Datum').value).toBe('');
 fireEvent.change(screen.getByLabelText('Datum'),{target:{value:'2026-03-17'}});
 fireEvent.click(screen.getByRole('button',{name:'Vorherige Lesung und Änderungen wiederherstellen'}));
 expect(screen.getByLabelText('Datum').value).toBe('2026-03-16');
 const again=screen.getByRole('region',{name:'Vorschau des alternativen Lesers (PaddleOCR)'});
 fireEvent.click(within(again).getByText('Andere Lesungen vergleichen'));
 fireEvent.click(within(again).getByRole('button',{name:'Lesung standard als Vorschau zeigen'}));
 fireEvent.click(within(again).getByRole('button',{name:'Diese Lesung zur Prüfung verwenden'}));
 expect(screen.getByLabelText('Datum').value).toBe('');
 fireEvent.click(screen.getByRole('button',{name:'Vorherige Lesung und Änderungen wiederherstellen'}));
 const final=screen.getByRole('region',{name:'Vorschau des alternativen Lesers (PaddleOCR)'});
 fireEvent.click(within(final).getByText('Andere Lesungen vergleichen'));
 fireEvent.click(within(final).getByRole('button',{name:'Lesung detail als Vorschau zeigen'}));
 fireEvent.click(within(final).getByRole('button',{name:'Diese Lesung zur Prüfung verwenden'}));
 expect(screen.getByLabelText('Datum').value).toBe('2026-03-17');expect(submit).not.toHaveBeenCalled();
});
