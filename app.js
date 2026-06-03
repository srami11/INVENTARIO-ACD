import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js';
import {
  getFirestore,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  addDoc,
  deleteDoc,
  onSnapshot,
  query,
  orderBy,
  limit,
  serverTimestamp,
  writeBatch
} from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js';
import { getAuth, signInAnonymously } from 'https://www.gstatic.com/firebasejs/10.12.5/firebase-auth.js';

/*
  PASO OBLIGATORIO:
  Reemplaza estos datos por la configuración web de tu proyecto Firebase.
  Firebase Console > Project settings > Your apps > Web app > SDK setup and configuration.
*/
const firebaseConfig = {
  apiKey: 'PEGA_AQUI_TU_API_KEY',
  authDomain: 'PEGA_AQUI_TU_AUTH_DOMAIN',
  projectId: 'PEGA_AQUI_TU_PROJECT_ID',
  storageBucket: 'PEGA_AQUI_TU_STORAGE_BUCKET',
  messagingSenderId: 'PEGA_AQUI_TU_MESSAGING_SENDER_ID',
  appId: 'PEGA_AQUI_TU_APP_ID'
};

const STORAGE_KEY = 'zarey_inventory_v4_cloud_backup';
const DEFAULT_STATE = {
  stores: ['Sede 1', 'Sede 2', 'Sede 3'],
  items: [],
  history: []
};

const SETTINGS_COLLECTION = 'zareyInventory';
const SETTINGS_DOCUMENT = 'settings';
const ITEMS_COLLECTION = 'zareyInventoryItems';
const HISTORY_COLLECTION = 'zareyInventoryHistory';

let state = loadState();
let db = null;
let auth = null;
let cloudReady = false;
let listenersStarted = false;

function firebaseIsConfigured(){
  return firebaseConfig.apiKey && !firebaseConfig.apiKey.includes('PEGA_AQUI');
}

function loadState(){
  try{
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if(saved && Array.isArray(saved.items)) return sanitizeState(saved);
  }catch(e){}

  try{
    const oldV3 = JSON.parse(localStorage.getItem('zarey_inventory_v3'));
    if(oldV3 && Array.isArray(oldV3.items)) return sanitizeState(oldV3);
  }catch(e){}

  const old = migrateOldData();
  return old || structuredClone(DEFAULT_STATE);
}

function migrateOldData(){
  try{
    const keys = Object.keys(localStorage);
    for(const key of keys){
      const value = JSON.parse(localStorage.getItem(key));
      if(value && value.inventory && value.branches){
        const stores = value.branchNames || value.branches || DEFAULT_STATE.stores;
        const items = [];
        Object.entries(value.inventory).forEach(([storeIndex, rows])=>{
          (rows || []).forEach(r=>items.push(normalizeRow({...r, Sede: stores[storeIndex] || stores[0], Tipo:'SET'})));
        });
        return {stores, items, history: []};
      }
    }
  }catch(e){}
  return null;
}

function sanitizeState(data){
  return {
    stores: Array.isArray(data?.stores) && data.stores.length ? data.stores.map(s => String(s)) : [...DEFAULT_STATE.stores],
    items: Array.isArray(data?.items) ? data.items.map(i => ({
      sede: String(i.sede || DEFAULT_STATE.stores[0]),
      referencia: String(i.referencia || ''),
      descripcion: String(i.descripcion || ''),
      talla: String(i.talla || ''),
      color: String(i.color || ''),
      cantidad: Number(i.cantidad) || 0
    })).filter(i => i.referencia && i.talla && i.color) : [],
    history: Array.isArray(data?.history) ? data.history.slice(0,500).map(h => ({
      fecha: String(h.fecha || ''),
      sede: String(h.sede || ''),
      tipo: String(h.tipo || ''),
      referencia: String(h.referencia || ''),
      descripcion: String(h.descripcion || ''),
      talla: String(h.talla || ''),
      color: String(h.color || ''),
      cantidad: Number(h.cantidad) || 0
    })) : []
  };
}

