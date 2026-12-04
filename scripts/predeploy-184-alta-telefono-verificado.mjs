// 184: el alta autónoma confirma el celular con un código antes de crear el
// negocio. Aditiva (cinco columnas en solicitudes_registro_basico). Sin la
// tabla de altas (una base sin Básico) no hay nada que preparar.
import pg from 'pg';
import { readFile } from 'node:fs/promises';
if(!process.env.DATABASE_URL)throw Error('DATABASE_URL requerida');
const host=new URL(process.env.DATABASE_URL).hostname;
const db=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:['localhost','127.0.0.1','::1'].includes(host)?false:{rejectUnauthorized:false}});
try{
 await db.connect();
 const {rows:[t]}=await db.query("SELECT to_regclass('public.solicitudes_registro_basico') AS tabla");
 if(!t.tabla){
  if(process.env.XABOR_ALTA_PUBLICA_BASICO==='true'||process.env.XABOR_ALTA_PUBLICA_PRO==='true')throw Error('El alta pública requiere la tabla de solicitudes');
  console.log('[predeploy-184] Sin tabla de altas: nada que preparar.');
 }else{
  await db.query('BEGIN');await db.query("SET LOCAL lock_timeout='3s'");
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('alta-telefono-184',0))");
  await db.query(await readFile(new URL('../migrations/184_alta_telefono_verificado.sql',import.meta.url),'utf8'));
  const {rows:[r]}=await db.query(`SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='public'
   AND table_name='solicitudes_registro_basico' AND column_name IN
   ('codigo_telefono_hash','codigo_telefono_expira','codigo_telefono_intentos','codigo_telefono_envios','telefono_verificado_at')`);
  if(r.n!==5)throw Error('Faltan columnas de la verificación del celular');
  await db.query('COMMIT');
  console.log('[predeploy-184] Verificación del celular lista; no se tocaron negocios, usuarios ni contratos.');
 }
}catch(e){await db.query('ROLLBACK').catch(()=>{});console.error('[predeploy-184] '+e.message);process.exitCode=1;}
finally{await db.end();}
