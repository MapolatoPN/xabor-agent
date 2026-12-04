import pg from 'pg';
import { readFile } from 'node:fs/promises';
// 182: aceptar la semana por enlace. Aditiva; las respuestas que ya existen
// (todas de tablet) no cambian.
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL requerida');
const host=new URL(process.env.DATABASE_URL).hostname;
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:['localhost','127.0.0.1','::1'].includes(host)?false:{rejectUnauthorized:false}});
try{
 await db.connect();await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3s'");
 await db.query("SELECT pg_advisory_xact_lock(hashtextextended('xecador-semana-enlace-182',0))");
 const antes=Number((await db.query('SELECT count(*) FROM xecador_aceptaciones')).rows[0].count);
 await db.query(await readFile(new URL('../migrations/182_xecador_semana_enlace.sql',import.meta.url),'utf8'));
 const despues=Number((await db.query('SELECT count(*) FROM xecador_aceptaciones')).rows[0].count);
 if(despues!==antes)throw Error(`[predeploy-182] cambió el número de respuestas (${antes} → ${despues})`);
 await db.query('COMMIT');console.log(`[predeploy-182] Aceptar la semana por enlace listo; ${antes} respuesta(s) de tablet sin cambios.`);
}catch(e){await db.query('ROLLBACK').catch(()=>{});console.error(e.message);process.exitCode=1;}
finally{await db.end();}