function saveLocalBackup(){
  localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

function setStatus(message, type='ok'){
  const el = document.getElementById('saveStatus');
  if(!el) return;
  el.textContent = message;
  if(type === 'error'){
    el.style.background = '#fff2f2';
    el.style.color = '#991b1b';
  }else if(type === 'warning'){
    el.style.background = '#fff7db';
    el.style.color = '#92400e';
  }else{
    el.style.background = '#e8fff1';
    el.style.color = '#166534';
  }
}

function keyOf(row){
  return [row.sede, row.referencia, row.talla, row.color].map(v => String(v || '').trim().toUpperCase()).join('|');
}

function docIdOf(row){
  return encodeURIComponent(keyOf(row));
}

function normalizeRow(raw){
  const sede = raw.Sede ?? raw.sede ?? raw.SEDE ?? raw.store ?? raw.Store ?? state.stores[0];
  const tipo = String(raw.Tipo ?? raw.tipo ?? raw.TIPO ?? 'SET').trim().toUpperCase();
  const referencia = String(raw.Referencia ?? raw.referencia ?? raw.REFERENCIA ?? '').trim();
  const descripcion = String(raw.Descripcion ?? raw.Descripción ?? raw.descripcion ?? raw.DESCRIPCION ?? raw.description ?? '').trim();
  const talla = String(raw.Talla ?? raw.talla ?? raw.TALLA ?? '').trim();
  const color = String(raw.Color ?? raw.color ?? raw.COLOR ?? '').trim();
  const cantidad = Number(raw.Cantidad ?? raw.cantidad ?? raw.CANTIDAD ?? raw.qty ?? raw.QTY ?? 0);
  return {sede:String(sede).trim(), tipo, referencia, descripcion, talla, color, cantidad:isNaN(cantidad)?0:cantidad};
}

function itemForCloud(item){
  return {
    sede: String(item.sede || ''),
    referencia: String(item.referencia || ''),
    descripcion: String(item.descripcion || ''),
    talla: String(item.talla || ''),
    color: String(item.color || ''),
    cantidad: Number(item.cantidad) || 0,
    updatedAt: serverTimestamp()
  };
}

function historyForCloud(h){
  return {
    fecha: h.fecha || new Date().toLocaleString(),
    sede: h.sede || '',
    tipo: h.tipo || '',
    referencia: h.referencia || '',
    descripcion: h.descripcion || '',
    talla: h.talla || '',
    color: h.color || '',
    cantidad: Number(h.cantidad) || 0,
    createdAt: serverTimestamp()
  };
}

async function startCloud(){
  if(!firebaseIsConfigured()){
    setStatus('Falta configurar Firebase', 'warning');
    return false;
  }

  try{
    setStatus('Conectando con Firebase...', 'warning');
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);
    auth = getAuth(app);
    await signInAnonymously(auth);

    const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOCUMENT);
    const settingsSnap = await getDoc(settingsRef);

    if(settingsSnap.exists()){
      const remoteStores = settingsSnap.data().stores;
      if(Array.isArray(remoteStores) && remoteStores.length) state.stores = remoteStores;
    }else{
      await setDoc(settingsRef, {stores: state.stores, updatedAt: serverTimestamp()});
    }

    const itemsSnap = await getDocs(collection(db, ITEMS_COLLECTION));
    if(itemsSnap.empty && state.items.length){
      await uploadLocalInventoryToCloud();
    }

    cloudReady = true;
    startRealtimeListeners();
    setStatus('Sincronizado en la nube');
    return true;
  }catch(error){
    console.error(error);
    cloudReady = false;
    setStatus('Sin conexión a Firebase: guardado local', 'error');
    return false;
  }
}

