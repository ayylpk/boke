import { DatabaseSync } from 'node:sqlite';

const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai', year:'numeric',month:'2-digit',day:'2-digit'});
export function openStats(filename) {
  const db = new DatabaseSync(filename);
  db.exec(`PRAGMA journal_mode=WAL;
    PRAGMA busy_timeout=1500;
    CREATE TABLE IF NOT EXISTS daily (
      day TEXT NOT NULL, path TEXT NOT NULL, views INTEGER NOT NULL,
      PRIMARY KEY(day,path)
    ) WITHOUT ROWID;`);
  const add = db.prepare(`INSERT INTO daily(day,path,views) VALUES (?,?,1)
    ON CONFLICT(day,path) DO UPDATE SET views=views+1`);
  const get = db.prepare('SELECT day,SUM(views) AS total FROM daily WHERE day BETWEEN ? AND ? GROUP BY day');
  const top = db.prepare(`SELECT path,SUM(views) AS total FROM daily WHERE day BETWEEN ? AND ?
    GROUP BY path ORDER BY total DESC,path`);
  return {
    record(path,now=Date.now()) { add.run(date.format(now),path); },
    report(days=7,now=Date.now()) {
      const dates = Array.from({length:days},(_,i)=>date.format(now-(days-i-1)*86400000));
      const range = [dates[0],dates.at(-1)];
      const totals = new Map(get.all(...range).map(row=>[row.day,row.total]));
      const series = dates.map(day=>({day,total:totals.get(day)||0}));
      const pages = top.all(...range);
      return {series,pages,total:series.reduce((total,row)=>total+row.total,0),today:series.at(-1).total};
    },
    close() {db.close();}
  };
}
