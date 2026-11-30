import { createHash } from 'node:crypto';
export const huellaSemana = datos => createHash('sha256').update(JSON.stringify(datos)).digest('hex');
export function estadoAceptacion(ultima, huella) {
 if (!ultima) return { estado: 'sin_respuesta' };
 return { estado: ultima.huella === huella ? ultima.decision : 'requiere_nueva_aceptacion',
   fecha: ultima.created_at, comentario: ultima.comentario };
}
