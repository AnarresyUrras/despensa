import React, { useEffect, useMemo, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { Archive, Snowflake, Tags, ShoppingCart, LayoutDashboard, Plus, Search, Minus, Trash2, Check, Cloud, CloudOff, LogOut, RefreshCw, Package, AlertTriangle } from 'lucide-react';
import initial from '../data/initial-data.json';

const URL = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;
const supabase = URL && KEY ? createClient(URL, KEY) : null;
const LOCAL_KEY = 'vorratsmanager-v1';
const emptyData = () => structuredClone(initial);
const euro = n => Number(n || 0).toLocaleString('de-DE',{style:'currency',currency:'EUR'});
const today = () => new Date().toISOString().slice(0,10);
const daysSince = d => Math.floor((Date.now()-new Date(d+'T00:00:00').getTime())/86400000);
const defaultStock = (name, location='Despensa') => ({id:crypto.randomUUID(),name,location,closed:0,opened:0,unit:'paquetes',expiry:'',notes:''});

function App(){
 const [tab,setTab]=useState('home'), [data,setData]=useState(()=>{try{return JSON.parse(localStorage.getItem(LOCAL_KEY))||emptyData()}catch{return emptyData()}});
 const [session,setSession]=useState(null), [household,setHousehold]=useState(null), [cloudReady,setCloudReady]=useState(false);
 const [authMode,setAuthMode]=useState('login'), [email,setEmail]=useState(''), [password,setPassword]=useState(''), [houseName,setHouseName]=useState('Nuestra casa'), [joinCode,setJoinCode]=useState('');
 const [message,setMessage]=useState(''), [busy,setBusy]=useState(false), [search,setSearch]=useState('');
 const [stockForm,setStockForm]=useState({name:'',location:'Despensa',closed:'1',opened:'0',unit:'paquetes',expiry:''});
 const [mealForm,setMealForm]=useState({name:'',date:today(),portions:'1',location:'Congelador grande',box:''});
 const [offerPrice,setOfferPrice]=useState({}), [shoppingName,setShoppingName]=useState('');
 const [catalogForm,setCatalogForm]=useState({name:'',size:'',unit:'g',usual:'',target:'',location:'Despensa'});

 useEffect(()=>{localStorage.setItem(LOCAL_KEY,JSON.stringify(data))},[data]);
 useEffect(()=>{
  if(!supabase)return;
  supabase.auth.getSession().then(({data:{session}})=>setSession(session));
  const {data:sub}=supabase.auth.onAuthStateChange((_e,s)=>{setSession(s);setHousehold(null);setCloudReady(false)});
  return ()=>sub.subscription.unsubscribe();
 },[]);
 useEffect(()=>{
  if(!supabase||!session)return;
  (async()=>{
   const {data:mem,error}=await supabase.from('household_members').select('household_id, households(id,name,join_code)').eq('user_id',session.user.id).limit(1).maybeSingle();
   if(error){setMessage(error.message);return}
   if(mem?.households){setHousehold(mem.households);await loadCloud(mem.household_id)}
  })();
 },[session]);
 async function loadCloud(hid){
  const {data:row,error}=await supabase.from('household_data').select('data').eq('household_id',hid).maybeSingle();
  if(error){setMessage(error.message);return}
  const cloudData = row?.data && Object.keys(row.data).length ? row.data : emptyData();
  if(!row?.data || !Object.keys(row.data).length) await supabase.from('household_data').upsert({household_id:hid,data:cloudData});
  setData(cloudData);
  setCloudReady(true);
  const channel=supabase.channel('household-'+hid).on('postgres_changes',{event:'UPDATE',schema:'public',table:'household_data',filter:`household_id=eq.${hid}`},payload=>{if(payload.new?.data)setData(payload.new.data)}).subscribe();
  window.__vorratsChannel=channel;
 }
 async function pushCloud(next){
  if(!supabase||!household||!cloudReady)return;
  const {error}=await supabase.from('household_data').upsert({household_id:household.id,data:next,updated_at:new Date().toISOString()});
  if(error)setMessage('Error sincronizando: '+error.message);
 }
 function update(mutator){setData(prev=>{const next=structuredClone(prev);mutator(next);pushCloud(next);return next})}
 async function auth(){
  setBusy(true);setMessage('');
  const fn=authMode==='signup'?supabase.auth.signUp({email,password}):supabase.auth.signInWithPassword({email,password});
  const {error}=await fn;setBusy(false);setMessage(error?error.message:'Cuenta procesada. Si te has registrado, revisa tu correo si Supabase solicita confirmación.');
 }
 async function createHome(){
  setBusy(true);const {data:hid,error}=await supabase.rpc('create_household',{household_name:houseName});
  setBusy(false);if(error){setMessage(error.message);return}
  const {data:h}=await supabase.from('households').select('*').eq('id',hid).single();setHousehold(h);await loadCloud(hid);
 }
 async function joinHome(){
  setBusy(true);const {data:hid,error}=await supabase.rpc('join_household',{invite_code:joinCode.trim().toUpperCase()});
  setBusy(false);if(error){setMessage(error.message);return}
  const {data:h}=await supabase.from('households').select('*').eq('id',hid).single();setHousehold(h);await loadCloud(hid);
 }
 async function logout(){await supabase?.auth.signOut();setHousehold(null);setCloudReady(false)}
 function resetDemo(){if(confirm('¿Restaurar los datos iniciales? Se perderán los cambios locales.'))setData(emptyData())}

 const stockFiltered=useMemo(()=>data.stock.filter(x=>x.name.toLowerCase().includes(search.toLowerCase())),[data.stock,search]);
 const mealsFiltered=useMemo(()=>data.freezerMeals.filter(x=>x.name.toLowerCase().includes(search.toLowerCase())),[data.freezerMeals,search]);
 const totalPortions=data.freezerMeals.reduce((a,x)=>a+Number(x.portions||0),0);
 const totalStockUnits=data.stock.reduce((a,x)=>a+Number(x.closed||0)+Number(x.opened||0),0);
 const nav=[['home','Resumen',LayoutDashboard],['stock','Despensa',Archive],['freezer','Congelador',Snowflake],['offers','Ofertas',Tags],['shopping','Compra',ShoppingCart]];
 const addStock=e=>{e.preventDefault();if(!stockForm.name.trim())return;update(d=>d.stock.push({...defaultStock(stockForm.name.trim(),stockForm.location),closed:Math.max(0,+stockForm.closed||0),opened:Math.max(0,+stockForm.opened||0),unit:stockForm.unit,expiry:stockForm.expiry}));setStockForm({...stockForm,name:'',closed:'1',opened:'0',expiry:''})};
 const addMeal=e=>{e.preventDefault();if(!mealForm.name.trim())return;update(d=>d.freezerMeals.push({id:crypto.randomUUID(),name:mealForm.name.trim(),date:mealForm.date,portions:Math.max(0,+mealForm.portions||0),location:mealForm.location,box:mealForm.box,photo:'',recipeUrl:'',recipeText:''}));setMealForm({...mealForm,name:'',portions:'1',box:''})};
 const addCatalog=e=>{e.preventDefault();if(!catalogForm.name.trim()||!(+catalogForm.usual>0))return;update(d=>d.catalog.push({id:crypto.randomUUID(),name:catalogForm.name.trim(),packSize:+catalogForm.size||1,unit:catalogForm.unit,usualPrice:+catalogForm.usual,bestPrice:+catalogForm.usual,targetPrice:+catalogForm.target||+catalogForm.usual*.8,bought8Weeks:0,defaultLocation:catalogForm.location}));setCatalogForm({...catalogForm,name:'',size:'',usual:'',target:''})};
 const addToStock=(product)=>{update(d=>{let s=d.stock.find(x=>x.name===product.name&&x.location===product.defaultLocation);if(!s){s=defaultStock(product.name,product.defaultLocation);d.stock.push(s)}s.closed+=1})};
 const addShopping=e=>{e.preventDefault();if(!shoppingName.trim())return;update(d=>d.shopping.push({id:crypto.randomUUID(),name:shoppingName.trim(),done:false,qty:1}));setShoppingName('')};
 const setOffer=(id,value)=>setOfferPrice(p=>({...p,[id]:value}));
 const checkOffer=(p)=>{const v=Number(String(offerPrice[p.id]||'').replace(',','.'));if(!v)return null;if(v<=p.targetPrice)return {kind:'good',label:'Muy buena oferta: comprar si hace falta'};if(v<=p.usualPrice*.92)return {kind:'mid',label:'Descuento moderado'};if(v<p.usualPrice)return {kind:'mid',label:'Pequeño descuento; no hace falta acumular'};return {kind:'bad',label:'No es una oferta real'}};
 const offerStock=(p)=>data.stock.filter(s=>s.name===p.name).reduce((a,s)=>a+s.closed+s.opened,0);

 if(supabase&&!session)return <div className="auth-wrap"><div className="auth card"><div className="brand"><Snowflake/> Vorratsmanager</div><h1>{authMode==='login'?'Entrar':'Crear cuenta'}</h1><p>Acceso privado para vuestro hogar.</p><form onSubmit={e=>{e.preventDefault();auth()}}><label>Correo electrónico<input type="email" required value={email} onChange={e=>setEmail(e.target.value)}/></label><label>Contraseña<input type="password" minLength="6" required value={password} onChange={e=>setPassword(e.target.value)}/></label><button className="primary" disabled={busy}>{busy?'Un momento…':authMode==='login'?'Entrar':'Registrarme'}</button></form><button className="link" onClick={()=>setAuthMode(authMode==='login'?'signup':'login')}>{authMode==='login'?'Crear una cuenta':'Ya tengo una cuenta'}</button>{message&&<p className="notice">{message}</p>}</div></div>;

 return <div className="app">
  <header><div className="brand"><span className="brand-icon"><Snowflake size={20}/></span><div><b>Vorratsmanager</b><small>Inventario y ahorro doméstico</small></div></div><div className="header-right"><span className={supabase?(cloudReady?'sync':'sync pending'):'local'}>{supabase?(cloudReady?<><Cloud size={15}/> Sincronizado</>:<><RefreshCw size={15}/> Conectando</>):<><CloudOff size={15}/> Modo local</>}</span>{session&&<button className="icon-btn" title="Cerrar sesión" onClick={logout}><LogOut size={17}/></button>}</div></header>
  {supabase&&!household&&session&&<div className="setup card"><h2>Configurar vuestro hogar</h2><p>Crea un hogar y comparte el código con user-b, o introduce el código que te haya enviado.</p><div className="setup-grid"><form onSubmit={e=>{e.preventDefault();createHome()}}><h3>Crear hogar</h3><input value={houseName} onChange={e=>setHouseName(e.target.value)} placeholder="Nombre del hogar"/><button className="primary" disabled={busy}>Crear hogar</button></form><form onSubmit={e=>{e.preventDefault();joinHome()}}><h3>Unirme a un hogar</h3><input value={joinCode} onChange={e=>setJoinCode(e.target.value)} placeholder="Código de invitación"/><button className="secondary" disabled={busy}>Unirme</button></form></div>{message&&<p className="notice">{message}</p>}</div>}
  <nav>{nav.map(([id,label,Icon])=><button key={id} className={tab===id?'active':''} onClick={()=>{setTab(id);setSearch('')}}><Icon size={17}/><span>{label}</span></button>)}</nav>
  <main>
   {message&&!household&&<div className="notice">{message}</div>}
   {tab==='home'&&<><div className="page-title"><div><p className="eyebrow">VISTA GENERAL</p><h1>¿Qué tenemos en casa?</h1><p>Una visión rápida de despensa, congelador y compras.</p></div></div><div className="stats"><div className="stat"><span>Productos registrados</span><b>{data.stock.length}</b><small>{totalStockUnits} unidades aproximadas</small></div><div className="stat"><span>Raciones congeladas</span><b>{totalPortions}</b><small>{data.freezerMeals.length} platos preparados</small></div><div className="stat"><span>Productos en catálogo</span><b>{data.catalog.length}</b><small>Con precios de referencia</small></div><div className="stat"><span>Lista de compra</span><b>{data.shopping.filter(x=>!x.done).length}</b><small>Pendientes</small></div></div><div className="two-col"><section className="card"><h2>Consumir primero</h2>{[...data.freezerMeals].filter(x=>x.portions>0).sort((a,b)=>a.date.localeCompare(b.date)).slice(0,4).map(x=><div className="compact-row" key={x.id}><span className="dot" data-age={daysSince(x.date)>180?'old':daysSince(x.date)>90?'mid':'new'}></span><div><b>{x.name}</b><small>{x.date} · {x.portions} raciones</small></div></div>)}{!data.freezerMeals.length&&<p className="muted">Todavía no hay platos.</p>}</section><section className="card"><h2>Lista de compra pendiente</h2>{data.shopping.filter(x=>!x.done).slice(0,5).map(x=><div className="compact-row" key={x.id}><span className="dot"></span><b>{x.name}</b></div>)}{!data.shopping.some(x=>!x.done)&&<p className="muted">No hay productos pendientes.</p>}</section></div><div className="card tip"><AlertTriangle size={18}/><div><b>Consejo para ahorrar</b><p>Antes de comprar una oferta, comprobad las existencias. La app muestra el stock registrado junto al precio objetivo.</p></div></div></>}
   {tab==='stock'&&<><div className="page-title"><div><p className="eyebrow">INVENTARIO</p><h1>Despensa</h1><p>Control sencillo: paquetes cerrados y abiertos.</p></div></div><form className="form-card card" onSubmit={addStock}><h2><Plus size={18}/> Añadir producto</h2><div className="form-grid"><label>Producto<input required placeholder="Ej. Arroz basmati" value={stockForm.name} onChange={e=>setStockForm({...stockForm,name:e.target.value})}/></label><label>Ubicación<select value={stockForm.location} onChange={e=>setStockForm({...stockForm,location:e.target.value})}><option>Despensa</option><option>Congelador</option><option>Nevera</option></select></label><label>Paquetes cerrados<input type="number" min="0" value={stockForm.closed} onChange={e=>setStockForm({...stockForm,closed:e.target.value})}/></label><label>Paquetes abiertos<input type="number" min="0" value={stockForm.opened} onChange={e=>setStockForm({...stockForm,opened:e.target.value})}/></label><label>Unidad<select value={stockForm.unit} onChange={e=>setStockForm({...stockForm,unit:e.target.value})}><option>paquetes</option><option>latas</option><option>tarros</option><option>bolsas</option><option>unidades</option><option>cajas</option></select></label><label>Caducidad (opcional)<input type="date" value={stockForm.expiry} onChange={e=>setStockForm({...stockForm,expiry:e.target.value})}/></label></div><button className="primary"><Plus size={16}/> Guardar en inventario</button></form><div className="list-head"><h2>Lo que hay en casa ({data.stock.length})</h2><div className="search"><Search size={16}/><input placeholder="Buscar producto…" value={search} onChange={e=>setSearch(e.target.value)}/></div></div>{stockFiltered.map(x=><div className="item-row card" key={x.id}><div className="item-main"><Package/><div><b>{x.name}</b><small>{x.location} · {x.closed} cerrados · {x.opened} abiertos {x.expiry?'· Caduca '+x.expiry:''}</small></div></div><div className="actions"><button title="Consumir paquete abierto" onClick={()=>update(d=>{const a=d.stock.find(s=>s.id===x.id);if(a.opened>0)a.opened--})}><Minus size={16}/> abierto</button><button title="Consumir paquete cerrado" onClick={()=>update(d=>{const a=d.stock.find(s=>s.id===x.id);if(a.closed>0)a.closed--})}><Minus size={16}/> cerrado</button><button className="danger-icon" onClick={()=>update(d=>d.stock=d.stock.filter(s=>s.id!==x.id))}><Trash2 size={16}/></button></div></div>)}</>}
   {tab==='freezer'&&<><div className="page-title"><div><p className="eyebrow">CONGELADOR</p><h1>Platos preparados</h1><p>{totalPortions} raciones disponibles · Congelador grande y pequeño.</p></div></div><form className="form-card card" onSubmit={addMeal}><h2><Plus size={18}/> Registrar preparación</h2><div className="form-grid"><label>Nombre del plato<input required value={mealForm.name} onChange={e=>setMealForm({...mealForm,name:e.target.value})} placeholder="Ej. Lentejas"/></label><label>Fecha de preparación<input type="date" value={mealForm.date} onChange={e=>setMealForm({...mealForm,date:e.target.value})}/></label><label>Raciones<input type="number" min="0" value={mealForm.portions} onChange={e=>setMealForm({...mealForm,portions:e.target.value})}/></label><label>Ubicación<select value={mealForm.location} onChange={e=>setMealForm({...mealForm,location:e.target.value})}><option>Congelador grande</option><option>Congelador pequeño</option></select></label><label>Caja<input value={mealForm.box} onChange={e=>setMealForm({...mealForm,box:e.target.value})} placeholder="Opcional"/></label></div><button className="primary"><Plus size={16}/> Guardar plato</button></form><div className="list-head"><h2>Existencias ({data.freezerMeals.length})</h2><div className="search"><Search size={16}/><input placeholder="Buscar plato…" value={search} onChange={e=>setSearch(e.target.value)}/></div></div>{mealsFiltered.map(x=><div className="item-row card" key={x.id}><div className="item-main"><Snowflake/><div><b>{x.name}</b><small>{x.date} · {x.location} {x.box?'· '+x.box:''} · {daysSince(x.date)} días</small></div></div><div className="portion"><b>{x.portions}</b><small>raciones</small></div><div className="actions"><button disabled={x.portions<=0} onClick={()=>update(d=>{d.freezerMeals.find(m=>m.id===x.id).portions--})}><Minus size={16}/> Sacar 1</button><button onClick={()=>update(d=>d.freezerMeals.find(m=>m.id===x.id).portions++)}><Plus size={16}/> Añadir</button><button className="danger-icon" onClick={()=>update(d=>d.freezerMeals=d.freezerMeals.filter(m=>m.id!==x.id))}><Trash2 size={16}/></button></div></div>)}</>}
   {tab==='offers'&&<><div className="page-title"><div><p className="eyebrow">COMPRAR MEJOR</p><h1>Ofertas y precios</h1><p>Compara una oferta con vuestro precio habitual y el objetivo (−20 % por defecto).</p></div></div><form className="form-card card" onSubmit={addCatalog}><h2><Plus size={18}/> Nuevo producto en seguimiento</h2><div className="form-grid"><label>Nombre<input required value={catalogForm.name} onChange={e=>setCatalogForm({...catalogForm,name:e.target.value})}/></label><label>Tamaño del envase<input type="number" min="1" value={catalogForm.size} onChange={e=>setCatalogForm({...catalogForm,size:e.target.value})}/></label><label>Unidad<select value={catalogForm.unit} onChange={e=>setCatalogForm({...catalogForm,unit:e.target.value})}><option>g</option><option>ml</option><option>ud</option></select></label><label>Precio habitual (€)<input type="number" step="0.01" min="0.01" value={catalogForm.usual} onChange={e=>setCatalogForm({...catalogForm,usual:e.target.value})}/></label><label>Precio objetivo (€)<input type="number" step="0.01" value={catalogForm.target} onChange={e=>setCatalogForm({...catalogForm,target:e.target.value})} placeholder="Automático: −20 %"/></label><label>Ubicación habitual<select value={catalogForm.location} onChange={e=>setCatalogForm({...catalogForm,location:e.target.value})}><option>Despensa</option><option>Congelador</option></select></label></div><button className="primary"><Plus size={16}/> Añadir al seguimiento</button></form><div className="catalog">{data.catalog.map(p=>{const result=checkOffer(p);return <div className="card offer" key={p.id}><div className="offer-top"><div><b>{p.name}</b><small>Habitual {euro(p.usualPrice)} · Mejor visto {euro(p.bestPrice)} · Objetivo {euro(p.targetPrice)}</small></div><span className="stock-tag">{offerStock(p)} en casa</span></div><div className="offer-input"><label>Precio de la oferta (€)<input inputMode="decimal" placeholder="Ej. 0,89" value={offerPrice[p.id]||''} onChange={e=>setOffer(p.id,e.target.value)}/></label><button className="secondary" onClick={()=>addToStock(p)}><Plus size={15}/> Añadir 1 al stock</button></div>{result&&<div className={'verdict '+result.kind}>{result.label}{result.kind==='good'&&offerStock(p)>0?' · Ya tenéis existencias, comprobad si necesitáis más.':''}</div>}</div>})}</div></>}
   {tab==='shopping'&&<><div className="page-title"><div><p className="eyebrow">PLANIFICACIÓN</p><h1>Lista de la compra</h1><p>Lista compartida para no comprar dos veces.</p></div></div><form className="shopping-add" onSubmit={addShopping}><input placeholder="Añadir producto…" value={shoppingName} onChange={e=>setShoppingName(e.target.value)}/><button className="primary"><Plus size={17}/> Añadir</button></form>{data.shopping.map(x=><div className={'item-row card '+(x.done?'completed':'')} key={x.id}><button className="check" onClick={()=>update(d=>{d.shopping.find(s=>s.id===x.id).done=!x.done})}>{x.done?<Check size={17}/>:null}</button><div className="item-main"><div><b>{x.name}</b><small>{x.done?'Comprado':'Pendiente'}</small></div></div><button className="danger-icon" onClick={()=>update(d=>d.shopping=d.shopping.filter(s=>s.id!==x.id))}><Trash2 size={16}/></button></div>)}</>}
  </main>
  <footer><span>{supabase?(household?'Hogar: '+household.name:'Cuenta conectada'):'Los cambios se guardan en este navegador'}</span><div>{!supabase&&<button className="link" onClick={resetDemo}>Restaurar datos iniciales</button>}{household&&<span className="invite">Código para user-b: <b>{household.join_code}</b></span>}</div></footer>
 </div>
}
export default App;