function startRealtimeListeners(){
  if(listenersStarted || !db) return;
  listenersStarted = true;

  onSnapshot(doc(db, SETTINGS_COLLECTION, SETTINGS_DOCUMENT), snapshot => {
    if(snapshot.exists()){
      const remoteStores = snapshot.data().stores;
      if(Array.isArray(remoteStores) && remoteStores.length){
        state.stores = remoteStores;
        saveLocalBackup();
        renderAll();
      }
    }
  });

  onSnapshot(collection(db, ITEMS_COLLECTION), snapshot => {
    state.items = snapshot.docs.map(d => {
      const x = d.data();
      return {
        sede: String(x.sede || ''),
        referencia: String(x.referencia || ''),
        descripcion: String(x.descripcion || ''),
        talla: String(x.talla || ''),
        color: String(x.color || ''),
        cantidad: Number(x.cantidad) || 0
      };
    }).filter(i => i.sede && i.referencia && i.talla && i.color);
    saveLocalBackup();
    renderAll();
    setStatus('Sincronizado ' + new Date().toLocaleTimeString());
  }, error => {
    console.error(error);
    setStatus('Error leyendo inventario', 'error');
  });

  onSnapshot(query(collection(db, HISTORY_COLLECTION), orderBy('createdAt', 'desc'), limit(500)), snapshot => {
    state.history = snapshot.docs.map(d => {
      const h = d.data();
      return {
        fecha: String(h.fecha || ''),
        sede: String(h.sede || ''),
        tipo: String(h.tipo || ''),
        referencia: String(h.referencia || ''),
        descripcion: String(h.descripcion || ''),
        talla: String(h.talla || ''),
        color: String(h.color || ''),
        cantidad: Number(h.cantidad) || 0
      };
    });
    saveLocalBackup();
    renderAll();
  }, error => {
    console.error(error);
    setStatus('Error leyendo historial', 'error');
  });
}

async function uploadLocalInventoryToCloud(){
  if(!db) return;
  setStatus('Subiendo inventario local a la nube...', 'warning');

  const operations = [];
  const settingsRef = doc(db, SETTINGS_COLLECTION, SETTINGS_DOCUMENT);
  operations.push(batch => batch.set(settingsRef, {stores: state.stores, updatedAt: serverTimestamp()}));

  state.items.forEach(item => {
    operations.push(batch => batch.set(doc(db, ITEMS_COLLECTION, docIdOf(item)), itemForCloud(item)));
  });

  state.history.slice(0,500).forEach(h => {
    operations.push(batch => batch.set(doc(collection(db, HISTORY_COLLECTION)), historyForCloud(h)));
  });

  await commitOperationsInChunks(operations);
}

async function commitOperationsInChunks(operations){
  if(!db || !operations.length) return;
  let batch = writeBatch(db);
  let count = 0;

  for(const operation of operations){
    operation(batch);
    count++;
    if(count >= 450){
      await batch.commit();
      batch = writeBatch(db);
      count = 0;
    }
  }

  if(count > 0) await batch.commit();
}

async function saveStoresToCloud(){
  saveLocalBackup();
  if(!cloudReady || !db){
    setStatus('Guardado local ' + new Date().toLocaleTimeString(), 'warning');
    return;
  }

  try{
    await setDoc(doc(db, SETTINGS_COLLECTION, SETTINGS_DOCUMENT), {stores: state.stores, updatedAt: serverTimestamp()});
    setStatus('Sedes sincronizadas ' + new Date().toLocaleTimeString());
  }catch(error){
    console.error(error);
    setStatus('No se pudieron guardar las sedes', 'error');
  }
}

