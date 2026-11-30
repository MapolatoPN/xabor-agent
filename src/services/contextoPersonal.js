// La zona pertenece a la petición, nunca a una variable global compartida.
import { AsyncLocalStorage } from 'node:async_hooks';
import { esZonaValida, TZ_DEFAULT } from './zonaHoraria.js';

const contexto = new AsyncLocalStorage();
export const zonaPersonal = () => contexto.getStore()?.zona || TZ_DEFAULT;
export function conZonaPersonal(zona, fn) {
  if (!esZonaValida(zona)) throw new Error('Zona horaria de Personal inválida');
  return contexto.run({ zona }, fn);
}
export const hoyPersonalSql = () => `(NOW() AT TIME ZONE '${zonaPersonal().replaceAll("'", "''")}')::date`;
