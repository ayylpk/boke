import { DatabaseSync, backup } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';

const data = new URL('../.data/',import.meta.url);
const filename = process.argv.includes('--preview') ? 'preview' : 'stats';
const db = new DatabaseSync(fileURLToPath(new URL(filename+'.sqlite',data)),{readOnly:true});
const copy = fileURLToPath(new URL('backups/'+filename+'-'+Date.now()+'.sqlite',data));
try {
  await mkdir(new URL('backups/',data),{recursive:true});
  await backup(db,copy);
  const snapshot = new DatabaseSync(copy,{readOnly:true});
  try {
    if (snapshot.prepare('PRAGMA quick_check').get().quick_check!=='ok') throw Error('备份校验失败');
    console.log('SQLite 备份通过检查',copy);
  } finally { snapshot.close(); }
} finally { db.close(); }