async function syncAllItemsReplacingOldIds(oldIds=[]){
  saveLocalBackup();
  if(!cloudReady || !db) return;

  const operations = [];
  const newIds = new Set(state.items.map(item => docIdOf(item)));

  oldIds.forEach(id => {
    if(!newIds.has(id)) operations.push(batch => batch.delete(doc(db, ITEMS_COLLECTION, id)));
  });

  state.items.forEach(item => {
    operations.push(batch => batch.set(doc(db, ITEMS_COLLECTION, docIdOf(item)), itemForCloud(item)));
  });

  operations.push(batch => batch.set(doc(db, SETTINGS_COLLECTION, SETTINGS_DOCUMENT), {stores: state.stores, updatedAt: serverTimestamp()}));
  await commitOperationsInChunks(operations);
}

async function applyMovement(raw, log=true){
  const row = normalizeRow(raw);
  if(!row.referencia || !row.talla || !row.color) return false;

  let storeWasAdded = false;
  if(!state.stores.includes(row.sede)){
    state.stores.push(row.sede);
    storeWasAdded = true;
  }

  const k = keyOf(row);
  let item = state.items.find(i => keyOf(i) === k);
  if(!item){
    item = {sede:row.sede, referencia:row.referencia, descripcion:row.descripcion, talla:row.talla, color:row.color, cantidad:0};
    state.items.push(item);
  }

  if(row.descripcion) item.descripcion = row.descripcion;
  if(row.tipo === 'ENTRADA') item.cantidad += row.cantidad;
  else if(row.tipo === 'SALIDA') item.cantidad = Math.max(0, item.cantidad - row.cantidad);
  else item.cantidad = row.cantidad;

  let historyEntry = null;
  if(log){
    historyEntry = {fecha:new Date().toLocaleString(), sede:row.sede, tipo:row.tipo, referencia:row.referencia, descripcion:item.descripcion, talla:row.talla, color:row.color, cantidad:row.cantidad};
    state.history.unshift(historyEntry);
    state.history = state.history.slice(0, 500);
  }

  saveLocalBackup();
  renderAll();

  if(cloudReady && db){
    try{
      await setDoc(doc(db, ITEMS_COLLECTION, docIdOf(item)), itemForCloud(item));
      if(historyEntry) await addDoc(collection(db, HISTORY_COLLECTION), historyForCloud(historyEntry));
      if(storeWasAdded) await saveStoresToCloud();
      setStatus('Movimiento sincronizado ' + new Date().toLocaleTimeString());
    }catch(error){
      console.error(error);
      setStatus('Movimiento guardado local, pero no subió a la nube', 'error');
    }
  }else{
    setStatus('Guardado local ' + new Date().toLocaleTimeString(), 'warning');
  }

  return true;
}

async function deleteReference(){
  const sede = document.getElementById('deleteStore').value;
  const ref = document.getElementById('deleteRef').value.trim().toUpperCase();
  const talla = document.getElementById('deleteSize').value.trim().toUpperCase();
  const color = document.getElementById('deleteColor').value.trim().toUpperCase();
  if(!ref || !talla || !color){ alert('Escribe referencia, talla y color para eliminar.'); return; }

  const deletedItems = [];
  state.items = state.items.filter(i => {
    const match = i.referencia.toUpperCase()===ref && i.talla.toUpperCase()===talla && i.color.toUpperCase()===color;
    const shouldDelete = sede === '__ALL__' ? match : (match && i.sede === sede);
    if(shouldDelete) deletedItems.push(i);
    return !shouldDelete;
  });

  if(!deletedItems.length){
    alert('No encontré esa referencia con talla y color.');
    return;
  }

  const historyEntry = {fecha:new Date().toLocaleString(), sede:sede==='__ALL__'?'Todas':sede, tipo:'ELIMINADO', referencia:ref, descripcion:'', talla, color, cantidad:deletedItems.length};
  state.history.unshift(historyEntry);
  state.history = state.history.slice(0, 500);
  saveLocalBackup();
  renderAll();

  if(cloudReady && db){
    try{
      await Promise.all(deletedItems.map(item => deleteDoc(doc(db, ITEMS_COLLECTION, docIdOf(item)))));
      await addDoc(collection(db, HISTORY_COLLECTION), historyForCloud(historyEntry));
      setStatus('Eliminación sincronizada ' + new Date().toLocaleTimeString());
    }catch(error){
      console.error(error);
      setStatus('Eliminado local, pero no subió a la nube', 'error');
    }
  }else{
    setStatus('Eliminado local ' + new Date().toLocaleTimeString(), 'warning');
  }

  alert('Referencia eliminada correctamente.');
}

