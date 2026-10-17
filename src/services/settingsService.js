const { getDb } = require('../db/db');

async function getSetting(key){
  const db=await getDb();
  const row=await db.get(`SELECT value FROM store_settings WHERE key=?`,[key]);
  return row?row.value:null;
}
async function getAllSettings(){
  const db=await getDb();
  const rows=await db.all(`SELECT key,value FROM store_settings`);
  const obj={};
  rows.forEach(r=>obj[r.key]=r.value);
  return obj;
}
async function setSetting(key,value, adminId, ip){
  const db=await getDb();
  await db.run(`INSERT INTO store_settings(key,value,updated_at) VALUES(?,?,datetime('now')) ON CONFLICT(key) DO UPDATE SET value=excluded.value, updated_at=datetime('now')`,[key,value]);
  if(adminId){
    await db.run(`INSERT INTO audit_logs(admin_id,action,entity,entity_id,details,ip) VALUES(?,?,?,?,?,?)`,[adminId,'update_setting','store_settings',key,`${key}=${value}`,ip||null]);
  }
}
module.exports={getSetting,getAllSettings,setSetting};