function consolidate(){
  const map = new Map();
  state.items.forEach(i=>{
    const k = [i.referencia,i.talla,i.color].map(v=>String(v).toUpperCase()).join('|');
    if(!map.has(k)) map.set(k,{referencia:i.referencia, descripcion:i.descripcion, talla:i.talla, color:i.color, cantidad:0});
    const row = map.get(k);
    if(i.descripcion) row.descripcion = i.descripcion;
    row.cantidad += Number(i.cantidad)||0;
  });
  return Array.from(map.values()).sort(sortRows);
}

function sortRows(a,b){ return (a.referencia+a.talla+a.color).localeCompare(b.referencia+b.talla+b.color); }

function tableHTML(headers, rows){
  if(!rows.length) return '<thead><tr>'+headers.map(h=>`<th>${h}</th>`).join('')+'</tr></thead><tbody><tr><td colspan="'+headers.length+'">Sin datos todavía.</td></tr></tbody>';
  return '<thead><tr>'+headers.map(h=>`<th>${h}</th>`).join('')+'</tr></thead><tbody>'+rows.map(r=>{
    return '<tr>'+headers.map(h=>{
      let v = r[h] ?? '';
      const cls = h==='Cantidad' || h==='Total' ? ' class="num"' : '';
      return `<td${cls}>${escapeHtml(v)}</td>`;
    }).join('')+'</tr>';
  }).join('')+'</tbody>';
}
function escapeHtml(v){return String(v).replace(/[&<>'"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));}

function rowsForExport(scope='all'){
  let items = scope === 'mother' ? consolidate().map(i=>({...i,sede:'INVENTARIO MADRE'})) : [...state.items];
  return items.sort(sortRows).map(i=>({Sede:i.sede, Referencia:i.referencia, Descripcion:i.descripcion, Talla:i.talla, Color:i.color, Cantidad:i.cantidad}));
}

function downloadWorkbook(filename, sheets){
  if(typeof XLSX === 'undefined'){
    alert('No cargó la librería de Excel. Revisa tu conexión a internet y recarga la página.'); return;
  }
  const wb = XLSX.utils.book_new();
  Object.entries(sheets).forEach(([name, rows])=>{
    const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{}]);
    XLSX.utils.book_append_sheet(wb, ws, name.substring(0,31));
  });
  XLSX.writeFile(wb, filename);
}

function downloadTemplate(){
  const rows = [
    {Sede: state.stores[0], Tipo:'ENTRADA', Referencia:'155', Descripcion:'Ejemplo faja', Talla:'M', Color:'BEIGE', Cantidad:10},
    {Sede: state.stores[1] || 'Sede 2', Tipo:'SALIDA', Referencia:'155', Descripcion:'Ejemplo faja', Talla:'M', Color:'BEIGE', Cantidad:2},
    {Sede: state.stores[2] || 'Sede 3', Tipo:'SET', Referencia:'350-1', Descripcion:'Ejemplo cinturilla', Talla:'L', Color:'NEGRO', Cantidad:15}
  ];
  downloadWorkbook('plantilla-importacion-inventario-zarey.xlsx', {'Plantilla': rows});
}

function exportAll(){
  downloadWorkbook('inventario-zarey-completo.xlsx', {
    'Inventario Madre': rowsForExport('mother'),
    'Inventario por Sedes': rowsForExport('all'),
    'Historial': state.history.map(h=>({Fecha:h.fecha,Sede:h.sede,Tipo:h.tipo,Referencia:h.referencia,Descripcion:h.descripcion,Talla:h.talla,Color:h.color,Cantidad:h.cantidad}))
  });
}

function exportCurrent(){
  const store = document.getElementById('inventoryStore').value;
  const rows = getInventoryRows(store).map(r=>({Sede:store, Referencia:r.Referencia, Descripcion:r.Descripcion, Talla:r.Talla, Color:r.Color, Cantidad:r.Cantidad}));
  downloadWorkbook(`inventario-${store.replace(/\s+/g,'-').toLowerCase()}.xlsx`, {'Inventario': rows});
}

function importExcel(){
  const file = document.getElementById('excelFile').files[0];
  if(!file){ alert('Selecciona un archivo Excel.'); return; }
  if(typeof XLSX === 'undefined'){ alert('No cargó la librería de Excel. Revisa tu conexión a internet y recarga la página.'); return; }
  const reader = new FileReader();
  reader.onload = async e => {
    try{
      setStatus('Importando archivo...', 'warning');
      const wb = XLSX.read(new Uint8Array(e.target.result), {type:'array'});
      let count = 0;
      for(const name of wb.SheetNames){
        const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], {defval:''});
        for(const r of rows){
          if(await applyMovement(r)) count++;
        }
      }
      saveLocalBackup();
      renderAll();
      alert(`Importación terminada. Filas procesadas: ${count}`);
    }catch(error){
      console.error(error);
      setStatus('Error importando archivo', 'error');
      alert('Ocurrió un error importando el archivo. Revisa que las columnas estén correctas.');
    }
  };
  reader.readAsArrayBuffer(file);
}

function getInventoryRows(store){
  const q = document.getElementById('searchInput')?.value?.trim().toUpperCase() || '';
  const source = store === 'INVENTARIO MADRE' ? consolidate() : state.items.filter(i=>i.sede===store).sort(sortRows);
  return source.filter(i => !q || [i.referencia,i.descripcion,i.talla,i.color].some(v=>String(v).toUpperCase().includes(q)))
    .map(i=>({Referencia:i.referencia, Descripcion:i.descripcion, Talla:i.talla, Color:i.color, Cantidad:i.cantidad}));
}

function renderSelects(){
  const inventorySelect = document.getElementById('inventoryStore');
  const movementSelect = document.getElementById('movementStore');
  const deleteSelect = document.getElementById('deleteStore');
  const previousInventory = inventorySelect?.value || 'INVENTARIO MADRE';
  const previousMovement = movementSelect?.value || state.stores[0];
  const previousDelete = deleteSelect?.value || '__ALL__';

  const options = state.stores.map(s=>`<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  inventorySelect.innerHTML = `<option value="INVENTARIO MADRE">INVENTARIO MADRE</option>${options}`;
  movementSelect.innerHTML = options;
  deleteSelect.innerHTML = `<option value="__ALL__">Todas las sedes</option>${options}`;

  if(['INVENTARIO MADRE', ...state.stores].includes(previousInventory)) inventorySelect.value = previousInventory;
  if(state.stores.includes(previousMovement)) movementSelect.value = previousMovement;
  if(['__ALL__', ...state.stores].includes(previousDelete)) deleteSelect.value = previousDelete;

  document.getElementById('statStores').textContent = state.stores.length;
  document.getElementById('storeNameInputs').innerHTML = state.stores.map((s,i)=>`<label>Sede ${i+1}<input data-store-index="${i}" value="${escapeHtml(s)}" /></label>`).join('');
}

function renderTables(){
  const mother = consolidate().map(i=>({Referencia:i.referencia, Descripcion:i.descripcion, Talla:i.talla, Color:i.color, Total:i.cantidad}));
  document.getElementById('motherTable').innerHTML = tableHTML(['Referencia','Descripcion','Talla','Color','Total'], mother);
  const store = document.getElementById('inventoryStore').value || 'INVENTARIO MADRE';
  document.getElementById('inventoryTable').innerHTML = tableHTML(['Referencia','Descripcion','Talla','Color','Cantidad'], getInventoryRows(store));
  const hist = state.history.map(h=>({Fecha:h.fecha,Sede:h.sede,Tipo:h.tipo,Referencia:h.referencia,Descripcion:h.descripcion,Talla:h.talla,Color:h.color,Cantidad:h.cantidad}));
  document.getElementById('historyTable').innerHTML = tableHTML(['Fecha','Sede','Tipo','Referencia','Descripcion','Talla','Color','Cantidad'], hist);
}

function renderStats(){
  document.getElementById('statRefs').textContent = consolidate().length;
  document.getElementById('statUnits').textContent = consolidate().reduce((a,b)=>a+(Number(b.cantidad)||0),0);
}
function renderAll(){ renderSelects(); renderStats(); renderTables(); }

function setView(id){
  document.querySelectorAll('.view').forEach(v=>v.classList.toggle('active', v.id===id));
  document.querySelectorAll('.nav-btn').forEach(b=>b.classList.toggle('active', b.dataset.view===id));
  const titles = {dashboard:['Tablero','Resumen general del inventario madre y sedes.'],inventory:['Inventario','Consulta por sede o inventario madre.'],movement:['Movimientos','Entradas, salidas, ajustes y eliminación de referencias.'],excel:['Excel','Importación, exportación y plantilla.'],settings:['Sedes','Configuración de nombres de sedes.']};
  document.getElementById('viewTitle').textContent = titles[id][0];
  document.getElementById('viewSubtitle').textContent = titles[id][1];
}

function bindEvents(){
  document.querySelectorAll('.nav-btn').forEach(b=>b.addEventListener('click',()=>setView(b.dataset.view)));
  document.getElementById('movementForm').addEventListener('submit', async e=>{
    e.preventDefault();
    const button = e.target.querySelector('button[type="submit"]');
    button.disabled = true;
    await applyMovement({
      Sede:document.getElementById('movementStore').value,
      Tipo:document.getElementById('movementType').value,
      Referencia:document.getElementById('ref').value,
      Descripcion:document.getElementById('desc').value,
      Talla:document.getElementById('size').value,
      Color:document.getElementById('color').value,
      Cantidad:document.getElementById('qty').value
    });
    e.target.reset();
    button.disabled = false;
    renderAll();
    alert('Movimiento guardado.');
  });
  document.getElementById('deleteReferenceBtn').addEventListener('click', deleteReference);
  document.getElementById('downloadTemplateBtn').addEventListener('click', downloadTemplate);
  document.getElementById('exportAllBtn').addEventListener('click', exportAll);
  document.getElementById('exportCurrentBtn').addEventListener('click', exportCurrent);
  document.getElementById('importBtn').addEventListener('click', importExcel);
  document.getElementById('inventoryStore').addEventListener('change', renderTables);
  document.getElementById('searchInput').addEventListener('input', renderTables);
  document.getElementById('saveStoresBtn').addEventListener('click', async ()=>{
    const previous = [...state.stores];
    const oldIds = state.items.map(item => docIdOf(item));
    const next = Array.from(document.querySelectorAll('[data-store-index]')).map(i=>i.value.trim()).filter(Boolean);
    state.items.forEach(item=>{
      const idx = previous.indexOf(item.sede);
      if(idx >= 0 && next[idx]) item.sede = next[idx];
    });
    state.stores = next.length ? next : previous;
    saveLocalBackup();
    renderAll();
    await syncAllItemsReplacingOldIds(oldIds);
    await saveStoresToCloud();
    alert('Nombres de sedes guardados.');
  });
}

async function boot(){
  bindEvents();
  renderAll();
  saveLocalBackup();
  await startCloud();
  renderAll();
}

boot();
